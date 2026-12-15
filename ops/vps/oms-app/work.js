'use strict';
// 部品: oms-work（工程の状態と作業ログをサーバーに残す）。oms-app の中で Caddy の後ろに置く（127.0.0.1:8071）。外の部品は使わない（Node 22 だけ）。
// - 誰が・いつ・どの注文の・どの工程を・どう変えたか を作業ログに足していく（書き足すだけ。直したり消したりしない）
// - 作業ログは文字だけ。5年（60か月）より古い月のファイルは自動で消す
// - スマホの作業画面に出すのは「作業カード」（商品・数・名入れの名前・日付など）だけ。住所・電話・メールは受け取らない（項目を決め打ちで拾う）
// - 誰なのかは Caddy がログインを確かめてつける X-OMS-User / X-OMS-Role で知る（外から来た同じ見出しは Caddy が捨てる）
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');

const PORT = Number(process.env.WORK_PORT || 8071);
const DATA = process.env.WORK_DIR || path.join(process.env.AUTH_DIR || '/auth', 'work');
const { createHash, randomUUID } = require('node:crypto');
const AUTH_FILE = path.join(process.env.AUTH_DIR || '/auth', 'auth.json');
const KEEP_MONTHS = 60;               // 作業ログを残す長さ（林さん: 文字だけなら5年）
const MAX_TEXT = 500;                 // コメント1件の長さ
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const STEP_RE = /^[a-z][a-z0-9-]{0,23}$/;
const ACTIONS = { 'step-done': '工程を終えた', 'step-undo': '工程の完了を取り消した', comment: 'コメント', status: '工程の段階を変えた', card: '作業カードを作った・更新した' };

// ---- あいまい検索（OMS の js/51-fuzzy と同じ決まり） ----
// 全角半角・大文字小文字・カタカナひらがなの違いと、空白・記号を気にしない。言葉は空白で区切って全部ふくむものだけ。
// 4文字以上の言葉は1文字の打ち間違い（抜け・余分・ちがい）まで拾う。
function fold(s) {
  return String(s == null ? '' : s).normalize('NFKC').toLowerCase()
    .replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[\s\-‐‑–—―ー・_/.,，、。:：;'"`()（）［］\[\]「」『』&＆+＋♡♥☆★~〜!！?？#＃]/g, '');
}
function words(q) { return String(q || '').normalize('NFKC').split(/\s+/).map(fold).filter(Boolean); }
function near(a, b) { // 1文字ちがいまでなら true（a, b は長さの差が1以内）
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, miss = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++miss > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return miss + (a.length - i) + (b.length - j) <= 1;
}
function hitWord(hay, w) {
  if (hay.includes(w)) return true;
  if (w.length < 4) return false;
  for (let len = w.length - 1; len <= w.length + 1; len++) {
    for (let i = 0; i + len <= hay.length; i++) if (near(hay.slice(i, i + len), w)) return true;
  }
  return false;
}
function fuzzyMatch(text, q) {
  const ws = Array.isArray(q) ? q : words(q);
  if (!ws.length) return true;
  const hay = fold(text);
  return ws.every(w => hitWord(hay, w));
}

// ---- 保存 ----
function readJson(file, empty) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return empty; } }
function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(obj), { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
}
const CARDS = () => path.join(DATA, 'cards.json');
const STATE = () => path.join(DATA, 'state.json');
const LOGDIR = () => path.join(DATA, 'log');
let cards = {}, steps = {};
function load() { cards = readJson(CARDS(), {}); steps = readJson(STATE(), {}); }

function monthOf(iso) { return iso.slice(0, 7); }
function appendLog(entry) {
  fs.mkdirSync(LOGDIR(), { recursive: true });
  fs.appendFileSync(path.join(LOGDIR(), monthOf(entry.at) + '.jsonl'), JSON.stringify(entry) + '\n', { mode: 0o600 });
}
function logFiles() {
  try { return fs.readdirSync(LOGDIR()).filter(f => /^\d{4}-\d{2}\.jsonl$/.test(f)).sort().reverse(); } catch { return []; }
}
// 新しい順に読む（見つけたら止める）
function* readLogNewest() {
  for (const f of logFiles()) {
    let lines;
    try { lines = fs.readFileSync(path.join(LOGDIR(), f), 'utf8').split('\n'); } catch { continue; }
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i]) continue;
      try { yield JSON.parse(lines[i]); } catch { /* 壊れた行は飛ばす */ }
    }
  }
}
// 5年より古い月を消す
function prune(now) {
  const d = new Date(now || Date.now());
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - KEEP_MONTHS);
  const limit = d.toISOString().slice(0, 7);
  const gone = [];
  for (const f of logFiles()) if (f.slice(0, 7) < limit) { try { fs.unlinkSync(path.join(LOGDIR(), f)); gone.push(f); } catch { /* 次の回 */ } }
  return gone;
}

// ---- 名前（表示名は oms-auth のアカウントから） ----
let names = { mtime: -1, map: {} };
function displayOf(user) {
  // アカウントのファイルが変わったときだけ読み直す（招待で増えた人も、表示名を変えた人もすぐ反映）
  let mtime = 0;
  try { mtime = fs.statSync(AUTH_FILE).mtimeMs; } catch { /* まだ無い */ }
  if (mtime !== names.mtime) {
    const d = readJson(AUTH_FILE, { users: [] });
    names = { mtime, map: Object.fromEntries((d.users || []).map(u => [u.name, u.display || u.name])) };
  }
  return names.map[user] || user;
}

// ---- 作業カード（住所・電話・メールは持たない。ここに無い項目は捨てる） ----
const CARD_FIELDS = { id: 64, channelLabel: 40, productName: 120, sku: 60, qty: 8, coupleNames: 120, customerName: 80, weddingDate: 20, deliveryDate: 20, orderDate: 20, headerMsg: 120, design: 120, noshi: 120, warning: 300, rush: 5, status: 40 };
const NOT_ALLOWED = /住所|address|postal|郵便|電話|phone|tel|mail|メール/i;
function contactText(s) {
  const v = String(s || '').normalize('NFKC');
  return printContactLabel.test(v) || /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(v) ||
    /(?:^|[^\d])(?:\+81[- ()]*|0)\d{1,4}[- ()]+\d{1,4}[- ()]+\d{3,4}(?:$|[^\d])/.test(v) ||
    /(?:^|[^\d])0[789]0[- ]?\d{4}[- ]?\d{4}(?:$|[^\d])/.test(v) ||
    /〒\s*\d{3}[- ]?\d{4}/.test(v);
}
function workerCard(card) {
  return card ? cleanCard(card) : null;
}
function workerLog(entry) {
  const out = {...entry};
  for (const key of ['text','from','to','productName','sku','coupleNames','customerName','stepLabel']) {
    if (contactText(out[key])) delete out[key];
  }
  return out;
}
// 写真はサイトの images/ と OMS の miniseal/ の中だけ（.. で外に出るものは捨てる）
function imgSrc(v) {
  const s = String(v || '').slice(0, 300);
  const m = /^(?:\.\.\/images\/|images\/|miniseal\/)(.+)$/.exec(s);
  return m && !/\.\.|["'<>\\?#]/.test(m[1]) ? s : '';
}
function cleanCard(raw) {
  if (!raw || typeof raw !== 'object') throw Error('作業カードがありません');
  const c = {};
  for (const [k, max] of Object.entries(CARD_FIELDS)) {
    if (raw[k] === undefined || raw[k] === null || raw[k] === '') continue;
    if (!contactText(raw[k])) c[k] = String(raw[k]).slice(0, max);
  }
  if (!ID_RE.test(c.id || '')) throw Error('注文番号が不正です');
  c.steps = (Array.isArray(raw.steps) ? raw.steps : []).slice(0, 20).map(s => ({ id: String(s && s.id || ''), label: String(s && s.label || '').slice(0, 30), note: String(s && s.note || '').slice(0, 60) }))
    .filter(s => STEP_RE.test(s.id) && s.label && !contactText(s.label) && !contactText(s.note));
  if (!c.steps.length) throw Error('工程がありません');
  c.items = (Array.isArray(raw.items) ? raw.items : []).slice(0, 12).map(it => ({ kind: String(it && it.kind || '').slice(0, 20), label: String(it && it.label || '').slice(0, 80), src: imgSrc(it && it.src) })).filter(it => !contactText(it.label) && !contactText(it.kind));
  c.texts = (Array.isArray(raw.texts) ? raw.texts : []).slice(0, 10).map(r => [String(r && r[0] || '').slice(0, 30), String(r && r[1] || '').slice(0, 200)])
    .filter(r => r[0] && r[1] && !NOT_ALLOWED.test(r[0]) && !contactText(r[1]));
  c.parts = (Array.isArray(raw.parts) ? raw.parts : []).slice(0, 12).map(r => [String(r && r[0] || '').slice(0, 30), String(r && r[1] || '').slice(0, 40)]).filter(r => r[0] && !NOT_ALLOWED.test(r[0]) && !contactText(r[1]));
  return c;
}

// ---- 送受信 ----
function send(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function body(req) {
  return new Promise((ok, ng) => {
    let size = 0; const parts = [];
    req.on('data', c => { size += c.length; if (size > 64 * 1024) { ng(Error('大きすぎます')); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch { ng(Error('JSONが読めません')); } });
    req.on('error', ng);
  });
}
function sameOrigin(req) {
  const o = req.headers.origin;
  if (!o) return true;
  try { return new URL(o).host === String(req.headers['x-forwarded-host'] || req.headers.host || ''); } catch { return false; }
}
function who(req) {
  const user = String(req.headers['x-oms-user'] || '').trim();
  const role = String(req.headers['x-oms-role'] || '').trim();
  return user ? { user, role: ['admin', 'staff', 'worker'].includes(role) ? role : 'worker', display: displayOf(user) } : null;
}
function record(me, order, action, extra) {
  const e = Object.assign({ at: new Date().toISOString(), user: me.user, display: me.display, role: me.role, order, action }, extra || {});
  if (e.text) e.text = String(e.text).slice(0, MAX_TEXT);
  appendLog(e);
  return e;
}
// 検索の対象の文字（ログ1件＋その注文の作業カード）
function hayOf(e, c = cards[e.order] || {}) {
  return [e.order, e.display, e.user, e.stepLabel, e.text, e.from, e.to, ACTIONS[e.action], c.customerName, c.coupleNames, c.productName, c.sku, c.channelLabel].join(' ');
}
function withCard(e) {
  const c = cards[e.order] || {};
  return Object.assign({}, e, { actionLabel: ACTIONS[e.action] || e.action, productName: c.productName || '', sku: c.sku || '', coupleNames: c.coupleNames || '', customerName: c.customerName || '' });
}
function search(qs, allowed = null) {
  const ws = words(qs.get('q'));
  const order = fold(qs.get('order')), user = fold(qs.get('user')), step = String(qs.get('step') || '');
  const product = words(qs.get('product')), customer = words(qs.get('customer')), couple = words(qs.get('couple')), sku = fold(qs.get('sku'));
  const from = String(qs.get('from') || ''), to = String(qs.get('to') || '');
  const limit = Math.min(500, Math.max(1, Number(qs.get('limit')) || 200));
  const out = [];
  let scanned = 0;
  for (const e of readLogNewest()) {
    if (allowed && !allowed.has(e.order)) continue;
    scanned++;
    const day = e.at.slice(0, 10);
    if (to && day > to) continue;
    if (from && day < from) break; // 新しい順なので、ここから先は全部古い
    const c = (allowed ? workerCard(cards[e.order]) : cards[e.order]) || {};
    const visible = allowed ? workerLog(withCard(e)) : withCard(e);
    if (order && !fold(e.order).includes(order)) continue;
    if (user && !(fold(e.user).includes(user) || fold(e.display).includes(user))) continue;
    if (step && e.step !== step) continue;
    if (sku && !fold(c.sku).includes(sku)) continue;
    if (product.length && !fuzzyMatch(c.productName, product)) continue;
    if (customer.length && !fuzzyMatch(c.customerName, customer)) continue;
    if (couple.length && !fuzzyMatch(c.coupleNames, couple)) continue;
    if (ws.length && !fuzzyMatch(hayOf(visible, c), ws)) continue;
    out.push(visible);
    if (out.length >= limit) break;
  }
  return { entries: out, more: out.length >= limit, scanned };
}
function orderView(id, worker = false) {
  const log = [];
  for (const e of readLogNewest()) { if (e.order === id) log.push(withCard(e)); if (log.length >= 100) break; }
  return { card: worker ? workerCard(cards[id]) : cards[id] || null, state: steps[id] || { steps: {} }, log: worker ? log.map(workerLog) : log };
}

// 印刷設定は注文・作業ログとは別に、ログインした本人ごとに保存する。
const printPapers = { A4: [210, 297], A3: [297, 420], A5: [148, 210], 'B5（JIS）': [182, 257], Letter: [215.9, 279.4] };
const printFonts = ['serif', 'sans', 'Yu Mincho', 'Yu Gothic', 'Meiryo', 'Hiragino Mincho ProN', 'Hiragino Sans',
  'Segoe Script', 'Georgia', 'Arial', 'Noto Serif JP', 'Noto Sans JP'];

function cleanPrintPreset(kind, preset) {
  if (!['seal', 'card'].includes(kind) || !preset?.values || !Object.hasOwn(printPapers, preset.paper) ||
    !printFonts.includes(preset.family) || !['combined', 'name', 'message', 'other'].includes(preset.field) ||
    !['quantity', 'line'].includes(preset.copies) || typeof preset.heading !== 'string' || preset.heading.length > 100) {
    throw Error('印刷設定を確認してください');
  }
  const { cols, rows, width, height, left, top, gapX, gapY, size } = preset.values;
  const [w, h] = printPapers[preset.paper];
  if (![cols, rows, width, height, left, top, gapX, gapY, size].every(value => Number.isFinite(value) &&
      value >= 0 && Math.abs(value * 10 - Math.round(value * 10)) < 0.00001) ||
    !Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1 || cols * rows > 300 ||
    width < 5 || height < 5 || size < 5 || size > 60 ||
    left + cols * width + (cols - 1) * gapX > w + 0.00001 || top + rows * height + (rows - 1) * gapY > h + 0.00001) {
    throw Error('用紙に収まる設定にしてください');
  }
  return {
    paper: preset.paper, family: preset.family, field: preset.field, copies: preset.copies,
    heading: kind === 'card' ? preset.heading : '',
    values: { cols, rows, width, height, left, top, gapX, gapY, size }
  };
}

const printPresetKinds = ['seal', 'card'];
const printPresetId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const maxPrintPresets = 30;
const printPresetConflict = '別の画面で印刷設定が更新されました。OMSの設定を読み直してください。';

function namedPrintPresets(presets, kind) {
  const first = presets[kind];
  if (!first) return [];
  const named = presets.named?.[kind];
  const { paper, values: { cols, rows } } = first.settings;
  const primary = named?.primary || { id: 'previous', name: paper + '・' + cols + '列×' + rows + '行（引き継ぎ）' };
  return [{ ...primary, ...first }, ...(named?.extra || [])];
}

function printPresetResponse(presets, named) {
  return Object.fromEntries(printPresetKinds.filter(kind => named || presets[kind]).map(kind =>
    [kind, named ? namedPrintPresets(presets, kind) : presets[kind]]));
}

function writeNamedPrintPresets(presets, kind, list, archived, preferred) {
  const [primary, ...extra] = list;
  const named = { extra, archived, preferred };
  if (primary) {
    presets[kind] = { revision: primary.revision, settings: primary.settings };
    named.primary = { id: primary.id, name: primary.name };
  } else {
    delete presets[kind];
  }
  // 旧画面は引き続き先頭の有効な設定を従来どおり読める。
  (presets.named ||= {})[kind] = named;
}

function updateNamedPrintPreset(presets, update) {
  const { kind, id, revision, requireEmpty, action = 'save' } = update;
  if ((id !== 'previous' && (typeof id !== 'string' || !printPresetId.test(id))) ||
      !['save', 'rename', 'archive', 'restore', 'prefer'].includes(action)) {
    return [400, '印刷設定と操作を確認してください。'];
  }
  const named = presets.named?.[kind];
  const archived = named?.archived || [];
  let preferred = named?.preferred || null;
  const list = namedPrintPresets(presets, kind);
  const index = list.findIndex(record => record.id === id);
  const archivedIndex = archived.findIndex(record => record.id === id);
  const active = list[index];
  const inactive = archived[archivedIndex];
  const stored = action === 'restore' ? inactive : active;
  if ((action === 'archive' && inactive) || (action === 'restore' && active)) return [200];
  if ((!stored && (action !== 'save' || id === 'previous' || inactive)) || (requireEmpty && (list.length || archived.length))) {
    return [409, printPresetConflict];
  }
  const name = ['save', 'rename'].includes(action) ? (typeof update.name === 'string' ? update.name.trim() : '') : stored.name;
  if (!name || name.length > 60 || /\p{Cc}/u.test(name)) return [400, '設定名は1〜60文字で入力してください。'];
  const settings = action === 'save' ? cleanPrintPreset(kind, update.settings) : stored.settings;
  if ((['save', 'rename'].includes(action) && stored?.name === name &&
       JSON.stringify(stored.settings) === JSON.stringify(settings)) || (action === 'prefer' && preferred === id)) return [200];
  if ((stored?.revision || null) !== revision || (action === 'prefer' && preferred !== update.expectedPreferred)) {
    return [409, printPresetConflict];
  }
  if (action === 'prefer') {
    writeNamedPrintPresets(presets, kind, list, archived, id);
    return [200, '', true];
  }
  const addsActive = !stored || action === 'restore';
  if (addsActive && list.length >= maxPrintPresets) return [409, '保存できる設定は種類ごとに30件までです。'];
  if (['save', 'rename', 'restore'].includes(action)) {
    const foldedName = name.normalize('NFKC').toLowerCase();
    if (list.some(record => record.id !== id && record.name.normalize('NFKC').toLowerCase() === foldedName)) {
      return [409, '同じ名前の設定があります。名前を変更してから試してください。'];
    }
  }
  const record = { id, name, revision: randomUUID(), settings };
  if (action === 'archive') {
    list.splice(index, 1);
    archived.unshift(record);
    if (preferred === id) preferred = null;
  } else if (action === 'restore') {
    archived.splice(archivedIndex, 1);
    list.push(record);
  } else if (active) list[index] = record;
  else list.push(record);
  writeNamedPrintPresets(presets, kind, list, archived, preferred);
  return [200, '', true];
}

async function printPresets(req, res, me, named, shared) {
  if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { ok: false, error: 'できません' });
  let update;
  if (req.method === 'POST') {
    if (shared && me.role !== 'admin') {
      return send(res, 403, { ok: false, error: 'みんなの用紙設定を変更できるのは管理者です。' });
    }
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '') ||
      !req.headers.origin || !sameOrigin(req)) {
      return send(res, 415, { ok: false, error: 'OMSの画面から送ってください' });
    }
    update = await body(req);
  }
  const accountKey = createHash('sha256').update(me.user).digest('hex');
  const personalFile = path.join(DATA, 'print-presets', accountKey + '.json');
  const file = shared ? path.join(DATA, 'print-presets', 'team.json') : personalFile;
  let presets;
  try { presets = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') return send(res, 500, { ok: false, error: '保存した印刷設定を読めません' });
    presets = {};
  }
  const respond = () => send(res, 200, {
    ok: true, presets: printPresetResponse(presets, named),
    ...(named ? { management: Object.fromEntries(printPresetKinds.map(kind => [kind, {
      archived: !shared || me.role === 'admin' ? presets.named?.[kind]?.archived || [] : [],
      preferred: presets.named?.[kind]?.preferred || null,
      initialized: Boolean(presets[kind] || presets.named?.[kind])
    }])) } : {}),
    ...(shared ? { scope: 'team', writable: me.role === 'admin' } : {})
  });
  if (req.method === 'GET') return respond();
  if (!update || !printPresetKinds.includes(update.kind) ||
    (update.revision !== null && (typeof update.revision !== 'string' || !printPresetId.test(update.revision)))) {
    return send(res, 400, { ok: false, error: '印刷設定の種類と版を確認してください' });
  }
  if (shared && update.action === 'import') {
    const { kind } = update;
    if (presets.imported?.[kind]) return respond();
    if (presets[kind] || presets.named?.[kind]) {
      return send(res, 409, { ok: false, error: 'みんなの用紙設定が作成済みです。' });
    }
    let personal;
    try { personal = JSON.parse(fs.readFileSync(personalFile, 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT') return send(res, 500, { ok: false, error: '自分の用紙設定を読めませんでした。' });
      personal = {};
    }
    const list = namedPrintPresets(personal, kind).map(record =>
      ({ ...record, settings: cleanPrintPreset(kind, record.settings), revision: randomUUID() }));
    if (!list.length) return send(res, 409, { ok: false, error: '引き継ぐ自分の用紙設定がありません。' });
    const preferred = personal.named?.[kind]?.preferred;
    writeNamedPrintPresets(presets, kind, list, [], list.some(record => record.id === preferred) ? preferred : null);
    (presets.imported ||= {})[kind] = true;
  } else if (named) {
    const [code, error, changed] = updateNamedPrintPreset(presets, update);
    if (code !== 200) return send(res, code, { ok: false, error });
    if (!changed) return respond();
  } else {
    const settings = cleanPrintPreset(update.kind, update.settings);
    const stored = presets[update.kind];
    if (stored && JSON.stringify(settings) === JSON.stringify(stored.settings)) return respond();
    if ((stored?.revision || null) !== update.revision) {
      return send(res, 409, { ok: false, error: printPresetConflict });
    }
    presets[update.kind] = { settings, revision: randomUUID() };
  }
  try { writeJson(file, presets); }
  catch (error) { return send(res, 500, { ok: false, error: 'OMSに印刷設定を保存できませんでした' }); }
  return respond();
}

const printQueueLifetime = 60 * 60 * 1000;
const printAssignmentsFile = path.join(DATA, 'print-assignments.json');
const qrAssignmentsFile = path.join(DATA, 'qr-assignments.json');
const printOrderEditsFile = path.join(DATA, 'print-order-edits.json');
const printOrderNumber = /^\d{1,20}$/;
// Free text can contain sensitive values. Reject explicitly labelled contact fields before sharing.
const printContactLabel = /(?:^|[\r\n]|\s[／/]\s)\s*(?:(?:お届け先|配送先|送付先|ご注文者|購入者|お客様)の?)?(?:住所|郵便番号|電話番号|電話|携帯番号|メールアドレス|メール|address|postal(?: code)?|phone|tel|e-?mail)\s*[:：]/i;

function printWorkers() {
  return (readJson(AUTH_FILE, {}).users || []).filter(user => user.role === 'worker' && user.active !== false);
}

function readPrintAssignments() {
  return readPrintOrderData(printAssignmentsFile);
}

function readPrintOrderData(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

// QRカードIDはWelcart印刷の注文番号とは別の名前空間。番号一致による紐付けはしない。
function qrAllowed(me) {
  if (me.role !== 'worker') return null;
  const account = printWorkers().find(worker => worker.name === me.user);
  if (!account) return new Set();
  return new Set(Object.entries(readPrintOrderData(qrAssignmentsFile))
    .filter(([id, r]) => r.worker === me.user && r.createdAt === (account.createdAt || '') && Object.hasOwn(cards, id))
    .map(([id]) => id));
}
function qrDenied(res) {
  return send(res, 403, { ok: false, error: 'この注文は現在の担当ではありません。管理者に担当を確認してください。' });
}
async function qrAssignments(req, res, me, selected) {
  if (req.method === 'GET' && me.role === 'worker') {
    return send(res, 200, { ok: true, ids: [...qrAllowed(me)] });
  }
  if (me.role !== 'admin' || !['GET', 'POST'].includes(req.method)) return qrDenied(res);
  if (req.method === 'GET') {
    const ids = selected?.split(',') || [];
    if (!ids.length || ids.length > 80 || ids.some(id => !ID_RE.test(id))) {
      return send(res, 400, { ok: false, error: 'QRカードIDを確認してください。' });
    }
    const saved = readPrintOrderData(qrAssignmentsFile);
    return send(res, 200, { ok: true, workers: printWorkers().map(({ name, display }) => ({ name, display: display || name })),
      assignments: ids.map(id => ({ id, worker: saved[id]?.worker || null, revision: saved[id]?.revision || null })) });
  }
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '') || !req.headers.origin || !sameOrigin(req)) {
    return send(res, 415, { ok: false, error: 'OMSの画面から送ってください。' });
  }
  const { action, worker, expected } = await body(req) || {};
  if (!['assign','release'].includes(action) || !Array.isArray(expected) || !expected.length || expected.length > 80 ||
      expected.some(e => typeof e?.id !== 'string' || !ID_RE.test(e.id) || !Object.hasOwn(cards, e.id)) ||
      new Set(expected.map(e => e.id)).size !== expected.length) {
    return send(res, 400, { ok: false, error: '保存済みQRカードと担当を確認してください。' });
  }
  const account = action === 'assign' ? printWorkers().find(w => w.name === worker) : null;
  if (action === 'assign' && !account) return send(res, 400, { ok: false, error: '利用できる作業員を選んでください。' });
  const saved = readPrintOrderData(qrAssignmentsFile);
  if (expected.some(e => (saved[e.id]?.revision || null) !== e.revision)) {
    return send(res, 409, { ok: false, error: '別の画面で担当が変更されました。担当欄を読み直してください。' });
  }
  for (const { id } of expected) saved[id] = account
    ? { worker: account.name, createdAt: account.createdAt || '', revision: randomUUID() }
    : { worker: null, revision: randomUUID() };
  writeJson(qrAssignmentsFile, saved);
  return send(res, 200, { ok: true, count: expected.length });
}

function printQueueFile(user) {
  return path.join(DATA, 'print-queue', createHash('sha256').update(user).digest('hex') + '.json');
}

function cleanPrintOrders(orders) {
  if (!Array.isArray(orders) || orders.length < 1 || orders.length > 20) throw Error('注文を1〜20件選んでください。');
  const seen = new Set();
  let lineCount = 0;
  return orders.map(order => {
    if (typeof order?.number !== 'string' || !printOrderNumber.test(order.number) || seen.has(order.number) ||
        !Array.isArray(order.lines) || !order.lines.length) throw Error('共有する注文番号と明細を確認してください。');
    seen.add(order.number);
    return { id: order.number, number: order.number, printOnly: true, lines: order.lines.map(line => {
      if (++lineCount > 100 || !Number.isInteger(line?.quantity) || line.quantity < 1 || line.quantity > 5000 ||
          !Array.isArray(line.parts) || line.parts.length > 20) throw Error('共有する明細と数量を確認してください。');
      const parts = line.parts.map(part => {
        if (!['name', 'message', 'other'].includes(part?.kind) || typeof part.text !== 'string' ||
            !part.text.trim() || part.text.length > 2000) throw Error('共有する印刷内容を確認してください。');
        if (contactText(part.text)) throw Error('印刷内容に連絡先の項目があります。管理者が確認してください。');
        return { kind: part.kind, text: part.text };
      });
      return { quantity: line.quantity, parts };
    }) };
  });
}

// Legacy assignments have no stable line IDs. Never guess the mapping of a correction.
function validPrintLineIds(ids, lines) {
  return Array.isArray(ids) && ids.length === lines.length &&
    ids.every(id => typeof id === 'string' && ID_RE.test(id)) &&
    new Set(ids).size === ids.length;
}
function safePrintOrder(order) {
  return order.lines.some(line => line.parts.some(part => contactText(part.text))) ? null : order;
}
function currentAssignedOrder(record, edit) {
  if (!edit?.order) return safePrintOrder(record.order);
  const ids = record.lineIds;
  if (!validPrintLineIds(ids, record.order.lines) ||
      !validPrintLineIds(edit.lineIds, edit.order.lines) ||
      ids.length !== edit.lineIds.length || ids.some(id => !edit.lineIds.includes(id))) return null;
  const changed = new Set(edit.changed);
  return safePrintOrder({ ...record.order, lines: record.order.lines.map((line, i) =>
    changed.has(ids[i]) ? edit.order.lines[edit.lineIds.indexOf(ids[i])] : line) });
}

async function printOrderEdits(req, res, me, selected) {
  if (!['admin', 'staff'].includes(me.role)) {
    return send(res, 403, { ok: false, error: '制作内容を管理できるのは管理者とスタッフです。' });
  }
  if (req.method === 'GET') {
    const numbers = selected?.split(',') || [];
    if (numbers.length > 100 || numbers.some(number => !printOrderNumber.test(number))) {
      return send(res, 400, { ok: false, error: '注文番号を確認してください。' });
    }
    const saved = readPrintOrderData(printOrderEditsFile);
    return send(res, 200, { ok: true, edits: numbers.map(number => saved[number] || { number, version: 0 }) });
  }
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'できません。' });
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '') || !req.headers.origin || !sameOrigin(req)) {
    return send(res, 415, { ok: false, error: 'OMSの画面から送ってください。' });
  }
  const data = await body(req);
  const { number, action, version } = data || {};
  if (typeof number !== 'string' || !printOrderNumber.test(number) || !['save', 'reset'].includes(action) ||
      !Number.isSafeInteger(version) || version < 0) {
    return send(res, 400, { ok: false, error: '注文番号と修正の版を確認してください。' });
  }
  let order, lineIds, changed;
  if (action === 'save') {
    [order] = cleanPrintOrders([{ number, lines: data.lines }]);
    lineIds = data.lines.map(line => line.id);
    changed = data.changed;
    if (!validPrintLineIds(lineIds, order.lines) ||
        !Array.isArray(changed) || !changed.length || new Set(changed).size !== changed.length ||
        changed.some(id => !lineIds.includes(id))) {
      return send(res, 400, { ok: false, error: '修正する明細を確認してください。' });
    }
  }
  const saved = readPrintOrderData(printOrderEditsFile);
  const previous = saved[number] || { number, version: 0 };
  if (previous.version !== version) {
    return send(res, 409, { ok: false, error: '別の画面で制作内容が変わりました。名入れ詳細を開き直してください。' });
  }
  if (!order && !previous.order) return send(res, 200, { ok: true, edit: previous });
  const edit = { number, version: version + 1, updatedAt: new Date().toISOString(), ...(order ? { order, lineIds, changed } : {}) };
  saved[number] = edit;
  writeJson(printOrderEditsFile, saved);
  return send(res, 200, { ok: true, edit });
}

async function printAssignments(req, res, me, selected) {
  const admin = me.role === 'admin';
  if (req.method === 'GET' && me.role === 'worker') {
    const worker = printWorkers().find(user => user.name === me.user);
    const edits = readPrintOrderData(printOrderEditsFile);
    const assigned = worker ? Object.values(readPrintAssignments())
      .filter(record => record.worker === me.user && record.createdAt === (worker.createdAt || '')) : [];
    const orders = assigned.map(record => currentAssignedOrder(record, edits[record.order.number]))
      .filter(Boolean)
      .sort((a, b) => a.number === b.number ? 0 : BigInt(a.number) < BigInt(b.number) ? 1 : -1);
    return send(res, 200, { ok: true, orders, blocked: assigned.length - orders.length });
  }
  if (!admin || !['GET','POST'].includes(req.method)) return send(res, 403, { ok: false, error: '管理者だけが担当を指定できます。' });
  if (req.method === 'GET') {
    const numbers = selected?.split(',') || [];
    if (numbers.length > 20 || numbers.some(number => !printOrderNumber.test(number))) {
      return send(res, 400, { ok: false, error: '担当を確認する注文番号が不正です。' });
    }
    const workers = printWorkers().map(({ name, display }) => ({ name, display: display || name }));
    const saved = readPrintAssignments();
    const edits = readPrintOrderData(printOrderEditsFile);
    const assignments = numbers.map(number => ({ number, worker: saved[number]?.worker || null,
      revision: saved[number]?.revision || null,
      ...(saved[number]?.worker && !currentAssignedOrder(saved[number], edits[number]) ? { needsRefresh: true } : {}) }));
    return send(res, 200, { ok: true, workers, assignments });
  }
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '') || !req.headers.origin || !sameOrigin(req)) {
    return send(res, 415, { ok: false, error: 'OMSの画面から送ってください。' });
  }
  const data = await body(req);
  const { action, expected, worker } = data || {};
  if (!['assign', 'release'].includes(action) || !Array.isArray(expected) || expected.length < 1 || expected.length > 20 ||
      expected.some(item => typeof item?.number !== 'string' || !printOrderNumber.test(item.number)) ||
      new Set(expected.map(item => item.number)).size !== expected.length) {
    return send(res, 400, { ok: false, error: '担当を変更する注文を確認してください。' });
  }
  const assignee = action === 'assign' ? printWorkers().find(user => user.name === worker) : null;
  if (action === 'assign' && !assignee) return send(res, 400, { ok: false, error: '利用できる作業員を選んでください。' });
  const orders = new Map((assignee ? cleanPrintOrders(data.orders) : []).map(order => [order.number, order]));
  const lineIds = new Map((assignee ? data.orders : []).map(order => [order.number, order.lineIds]));
  if (assignee && [...orders].some(([number, order]) => !validPrintLineIds(lineIds.get(number), order.lines))) {
    return send(res, 400, { ok: false, error: '明細IDを確認してください。OMSの画面を読み直してください。' });
  }
  if (assignee && (orders.size !== expected.length || expected.some(item => !orders.has(item.number)))) {
    return send(res, 400, { ok: false, error: '選択した注文と印刷内容が一致しません。' });
  }
  const assignments = readPrintAssignments();
  const changes = expected.filter(({ number }) => {
    const existing = assignments[number];
    return assignee ? existing?.worker !== assignee.name || existing.createdAt !== (assignee.createdAt || '') ||
      JSON.stringify(existing.order) !== JSON.stringify(orders.get(number)) ||
      JSON.stringify(existing.lineIds) !== JSON.stringify(lineIds.get(number)) : !!existing?.worker;
  });
  if (changes.some(({ number, revision }) => (assignments[number]?.revision || null) !== revision)) {
    return send(res, 409, { ok: false, error: '別の画面で担当が変更されました。管理欄を開き直してください。' });
  }
  for (const { number } of changes) {
    assignments[number] = assignee ? { worker: assignee.name, createdAt: assignee.createdAt || '',
      order: orders.get(number), lineIds: lineIds.get(number), revision: randomUUID() } : { worker: null, revision: randomUUID() };
  }
  if (changes.length) writeJson(printAssignmentsFile, assignments);
  return send(res, 200, { ok: true, count: expected.length });
}

async function printQueue(req, res, me) {
  if (req.method === 'GET' && me.role === 'worker') {
    const file = printQueueFile(me.user);
    const queued = readJson(file, null);
    const account = readJson(AUTH_FILE, {}).users?.find(record => record.name === me.user);
    if (!queued || queued.expiresAt <= Date.now() || !account || queued.workerCreatedAt !== (account.createdAt || '')) {
      if (queued) fs.rmSync(file, { force: true });
      return send(res, 200, { ok: true, orders: [] });
    }
    const assignments = readPrintAssignments();
    return send(res, 200, { ok: true, orders: queued.orders.filter(order => !Object.hasOwn(assignments, order.number) && safePrintOrder(order)) });
  }
  if (req.method !== 'POST' || me.role !== 'admin') return send(res, 403, { ok: false, error: 'この操作は許可されていません。' });
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '') || !req.headers.origin || !sameOrigin(req)) {
    return send(res, 415, { ok: false, error: 'OMSの画面から送ってください。' });
  }
  const data = await body(req);
  const worker = typeof data?.worker === 'string' ? data.worker.trim().toLowerCase() : '';
  const account = /^[a-z0-9][a-z0-9._-]{2,31}$/.test(worker) &&
    readJson(AUTH_FILE, {}).users?.find(record => record.name === worker);
  if (!account || account.role !== 'worker' || account.active === false) {
    return send(res, 400, { ok: false, error: '利用できる作業員のログイン名を入力してください。' });
  }
  const orders = cleanPrintOrders(data.orders);
  writeJson(printQueueFile(worker), { expiresAt: Date.now() + printQueueLifetime, workerCreatedAt: account.createdAt || '', orders });
  return send(res, 200, { ok: true, count: orders.length });
}

// ---- 入口 ----
async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace(/^\/work-api/, '');
  const me = who(req);
  if (!me) return send(res, 401, { ok: false, error: 'ログインしていません', login: true });
  // 旧期限付き印刷共有は担当外アクセスを許さない。QRは専用担当制限で継続。
  if (me.role === 'worker' && !['/me', '/print-assignments', '/print-presets',
      '/qr-assignments', '/order', '/states', '/log', '/suggest', '/step', '/comment'].includes(p)) return qrDenied(res);
  if (p === '/qr-assignments') return qrAssignments(req, res, me, url.searchParams.get('ids'));

  if (p === '/print-queue') return printQueue(req, res, me);
  if (p === '/print-assignments') return printAssignments(req, res, me, url.searchParams.get('orders'));
  if (p === '/print-order-edits') return printOrderEdits(req, res, me, url.searchParams.get('orders'));
  if (p === '/print-presets') {
    const shared = url.searchParams.get('scope') === 'team';
    return printPresets(req, res, me, shared || url.searchParams.get('format') === 'named', shared);
  }

  if (req.method === 'GET') {
    if (p === '/me') return send(res, 200, { ok: true, me });
    if (p === '/order') {
      const id = String(url.searchParams.get('id') || '');
      if (!ID_RE.test(id)) return send(res, 400, { ok: false, error: '注文番号が不正です' });
      if (me.role === 'worker' && !qrAllowed(me).has(id)) return qrDenied(res);
      return send(res, 200, Object.assign({ ok: true }, orderView(id, me.role === 'worker')));
    }
    if (p === '/states') { // 一覧の工程の進み具合（注文番号 → 終えた工程の数／全部）
      const out = {};
      const allowed = qrAllowed(me);
      for (const [id, s] of Object.entries(steps)) {
        const c = cards[id];
        if (!c || (allowed && !allowed.has(id))) continue;
        out[id] = { done: c.steps.filter(x => s.steps && s.steps[x.id]).length, total: c.steps.length, at: s.at || '' };
      }
      return send(res, 200, { ok: true, states: out });
    }
    if (p === '/log') return send(res, 200, Object.assign({ ok: true }, search(url.searchParams, qrAllowed(me))));
    if (p === '/suggest') { // 打っている途中の候補（注文）
      const ws = words(url.searchParams.get('q'));
      if (!ws.length) return send(res, 200, { ok: true, items: [] });
      const allowed = qrAllowed(me);
      const items = Object.values(cards).filter(c => !allowed || allowed.has(c.id)).map(c => allowed ? workerCard(c) : c)
        .filter(c => fuzzyMatch([c.id, c.customerName, c.coupleNames, c.productName, c.sku].join(' '), ws)).slice(0, 8).map(c => ({ id: c.id, productName: c.productName || '', sku: c.sku || '', coupleNames: c.coupleNames || '', customerName: c.customerName || '' }));
      return send(res, 200, { ok: true, items });
    }
    return send(res, 404, { ok: false, error: 'ありません' });
  }

  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'できません' });
  if (!/^application\/json/.test(req.headers['content-type'] || '') || !sameOrigin(req)) return send(res, 415, { ok: false, error: 'OMSの画面から送ってください' });
  const b = await body(req);

  if (p === '/card') {
    if (me.role === 'worker') return send(res, 403, { ok: false, error: '作業カードは事務の人が作ります' });
    const c = cleanCard(b.card);
    const before = cards[c.id];
    c.updatedAt = new Date().toISOString(); c.updatedBy = me.user;
    cards[c.id] = c;
    writeJson(CARDS(), cards);
    if (!before) record(me, c.id, 'card');
    return send(res, 200, { ok: true, card: c });
  }

  const id = String(b.id || '');
  if (!ID_RE.test(id)) return send(res, 400, { ok: false, error: '注文番号が不正です' });
  const card = cards[id];
  if (me.role === 'worker' && !qrAllowed(me).has(id)) return qrDenied(res);

  if (p === '/step') {
    if (!card) return send(res, 404, { ok: false, error: 'この注文の作業カードがまだありません。事務の人に「スマホで作業開始」を押してもらってください' });
    const st = card.steps.find(s => s.id === b.step);
    if (!st) return send(res, 400, { ok: false, error: 'その工程はこの注文にありません' });
    const s = steps[id] || (steps[id] = { steps: {} });
    if (contactText(b.comment)) return send(res, 400, { ok: false, error: 'コメントに連絡先を記入しないでください。' });
    const done = !!b.done;
    const was = !!s.steps[st.id];
    if (was === done) return send(res, 200, Object.assign({ ok: true, same: true }, orderView(id, me.role === 'worker')));
    if (done) s.steps[st.id] = { by: me.user, display: me.display, at: new Date().toISOString() };
    else delete s.steps[st.id];
    s.at = new Date().toISOString();
    writeJson(STATE(), steps);
    record(me, id, done ? 'step-done' : 'step-undo', { step: st.id, stepLabel: st.label, from: was ? '済' : '未', to: done ? '済' : '未', text: b.comment ? String(b.comment) : undefined });
    return send(res, 200, Object.assign({ ok: true }, orderView(id, me.role === 'worker')));
  }
  if (p === '/comment') {
    const text = String(b.text || '').trim();
    if (contactText(text)) return send(res, 400, { ok: false, error: 'コメントに連絡先を記入しないでください。' });
    if (!text) return send(res, 400, { ok: false, error: 'コメントを入れてください' });
    const st = card && card.steps.find(s => s.id === b.step);
    record(me, id, 'comment', { step: st ? st.id : undefined, stepLabel: st ? st.label : undefined, text });
    return send(res, 200, Object.assign({ ok: true }, orderView(id, me.role === 'worker')));
  }
  if (p === '/status') {
    if (me.role === 'worker') return send(res, 403, { ok: false, error: '工程の段階は事務の人が変えます' });
    const from = String(b.from || '').slice(0, 40), to = String(b.to || '').slice(0, 40);
    if (!to || from === to) return send(res, 400, { ok: false, error: '変えた後の段階がありません' });
    if (card) { card.status = to; writeJson(CARDS(), cards); }
    record(me, id, 'status', { from, to });
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { ok: false, error: 'ありません' });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(e => { try { send(res, 400, { ok: false, error: String(e.message || e).slice(0, 200) }); } catch { /* 送れない */ } });
});

if (require.main === module) {
  load();
  const gone = prune();
  if (gone.length) console.log('oms-work: 5年より古い作業ログを消しました ' + gone.join(', '));
  setInterval(() => prune(), 24 * 3600e3).unref();
  server.listen(PORT, '127.0.0.1', () => console.log('oms-work: ' + PORT + ' で待っています（作業カード ' + Object.keys(cards).length + '件）'));
}
module.exports = { server, load, prune, fold, words, fuzzyMatch, cleanCard, KEEP_MONTHS };

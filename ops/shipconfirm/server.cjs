'use strict';
// 受注メールと発送ボタンの画面（試作）。箱チェック完了 → ヤマトに渡して半券を確認 → 発送ボタン。
// メールは見本を表示するだけで、送る入口はない。
const http = require('node:http');
const { UserError, Blocked } = require('../enclosure/enclosure.cjs');
const { shippingJobs, receivedJob } = require('../ordermail/shipments.cjs');
const { estimate } = require('../ordermail/estimate.cjs');
const split = require('../ordersplit/split.cjs');

const escape = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const hidden = (name, value) => `<input type="hidden" name="${name}" value="${escape(value)}">`;
const clock = (iso) => new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
const form = (action, order, box, inner, button) => `<form method="post" action="${action}">${hidden('order', order)}${hidden('box', box.no)}${hidden('seq', box.seq)}${inner}<button>${button}</button></form>`;
const tick = (name, value, label) => `<label><input type="checkbox" name="${name}" value="${escape(value)}" required> ${escape(label)}</label>`;
const show = (mail, title) => `<details><summary>${escape(title)}　宛先 ${escape(mail.to ?? mail.recipient)}</summary><p>件名：${escape(mail.subject)}</p><pre>${escape(mail.body)}</pre></details>`;

const layout = (title, body, message = '') => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><style>
body{font-family:system-ui,sans-serif;margin:0 auto;max-width:800px;padding:12px;line-height:1.6}section,details{border:1px solid #ccc;border-radius:4px;padding:6px 12px;margin:10px 0}pre{white-space:pre-wrap;font:inherit}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:4px 8px;text-align:left}label{display:block;margin:8px 0}input[type=checkbox]{width:20px;height:20px;vertical-align:middle}button{font:inherit;padding:8px 18px}.note{background:#fff0c2;padding:6px}</style></head><body>
<nav><a href="/">発送</a>　<a href="/mail">受注メール</a></nav><h1>${escape(title)}</h1>${message ? `<p class="note">${escape(message)}</p>` : ''}${body}</body></html>`;

const MESSAGES = { pack: '箱チェックを保存しました', ship: '出荷を確定しました', nodraft: '出荷は確定しました。メールの下書きは作れませんでした（「受注メール」を開くと、もう一度作ります）' };

// このヘッダーは Caddy の後ろでだけ信じられる。このサーバーを直接外に出さない。
function omsLogin(req) {
  const user = String(req.headers['x-oms-user'] || '').trim();
  const role = String(req.headers['x-oms-role'] || '').trim();
  return user && ['admin', 'staff', 'worker'].includes(role) ? { user, role } : null;
}

// ship と enclosures は assemble.cjs で一緒に作った物。orders() は今の注文の一覧、plans() は分けた注文の便、receipts() は伝票番号の一覧を返す（毎回呼ぶ）。
// 出荷してよいかは、ここでは決めない。確定と同じ ship.stopReason に聞く。
function makeServer({ ship, enclosures, orders, plans = () => ({}), receipts, outbox, config, estimateContext, identify = omsLogin, onError = () => {} }) {
  const orderOf = (id) => orders().find((o) => o.id === id) || (() => { throw new UserError('注文がありません'); })();
  // 判定の側が答えられない時も、画面は出して、その箱だけ止める。
  function stopReason(id, no) {
    try { return ship.stopReason(id, no); } catch (e) { onError(e); return 'この注文は出荷できません：出荷してよいか確かめられません'; }
  }

  // 伝票番号の一覧。数字で届いても、文字にそろえて比べる。
  const numbers = () => receipts().map((r) => ({ ...r, tracking: String(r.tracking ?? '') }));

  // 出荷を確定した便で、伝票番号がある分だけ下書きを残す。何度呼んでも便ごとに1通。
  function makeDrafts() {
    const old = goneNumbers();
    const rows = numbers();
    const usable = rows.filter((r) => !old.has(r.tracking));
    const made = shippingJobs(orders(), plans(), usable, config, ship.list());
    const same = (a, b) => a.orderId === b.orderId && a.no === b.no;
    for (const row of rows) if (old.has(row.tracking) && !usable.some((r) => same(r, row))) made.held.push({ row, reason: '旧伝票の番号です。新しい送り状の番号を入れてください' });
    const preview = outbox.preview(made.jobs);
    // 伝票番号が合わずに下書きを作れない便も、理由を出す（画面にある注文だけ。同じ便は1行）。
    const shown = new Set(orders().map((o) => o.id));
    const skip = new Set(made.jobs.map((j) => j.key));
    const held = new Map(made.held.filter(({ row }) => shown.has(row.orderId) && !skip.has(`shipped:${row.orderId}:${row.no}`)).map(({ row, reason }) => [`shipped:${row.orderId}:${row.no}`, reason]));
    return { ...ship.saveDrafts(preview.ready), blocked: [...preview.blocked, ...[...held].map(([key, reason]) => ({ key, blocked: reason }))] };
  }
  // 下書きの失敗は、出荷の確定とは別に知らせる。
  function tryDrafts() {
    try { return { changed: [], ...makeDrafts() }; } catch (e) { onError(e); return { failed: true, changed: [], blocked: [] }; }
  }

  // 旧伝票（発送を取り消した時の送り状）の番号。履歴に残すが、どの注文のどの箱でも、もう使えない。
  const voidedOf = (id, no) => plans()[id]?.parcels.find((p) => p.no === no)?.voided ?? [];
  const goneNumbers = () => new Set([...ship.oldSlips().map((o) => o.tracking), ...Object.values(plans()).flatMap((p) => p.parcels.flatMap((x) => x.voided ?? []))]);
  // その箱の、今の番号・旧伝票の番号・発送ボタンを出せない理由。
  function slips(id, box) {
    const gone = goneNumbers();
    const mine = ship.oldSlips().filter((o) => o.orderId === id && o.no === box.no);
    const voided = voidedOf(id, box.no);
    const old = [...new Set([...mine.map((o) => o.tracking).filter(Boolean), ...voided])];
    const all = numbers();
    const given = [...new Set(all.filter((r) => r.orderId === id && r.no === box.no).map((r) => r.tracking))];
    let current = given.filter((n) => !gone.has(n));
    let stop = '';
    if (box.shipped) {
      if (!current.length) current = ship.slipsOf(id, box.no, box.seq);
    } else if (box.seq - 1 - new Set(mine.filter((o) => o.tracking).map((o) => o.seq)).size > voided.filter((n) => !mine.some((o) => o.tracking === n)).length) stop = '旧伝票の番号の記録がありません。旧伝票の番号を登録するまで、発送ボタンは押せません';
    else if (!current.length) stop = given.length || box.seq > 1 ? '旧伝票は使えません。新しい送り状の番号が入るまで、発送ボタンは押せません' : '伝票番号がまだ入っていません。入るまで、発送ボタンは押せません';
    else if (current.length > 1) stop = '伝票番号が2つ以上あります。今の番号だけにするまで、発送ボタンは押せません';
    else if (!/^\d{12}$/.test(current[0])) stop = '伝票番号の形が違います。12桁の数字に直すまで、発送ボタンは押せません';
    else if (ship.usedBy(current[0], id, box.no) || all.some((r) => r.tracking === current[0] && !(r.orderId === id && r.no === box.no))) stop = '同じ伝票番号が、ほかの箱か注文にも付いています。正しい番号に直すまで、発送ボタンは押せません';
    return { current, old, stop };
  }

  function boxStatus(order, box) {
    if (box.shipped) {
      const undo = enclosures.unshipRequests().find((r) => r.orderId === order.id && ['pending', 'correcting'].includes(r.status) && r.boxes.includes(box.no));
      if (undo) return { key: 'undoing', label: undo.status === 'pending' ? `出荷の取り消しの承認待ち（申請 ${undo.by}・${clock(undo.at)}）` : '出荷の取り消しの途中です。封入物の画面で、もう一度承認すると続きをします' };
      if (!ship.isFinished(order.id, box.no, box.seq)) return { key: 'partial', label: '出荷の記録が途中で止まっています。続きを記録してください' };
      const done = ship.list().find((c) => c.orderId === order.id && c.no === box.no);
      return { key: 'shipped', label: `発送済み（${done.by}・${clock(done.shippedAt)}）` };
    }
    const stop = stopReason(order.id, box.no);
    if (stop) return { key: 'stopped', label: stop };
    const p = ship.packed(order.id, box.no);
    if (p?.valid) return { key: 'packed', label: `箱チェック完了（${p.by}・${clock(p.at)}）` };
    return { key: 'open', label: !p ? '箱チェック前' : p.seq === box.seq ? '中身が変わったので、箱チェックをやり直し' : '出荷を取り消したので、箱チェックをやり直し' };
  }

  function listPage() {
    const boxes = (o) => { try { return enclosures.view(o.id).boxes; } catch (e) { if (e instanceof UserError) return null; throw e; } };
    const rows = orders().flatMap((o) => boxes(o)?.map((b) => `<tr><td><a href="/order?id=${encodeURIComponent(o.id)}">${escape(o.number)}</a></td><td>${escape(o.buyer.name)}</td><td>箱${b.no}</td><td>${escape(boxStatus(o, b).label)}</td></tr>`) ?? `<tr><td>${escape(o.number)}</td><td>${escape(o.buyer.name)}</td><td></td><td>箱と封入物がまだ取り込まれていません</td></tr>`);
    return layout('発送', `<p>箱チェック → ヤマトに渡して半券を確認 → 発送ボタン。</p><table><tr><th>注文番号</th><th>お客さん</th><th>箱</th><th>状態</th></tr>${rows.join('')}</table>`);
  }

  function orderPage(id, message) {
    const order = orderOf(id);
    const view = enclosures.view(id);
    const boxes = view.boxes.map((b) => {
      const status = boxStatus(order, b);
      const { current: numbers, old, stop: slipStop } = slips(id, b);
      let act = '';
      if (status.key === 'open') {
        const steps = enclosures.cardSteps(id).filter((s) => s.id.startsWith(`enc-b${b.no}-`));
        act = form('/pack', id, b, steps.map((s) => tick('step', s.id, s.label)).join(''), '箱チェック完了');
      } else if (status.key === 'packed') {
        act = slipStop ? `<p class="note">${slipStop}</p>` : form('/ship', id, b, tick('yamato', '1', 'ヤマトが読み取り、半券を受け取った'), '発送ボタン');
      } else if (status.key === 'partial') {
        act = form('/ship', id, b, tick('yamato', '1', 'ヤマトが読み取り、半券を受け取った'), '続きを記録する');
      }
      const last = ship.history(id).filter((h) => h.no === b.no && h.undone).at(-1)?.undone;
      const undone = b.seq > 1 && !b.shipped ? `<p class="note">この箱は出荷を取り消しました${last ? `（理由：${escape(last.reason)}／承認 ${escape(last.approvedBy)}・${clock(last.approvedAt)}）` : ''}。記録は残り、旧伝票と、前のメールの下書きは使えません。箱チェックからやり直してください。</p>` : '';
      return `<section><h2>箱${b.no}</h2><p><strong>${escape(status.label)}</strong></p><ul>${b.lines.map((l) => `<li>${escape(l.name)} × ${l.quantity}</li>`).join('')}</ul>
        <p>伝票番号：${numbers.length ? escape(numbers.join('、')) : 'まだ入っていません'}</p>${old.length ? `<p>旧伝票（履歴。使えません）：${escape(old.join('、'))}</p>` : ''}${undone}${act}</section>`;
    });
    const mine = (d) => d.key.startsWith(`shipped:${id}:`);
    const drafts = ship.drafts().filter(mine);
    const undoneDrafts = ship.undoneDrafts().filter(mine);
    const boxName = (d) => (d.key.endsWith(':all') ? '全部の箱' : `箱${d.key.split(':').pop()}`);
    return layout(`注文 ${order.number}`, `<p>${escape(order.buyer.name)} 様</p>${boxes.join('')}
      <h2>発送メール（下書き。送っていません）</h2>${drafts.map((d) => show(d, boxName(d))).join('') || '<p>まだありません。</p>'}
      ${undoneDrafts.length ? `<h2>退避した下書き（履歴。使えません）</h2>${undoneDrafts.map((d) => show(d, `${boxName(d)}・伝票番号 ${d.tracking}`)).join('')}` : ''}`, message);
  }

  function mailPage() {
    const { changed, blocked, failed } = tryDrafts();
    const all = orders();
    const parcels = plans();
    const jobs = all.map((o) => receivedJob(o, estimate(o, parcels[o.id] || split.createPlan(o), estimateContext)));
    const received = outbox.preview(jobs);
    const number = (key) => all.find((o) => o.id === key.split(':')[1])?.number ?? key;
    const list = (items, text) => (items.length ? `<ul>${items.map((i) => `<li>${text(i)}</li>`).join('')}</ul>` : '');
    return layout('受注メール', `<p class="note">見本の表示だけで、送るボタンはありません。</p>
      <h2>受注メール（${received.count}通）</h2>${received.ready.map((r) => show(r.mail, number(r.key))).join('')}
      <h3>出せないもの</h3>${list(received.blocked, (b) => `${escape(number(b.key))}：${escape(b.blocked)}`) || '<p>ありません。</p>'}
      <h2>発送メールの下書き</h2>${failed ? '<p class="note">新しい下書きを作れませんでした。前に作った分だけ出しています。</p>' : ''}${ship.drafts().map((d) => show(d, number(d.key))).join('') || '<p>まだありません。</p>'}
      ${list(blocked, (b) => `${escape(number(b.key))}：${escape(b.blocked)}`)}
      ${list(changed, (key) => `${escape(number(key))}：下書きの後で宛先か伝票番号が変わりました（人が確認）`)}`);
  }

  const reply = (res, status, body, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', ...extra });
    res.end(body);
  };
  const read = (req) => new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 100000) { reject(new UserError('大きすぎます')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://local');
      const me = identify(req);
      if (!me) return reply(res, 401, 'OMSにログインしてください', { 'WWW-Authenticate': 'Basic realm="oms-ship", charset="UTF-8"' });
      if (req.method === 'GET') {
        if (url.pathname === '/') return reply(res, 200, listPage());
        if (url.pathname === '/order') return reply(res, 200, orderPage(url.searchParams.get('id') || '', MESSAGES[url.searchParams.get('done')] ?? ''));
        if (url.pathname === '/mail') return reply(res, 200, mailPage());
        return reply(res, 404, layout('見つかりません', ''));
      }
      if (req.headers.origin !== `http://${req.headers.host}` && req.headers.origin !== `https://${req.headers.host}`) return reply(res, 403, 'forbidden');
      const f = new URLSearchParams(await read(req));
      const order = orderOf(f.get('order') || '');
      const box = Number(f.get('box'));
      if (!['/pack', '/ship'].includes(url.pathname)) return reply(res, 404, layout('見つかりません', ''));
      const now = enclosures.view(order.id).boxes.find((b) => b.no === box);
      if (!now) throw new UserError('その箱はありません');
      if (Number(f.get('seq') || 1) !== now.seq) throw new UserError('前の出荷の画面です。開き直してください');
      let done = 'pack';
      if (url.pathname === '/pack') {
        const stop = stopReason(order.id, box);
        if (stop) throw new UserError(stop);
        ship.pack(order.id, { box, checked: f.getAll('step'), by: me.user });
      } else {
        // チェックの内容は画面からは受け取らず、保存した記録を使う。もう出した箱は、途中で止まった記録の続きだけをする。
        const p = ship.packed(order.id, box);
        if (!now.shipped && !p?.valid) throw new Blocked([{ label: `箱${box}` }], '「箱チェック完了」がまだな');
        const { stop, current } = slips(order.id, now);
        if (stop) throw new UserError(stop);
        ship.confirm(order.id, { box, seq: now.seq, tracking: current[0], checked: p?.checked, by: me.user, yamatoReceived: f.get('yamato') === '1' });
        done = tryDrafts().failed ? 'nodraft' : 'ship';
      }
      res.writeHead(303, { Location: `/order?id=${encodeURIComponent(order.id)}&done=${done}` });
      return res.end();
    } catch (error) {
      const known = error instanceof UserError;
      if (!known) onError(error);
      return reply(res, error instanceof Blocked ? 409 : known ? 400 : 500, layout('できませんでした', '<p><a href="/">発送の一覧へ</a></p>', known ? error.message : 'エラーが起きました'));
    }
  });
}

module.exports = { makeServer, omsLogin };

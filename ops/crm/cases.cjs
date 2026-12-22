'use strict';
// 顧客対応管理：対応記録、返事（日本語→相手の言葉→日本語に戻して確認→送る）、自動返信、担当・メモ・状態、返事待ちの見張り。
const { transaction } = require('./db.cjs');
const { fail, UserError, email } = require('./customers.cjs');
const { classify, detectLanguage, maskPersonal, restorePersonal } = require('../mailbridge/mailbridge.cjs');
const { translateProtected, Skip } = require('../mailbridge/reply-draft.cjs');
const { dayState, addDays } = require('../shipdate/plan.cjs');
const { CATEGORY } = require('./mailbridge-intake.cjs');
const { loadCalendar } = require('../shipdate/calendar-store.cjs');

const ROUTES = { mail: 'メール', rakuten: '楽天R-Messe', yahoo: 'Yahoo!メッセージ', phone: '電話', other: 'その他' };
const MAIL_LIKE = ['mail']; // OMSから送れる経路。モールはそのモールの画面に貼る。
const CLAIM = 'クレーム';
const APOLOGY = '自動（お詫び）';
const DELETED = '（保管期間を過ぎて削除）';
const hasKana = (s) => /[\u3040-\u30ff]/.test(s);
const NO_REPLY = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce)/i;
const jst = (date) => new Date(date.getTime() + 9 * 3600e3).toISOString();
const hasJapanese = (s) => /[\u3040-\u30ff\u3400-\u9fff]/.test(s);

function createCases(db, { config, customers, translate = null, send, now = () => new Date(), digestSections = [] }) {
  const at = () => now().toISOString();
  const get = (id) => db.prepare('SELECT * FROM cases WHERE id = ?').get(id) || fail('対応記録が見つかりません');
  const addMessage = (caseId, m) => Number(db.prepare('INSERT INTO messages(case_id, at, kind, by, text, ja, external_id, state) VALUES (?,?,?,?,?,?,?,?)')
    .run(caseId, m.at || at(), m.kind, m.by || '', m.text, m.ja || '', m.externalId || null, m.state || '').lastInsertRowid);
  const clean = (value, max, label) => {
    const text = String(value ?? '').replace(/\r\n?/g, '\n').trim();
    if (!text) fail(`${label}を入力してください`);
    if (text.length > max) fail(`${label}は${max}文字までです`);
    return text;
  };

  // --- 選択肢（状態・分類） ---
  const seed = db.prepare('INSERT OR IGNORE INTO options VALUES (?, ?, ?)');
  for (const [name, meaning] of config.statuses) seed.run('status', name, meaning);
  for (const name of config.categories) seed.run('category', name, '');
  const options = (kind) => db.prepare('SELECT name, meaning FROM options WHERE kind = ? ORDER BY rowid').all(kind);
  const addOption = (kind, name, meaning = 'open') => {
    if (!['status', 'category'].includes(kind) || !['open', 'done'].includes(meaning)) fail('指定が正しくありません');
    seed.run(kind, clean(name, 30, '名前'), kind === 'status' ? meaning : '');
  };
  const isOption = (kind, name) => Boolean(db.prepare('SELECT 1 FROM options WHERE kind = ? AND name = ?').get(kind, name));
  const doneStatuses = () => new Set(options('status').filter((o) => o.meaning === 'done').map((o) => o.name));

  // --- 翻訳 ---
  async function run(text, target, names) {
    if (!translate) fail('翻訳がつながっていません');
    try {
      return await translateProtected(translate, text, target, names);
    } catch (error) {
      if (error instanceof Skip) fail(error.message);
      throw error;
    }
  }
  async function toJapanese(text, names) {
    if (!translate) return { ja: '', language: '' };
    try {
      const { masked, map } = maskPersonal(text, names);
      const got = await translate(masked, 'ja');
      return { ja: restorePersonal(got.text, map), language: got.detected || '' };
    } catch {
      return { ja: '', language: '' }; // 訳せなくても記録は残す
    }
  }

  // --- 注文とお客さんの手がかり ---
  function findOrder(text) {
    const hits = db.prepare('SELECT key, number, customer_id FROM orders').all()
      .filter((o) => o.number.length >= 4 && new RegExp(`(?<![0-9A-Za-z-])${o.number.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![0-9A-Za-z-])`).test(text));
    return hits.length === 1 ? hits[0] : null;
  }

  // --- 受ける ---
  async function intake(input) {
    const route = ROUTES[input.route] ? input.route : fail('経路が正しくありません');
    const externalId = input.externalId ? `${route}:${input.externalId}` : '';
    const seen = () => externalId && db.prepare('SELECT case_id FROM messages WHERE external_id = ?').get(externalId)?.case_id;
    if (seen()) return { id: seen(), duplicate: true };
    const body = clean(input.body, 20000, '内容');
    const subject = String(input.subject ?? '').trim().slice(0, 200) || body.split('\n')[0].slice(0, 40);
    const address = email(input.address);
    const names = [input.name].filter(Boolean);
    const received = input.receivedAt || at();
    const supplier = config.supplierAddresses.map(email).some((s) => (s.startsWith('@') ? address.endsWith(s) : address === s));
    let language = input.language || detectLanguage(`${subject}\n${body}`);
    let ja = input.ja || '';
    // 英語に見えてもフランス語のことがあるので、仮名のない文は翻訳側の判定を使う。
    if (language !== 'ja' || !hasKana(`${subject}${body}`)) {
      const got = await toJapanese(body, names);
      if (!ja && got.language !== 'ja') ja = got.ja;
      language = got.language || language;
    }
    const detected = CATEGORY[classify(subject, `${body}\n${ja}`)];
    let category = input.category && isOption('category', input.category) ? input.category : detected;
    // MailBridgeは原文だけで分けるので、訳でクレームと分かったら上書きする。スタッフが選んだ分類は変えない。
    if (detected === CLAIM && !input.byStaff) category = CLAIM;

    const made = transaction(db, () => {
      if (seen()) return { id: seen(), duplicate: true };
      const order = input.orderKey
        ? db.prepare('SELECT key, customer_id FROM orders WHERE key = ?').get(input.orderKey) : findOrder(`${subject}\n${body}`);
      const customerId = input.customerId || order?.customer_id || (address ? customers.byEmail(address) : null);
      // 同じ相手の、終わっていない記録があれば続きにする。
      const done = doneStatuses();
      const open = address && db.prepare('SELECT * FROM cases WHERE route = ? AND address = ? ORDER BY id DESC').all(route, address).find((c) => !done.has(c.status));
      const id = open?.id ?? Number(db.prepare('INSERT INTO cases(customer_id, order_key, route, category, status, subject, address, contact, language, supplier, received_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .run(customerId ?? null, order?.key || '', route, category, options('status')[0].name, subject, address, String(input.name || input.contact || ''), language, supplier ? 1 : 0, received).lastInsertRowid);
      const turnedClaim = Boolean(open) && category === CLAIM && open.category !== CLAIM;
      if (turnedClaim) db.prepare('UPDATE cases SET category = ? WHERE id = ?').run(category, id);
      addMessage(id, { at: received, kind: 'in', by: address || input.name || ROUTES[route], text: body, ja, externalId });
      return { id, isNew: !open, turnedClaim };
    });
    if (!made.duplicate) await autoReply(made.id, { auto: Boolean(input.auto), body, ja, fresh: made.isNew || made.turnedClaim });
    return made;
  }

  // --- 自動返信 ---
  function canAutoSend(c, auto) {
    const domain = config.from.split('@')[1];
    return MAIL_LIKE.includes(c.route) && c.address && !auto && !NO_REPLY.test(c.address) && !c.address.endsWith(`@${domain}`)
      && (!config.autoSince || c.received_at >= config.autoSince);
  }

  async function deliver(messageId, c, mail) {
    // 送る前に印を付ける。途中で落ちたら「送れたか不明」のまま残し、自動では送り直さない。
    db.prepare("UPDATE messages SET state = 'unknown' WHERE id = ?").run(messageId);
    const state = await send(mail);
    db.prepare('UPDATE messages SET state = ?, at = ? WHERE id = ?').run(state, at(), messageId);
    return state;
  }

  const mailFor = (c, subject, text) => {
    const first = db.prepare("SELECT external_id FROM messages WHERE case_id = ? AND kind = 'in' AND external_id IS NOT NULL ORDER BY id DESC").get(c.id);
    const inReplyTo = /<[^<>\s]+>/.exec(first?.external_id || '')?.[0] || '';
    return { to: c.address, subject: subject.replace(/[\r\n]+/g, ' '), text, inReplyTo };
  };

  // テンプレートを相手の言葉にする。日本語と英語は書いた文、ほかは日本語から訳す。訳せなければ英語。
  async function localize(template, language) {
    const fill = (s, shop) => s.replace(/\{shop\}/g, shop);
    const written = (l) => ({ subject: fill(template[l].subject, l === 'ja' ? config.shopName : config.shopNameForeign), text: fill(template[l].body, l === 'ja' ? config.shopName : config.shopNameForeign) });
    if (template[language]) return written(language);
    try {
      const shop = `{{${config.shopNameForeign}}}`;
      return {
        subject: (await run(fill(template.ja.subject, shop), language, [])).text,
        text: (await run(fill(template.ja.body, shop), language, [])).text,
      };
    } catch {
      return written('en');
    }
  }

  async function autoReply(id, { auto, body, ja, fresh }) {
    const c = get(id);
    if (c.supplier || !canAutoSend(c, auto)) return; // 発注元には自動で返さない
    const claim = c.category === CLAIM;
    // 同じ相手への自動の返信は1日1通（往復を防ぐ）。お詫びは、先に普通の受付返信が出ていても1通は出す。
    const recent = db.prepare(`SELECT 1 FROM messages m JOIN cases c ON c.id = m.case_id WHERE c.address = ? AND m.kind IN ('ack','faq') AND m.at > ? ${claim ? 'AND m.by = ?' : ''}`)
      .get(c.address, new Date(now().getTime() - 24 * 3600e3).toISOString(), ...(claim ? [APOLOGY] : []));
    if (recent) return;
    const language = c.language && c.language !== 'unknown' ? c.language : (hasKana(body) ? 'ja' : 'en');
    // よくある質問の自動の答え。クレームは必ず人。
    const faq = !claim && matchFaq(`${c.subject}\n${body}\n${ja}`);
    if (faq && faq.auto && faq.approved >= config.faqMinApprovals) {
      let text = faq.answers[language];
      if (!text) text = await run(faq.answers.ja, language, []).then((got) => got.text, () => '');
      if (text) {
        const messageId = addMessage(id, { kind: 'faq', by: '自動', text, ja: faq.answers.ja });
        await deliver(messageId, c, mailFor(c, `Re: ${c.subject}`, text));
        return;
      }
    }
    if (!config.autoAck || !fresh) return;
    const template = claim ? config.claimAck : config.ack;
    const mail = await localize(template, language);
    const reference = template.ja.body.replace(/\{shop\}/g, config.shopName);
    const messageId = addMessage(id, { kind: 'ack', by: claim ? APOLOGY : '自動', text: mail.text, ja: reference });
    await deliver(messageId, c, mailFor(c, mail.subject, mail.text));
  }

  // --- よくある質問 ---
  const faqs = () => db.prepare('SELECT * FROM faqs ORDER BY id').all()
    .map((f) => ({ ...f, keywords: JSON.parse(f.keywords), answers: JSON.parse(f.answers), auto: Boolean(f.auto) }));
  const matchFaq = (text) => {
    const hits = faqs().filter((f) => f.keywords.some((k) => text.toLowerCase().includes(k.toLowerCase())));
    return hits.length === 1 ? hits[0] : null; // 2つ当てはまる質問は人が読む
  };
  function addFaq({ title, keywords, answers }) {
    const words = keywords.map((k) => k.trim()).filter((k) => k.length >= 2);
    if (!words.length) fail('言葉を2文字以上で入力してください');
    const filled = Object.fromEntries(Object.entries(answers).filter(([, v]) => v?.trim()));
    if (!filled.ja) fail('日本語の答えを入力してください');
    db.prepare('INSERT INTO faqs(title, keywords, answers) VALUES (?,?,?)').run(clean(title, 60, '質問の名前'), JSON.stringify(words), JSON.stringify(filled));
  }
  function setFaqAuto(id, on) {
    const faq = faqs().find((f) => f.id === id) || fail('見つかりません');
    if (on && faq.approved < config.faqMinApprovals) fail(`自動にできるのは、人が${config.faqMinApprovals}回そのまま送ったあとです（今 ${faq.approved}回）`);
    db.prepare('UPDATE faqs SET auto = ? WHERE id = ?').run(on ? 1 : 0, id);
  }

  // --- 返事 ---
  // 下書きを作る：訳して、日本語に戻す。送るのは、ここで確かめた文そのもの。
  async function draft(id, { japanese, by, faqId = null }) {
    const c = get(id);
    const words = clean(japanese, 5000, '返事');
    const who = clean(by, 40, '担当者');
    const names = [c.contact].filter(Boolean);
    let text = words;
    let back = '';
    let subject = `Re: ${c.subject}`;
    if (c.language !== 'ja') {
      if (!c.language || c.language === 'unknown') fail('お客さんの言葉が分からないので訳せません');
      text = (await run(words, c.language, names)).text;
      back = (await run(text, 'ja', names)).text;
      if (hasJapanese(c.subject)) subject = `Re: ${(await run(c.subject, c.language, names)).text}`;
    } else {
      text = words.replace(/\{\{([\s\S]*?)\}\}/g, '$1');
    }
    const faq = faqId && faqs().find((f) => f.id === faqId);
    const messageId = transaction(db, () => {
      db.prepare("DELETE FROM messages WHERE case_id = ? AND kind = 'draft'").run(id);
      return addMessage(id, { kind: 'draft', by: who, text, ja: words, state: JSON.stringify({ back, subject, faqId: faq && faq.answers.ja === words ? faqId : null }) });
    });
    return { messageId, language: c.language, text, back, subject };
  }

  const getDraft = (id) => {
    const row = db.prepare("SELECT * FROM messages WHERE case_id = ? AND kind = 'draft'").get(id);
    return row ? { messageId: row.id, by: row.by, text: row.text, japanese: row.ja, ...JSON.parse(row.state) } : null;
  };

  async function sendDraft(id, messageId) {
    const c = get(id);
    const d = getDraft(id);
    if (!d || d.messageId !== messageId) fail('下書きが変わっています。もう一度確かめてください');
    const mail = MAIL_LIKE.includes(c.route) && c.address;
    // 二度押しで2通出ないように、先に下書きでなくする。
    if (db.prepare("UPDATE messages SET kind = 'out' WHERE id = ? AND kind = 'draft'").run(messageId).changes !== 1) fail('すでに処理しています');
    if (d.faqId) db.prepare('UPDATE faqs SET approved = approved + 1 WHERE id = ?').run(d.faqId);
    markWorking(id);
    if (!mail) {
      db.prepare("UPDATE messages SET state = 'copy', at = ? WHERE id = ?").run(at(), messageId);
      return 'copy';
    }
    return deliver(messageId, c, mailFor(c, d.subject, d.text));
  }

  // 電話で返した、モールの画面に貼って送った、など。
  function recordReply(id, { text, by }) {
    get(id);
    addMessage(id, { kind: 'out', by: clean(by, 40, '担当者'), text: clean(text, 5000, '内容'), state: 'manual' });
    markWorking(id);
  }
  function confirmPasted(id, messageId) {
    if (db.prepare("UPDATE messages SET state = 'manual', at = ? WHERE id = ? AND case_id = ? AND state = 'copy'").run(at(), messageId, id).changes !== 1) fail('対象がありません');
  }
  function memo(id, { text, by }) {
    get(id);
    addMessage(id, { kind: 'memo', by: clean(by, 40, '担当者'), text: clean(text, 2000, 'メモ') });
  }
  function markWorking(id) {
    const [first, second] = options('status');
    if (second && get(id).status === first.name) db.prepare('UPDATE cases SET status = ? WHERE id = ?').run(second.name, id);
  }
  function update(id, { status, category, assignee, customerId, orderKey }) {
    const c = get(id);
    if (status !== undefined && !isOption('status', status)) fail('状態が正しくありません');
    if (category !== undefined && !isOption('category', category)) fail('分類が正しくありません');
    const order = orderKey ? db.prepare('SELECT key, customer_id FROM orders WHERE key = ?').get(orderKey) || fail('注文が見つかりません') : null;
    if (customerId && !db.prepare('SELECT 1 FROM customers WHERE id = ?').get(customerId)) fail('その番号のお客さんはいません');
    db.prepare('UPDATE cases SET status = ?, category = ?, assignee = ?, customer_id = ?, order_key = ? WHERE id = ?').run(
      status ?? c.status, category ?? c.category, assignee === undefined ? c.assignee : String(assignee).trim().slice(0, 40),
      customerId || order?.customer_id || c.customer_id, orderKey === undefined ? c.order_key : order?.key || '', id);
  }

  // --- 返事待ちの見張り ---
  // 営業日は出荷日の逆算と同じ、サーバーに保存されたOMSのカレンダー。読めないときは土日休みで数えて知らせる。
  function calendar() {
    const weekends = { weekly: [0, 6] };
    const file = config.calendarFile;
    if (!file) return { days: weekends, warning: 'OMSのカレンダーがつながっていないので、土日だけを休みとして数えています' };
    try {
      const loaded = loadCalendar(file);
      return loaded.calendar ? { days: loaded.calendar, warning: '' }
        : { days: weekends, warning: 'OMSのカレンダーが未設定なので、土日だけを休みとして数えています' };
    } catch {
      return { days: weekends, warning: 'OMSのカレンダーが読めないので、土日だけを休みとして数えています。確認してください' };
    }
  }
  function deadline(received, days = calendar().days) {
    const local = jst(new Date(received));
    let day = local.slice(0, 10);
    for (let left = config.overdueBusinessDays, guard = 0; left > 0 && guard < 400; guard++) {
      day = addDays(day, 1);
      if (dayState(days, day) !== 'off') left--;
    }
    return new Date(`${day}T${local.slice(11, 19)}+09:00`);
  }
  // 自動の受付返信は返事に数えない。送っていない（見本）ものも数えない。
  function waitingSince(id) {
    let since = null;
    for (const m of db.prepare('SELECT at, kind, state FROM messages WHERE case_id = ? ORDER BY at, id').all(id)) {
      if (m.kind === 'in') since ??= m.at;
      else if (['out', 'faq'].includes(m.kind) && ['sent', 'manual'].includes(m.state)) since = null;
    }
    return since;
  }

  // クレームと発注元は、届いた瞬間にアラート。返事をするか「確認した」で消え、次に届けばまた出る。
  function alerting(c) {
    if (!(c.category === CLAIM || c.supplier) || c.purged_at || doneStatuses().has(c.status)) return false;
    const row = db.prepare("SELECT MAX(CASE WHEN kind = 'in' THEN id END) AS received, MAX(CASE WHEN kind IN ('out','faq') AND state IN ('sent','manual') THEN id END) AS replied FROM messages WHERE case_id = ?").get(c.id);
    return row.received > Math.max(row.replied || 0, c.alert_seen);
  }
  function seenAlert(id, by) {
    get(id);
    const who = clean(by, 40, '担当者');
    db.prepare('UPDATE cases SET alert_seen = (SELECT MAX(id) FROM messages WHERE case_id = ?) WHERE id = ?').run(id, id);
    addMessage(id, { kind: 'memo', by: who, text: 'アラートを確認した' });
  }

  function view(c, days) {
    const since = doneStatuses().has(c.status) ? null : waitingSince(c.id);
    const customer = c.customer_id ? db.prepare('SELECT name FROM customers WHERE id = ?').get(c.customer_id) : null;
    const order = c.order_key ? db.prepare('SELECT number, channel FROM orders WHERE key = ?').get(c.order_key) : null;
    return {
      ...c, routeName: ROUTES[c.route], done: doneStatuses().has(c.status), customerName: customer?.name || c.contact || c.address,
      orderNumber: order?.number || '', overdue: Boolean(since) && now() >= deadline(since, days), alert: alerting(c),
    };
  }
  function list({ customerId, orderKey } = {}) {
    const { days } = calendar();
    return db.prepare('SELECT * FROM cases ORDER BY received_at DESC, id DESC').all()
      .filter((c) => (!customerId || c.customer_id === customerId) && (!orderKey || c.order_key === orderKey)).map((c) => view(c, days));
  }
  const alerts = () => list().filter((c) => c.alert);
  const detail = (id) => ({
    ...view(get(id), calendar().days), draft: getDraft(id),
    messages: db.prepare("SELECT id, at, kind, by, text, ja, state FROM messages WHERE case_id = ? AND kind <> 'draft' ORDER BY at, id").all(id),
    faq: (() => {
      const c = get(id);
      if (c.category === CLAIM || c.supplier) return null;
      const texts = db.prepare("SELECT text, ja FROM messages WHERE case_id = ? AND kind = 'in'").all(id);
      return matchFaq(`${c.subject}\n${texts.map((m) => `${m.text}\n${m.ja}`).join('\n')}`);
    })(),
  });

  // 朝の知らせ：営業日の決まった時刻より後に、1日1通だけ。
  async function digest() {
    const local = jst(now());
    const day = local.slice(0, 10);
    if (dayState(calendar().days, day) === 'off' || Number(local.slice(11, 13)) < config.digestHour) return null;
    const late = list().filter((c) => c.overdue);
    const { warning } = calendar();
    // ほかのブロックが足す行（封入物の残りなど）。
    const extra = digestSections.flatMap((section) => section());
    if ((!late.length && !extra.length) || db.prepare('INSERT OR IGNORE INTO digests VALUES (?, ?)').run(day, at()).changes !== 1) return null;
    const mail = {
      to: config.notify, subject: late.length ? `返事待ちが${late.length}件あります（${day}）` : `朝のお知らせ（${day}）`,
      text: [...late.map((c) => `・対応${c.id} ${c.customerName}／${c.category}／${c.assignee || '担当なし'}／${c.subject}`), ...extra].join('\n') + (warning ? `\n\n※${warning}` : ''),
    };
    return { mail, state: await send(mail) };
  }

  // --- 保管期間 ---
  // 注文に関わるやりとりは7年、ほかは3年。最後のやりとりから数え、終わった記録だけを候補にする。自動では消さない。
  function expired() {
    const done = doneStatuses();
    return db.prepare("SELECT c.*, COALESCE(MAX(m.at), c.received_at) AS last_at, COALESCE(MAX(m.id), 0) AS last_id FROM cases c LEFT JOIN messages m ON m.case_id = c.id WHERE c.purged_at = '' GROUP BY c.id ORDER BY last_at").all()
      .map((c) => {
        const order = Boolean(c.order_key) || config.orderCategories.includes(c.category);
        const years = order ? config.retentionYears.order : config.retentionYears.other;
        const until = new Date(c.last_at);
        until.setUTCFullYear(until.getUTCFullYear() + years);
        return { id: c.id, token: `${c.id}:${c.last_id}`, lastAt: c.last_at, years, order, category: c.category, status: c.status, subject: c.subject, done: done.has(c.status), due: now() >= until };
      }).filter((c) => c.due);
  }
  const retention = () => {
    const all = expired();
    return { candidates: all.filter((c) => c.done), unfinished: all.filter((c) => !c.done) };
  };
  // 一覧で確認した分だけを消す。確認のあとに動きがあった記録は消さない。
  function purge(tokens, by) {
    const who = clean(by, 40, '担当者');
    const chosen = new Set(tokens);
    if (!chosen.size) fail('消す記録を選んでください');
    return transaction(db, () => {
      const targets = retention().candidates.filter((c) => chosen.has(c.token));
      for (const { id } of targets) {
        db.prepare("UPDATE messages SET text = '', ja = '', by = '', state = '' WHERE case_id = ?").run(id);
        db.prepare("UPDATE cases SET subject = ?, address = '', contact = '', purged_at = ? WHERE id = ?").run(DELETED, at(), id);
        db.prepare('INSERT INTO purges VALUES (?, ?, ?)').run(id, at(), who);
      }
      return { deleted: targets.length, skipped: chosen.size - targets.length };
    });
  }

  // --- テンプレート ---
  const templates = () => db.prepare('SELECT name, body FROM templates ORDER BY name').all();
  const saveTemplate = (name, body) => db.prepare('INSERT INTO templates VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET body = excluded.body')
    .run(clean(name, 40, 'テンプレートの名前'), clean(body, 5000, '本文'));

  // 越境ECの注文の文字（名入れ・備考）を訳して、原文と並べる。原文は書き換えない。
  async function translateOrder(orderKey) {
    const order = db.prepare('SELECT items FROM orders WHERE key = ?').get(orderKey) || fail('注文が見つかりません');
    const out = [];
    for (const item of JSON.parse(order.items)) {
      for (const [label, value] of [['商品名', item.name], ...Object.entries(item.options || {})]) {
        const text = String(value ?? '');
        if (!text || hasJapanese(text)) continue;
        const got = await toJapanese(text, []);
        out.push({ label, original: text, ja: got.ja || '（訳せませんでした）' });
      }
    }
    return out;
  }

  return { intake, draft, sendDraft, recordReply, confirmPasted, memo, update, list, detail, digest, options, addOption,
    faqs, addFaq, setFaqAuto, alerts, seenAlert, calendar, retention, purge, templates, saveTemplate, translateOrder, deadline };
}

module.exports = { createCases, ROUTES, UserError };

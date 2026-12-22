'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDb } = require('./db.cjs');
const { createCustomers } = require('./customers.cjs');
const { createCases } = require('./cases.cjs');
const { makeSender } = require('./send.cjs');
const { makeServer } = require('./server.cjs');
const { fromMailBridgeCopy } = require('./mailbridge-intake.cjs');
const { processMessage } = require('../mailbridge/mailbridge.cjs');
const { buildRawReturn } = require('../mailbridge/filing.cjs');
const base = require('./config.json');
const samples = require('./sample-data.json');

const detect = (s) => (/[\u3040-\u30ff]/.test(s) ? 'ja' : /[\u0e00-\u0e7f]/.test(s) ? 'th' : /[\u4e00-\u9fff]/.test(s) ? 'zh-CN' : /Bonjour/.test(s) ? 'fr' : 'en');
const translate = async (text, target) => ({ text: `<${target}>${text}`, detected: detect(text) });
const TEST_TO = ['hanako@example.com', 'john@example.org', 'staff@example.invalid'];

function setup(t, { config = {}, translator = translate } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-'));
  const db = openDb(path.join(dir, 'crm.db'));
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const clock = { at: new Date('2026-12-22T01:00:00Z') }; // 火曜 10:00
  const now = () => clock.at;
  const cfg = { ...structuredClone(base), mode: 'test', testRecipients: TEST_TO, ...config };
  const sent = [];
  const customers = createCustomers(db, { now });
  const cases = createCases(db, { config: cfg, customers, translate: translator, now, send: makeSender({ config: cfg, transport: async (m) => sent.push(m) }) });
  const ids = samples.orders.map((o) => customers.ingest(o));
  const mail = (extra) => cases.intake({ route: 'mail', address: 'john@example.org', subject: 'Question', body: 'Do you ship abroad?', ...extra });
  return { db, clock, cfg, sent, customers, cases, ids, mail };
}

test('名前と電話番号が同じなら同じ人。切り離すと別の人になり、取り込み直しても戻らない', (t) => {
  const { customers, ids } = setup(t);
  assert.equal(ids[0], ids[1]); // 空白と +81 の書き方が違っても同じ
  assert.equal(customers.ingest(samples.orders[0]), ids[0]);
  let c = customers.detail(ids[0]);
  assert.deepEqual([c.count, c.total, c.channels.sort()], [2, 18580, ['rakuten', 'shop']]);
  const other = customers.detach('rakuten:2');
  assert.equal(customers.ingest(samples.orders[1]), other);
  assert.equal(customers.detail(ids[0]).count, 1);
  customers.saveProfile(other, { weddingDate: '2027-03-03' });
  customers.merge(ids[0], other);
  assert.equal(customers.detail(ids[0]).weddingDate, '2027-01-10'); // 残す方にある値はそのまま
  const empty = customers.ingest({ channel: 'yahoo', id: 'm', number: 'Y-m001', placedAt: '2026-12-01T00:00:00Z', buyer: { name: '別名', phone: '0900000007' } });
  customers.merge(empty, ids[0]);
  assert.equal(customers.detail(empty).weddingDate, '2027-01-10');
  assert.equal(customers.detail(empty).count, 3);
  assert.equal(customers.ingest(samples.orders[0]), empty);
});

test('電話番号がない注文はまとめない。取消は回数と金額に数えない', (t) => {
  const { customers } = setup(t);
  const order = (id, extra) => ({ channel: 'yahoo', id, number: `Y-${id}`, placedAt: '2026-12-01T00:00:00Z', total: 100, buyer: { name: '同姓 同名' }, ...extra });
  assert.notEqual(customers.ingest(order('1')), customers.ingest(order('2')));
  const id = customers.ingest(order('3', { cancelled: true }));
  assert.deepEqual([customers.detail(id).count, customers.detail(id).total], [0, 0]);
});

test('式の日と夫婦のアドレス、同意は本店だけ。確認は同じアドレスに一度だけ', (t) => {
  const { customers, ids } = setup(t);
  const c = customers.detail(ids[0]);
  assert.deepEqual([c.weddingDate, c.brideEmail, c.groomEmail], ['2027-01-10', 'hanako@example.com', 'taro@example.com']);
  assert.deepEqual(c.consents.map((x) => [x.email, x.state]), [['hanako@example.com', 'yes']]);
  assert.equal(customers.askOnce(ids[0], 'taro@example.com'), true);
  assert.equal(customers.askOnce(ids[0], 'taro@example.com'), false);
  assert.equal(customers.askOnce(ids[0], 'hanako@example.com'), false);
  const mall = customers.ingest({ channel: 'rakuten', id: '9', number: 'R-9009', placedAt: '2026-12-01T00:00:00Z', buyer: { name: 'モール客', phone: '0900000009' }, member: { weddingDate: '2027-02-02' } });
  assert.equal(customers.detail(mall).weddingDate, '');
});

test('MailBridgeのコピーが対応記録になり、お客さんと注文につながる。同じメールは1回だけ', async (t) => {
  const { cases, ids, sent } = setup(t);
  const result = await processMessage({ subject: 'Broken item', body: 'The item in order L-1003 arrived broken.', fromAddress: 'john@example.org', returnAddress: 'box@example.invalid', translator: async () => '注文の品が壊れて届きました。' });
  const raw = buildRawReturn({ result, storeAddress: 'box@example.invalid', messageIdSeed: 'x', originalMessageId: '<abc@example.org>' });
  const input = fromMailBridgeCopy(raw);
  const { id } = await cases.intake(input);
  const c = cases.detail(id);
  assert.deepEqual([c.category, c.language, c.customer_id, c.order_key, c.subject], ['クレーム', 'en', ids[2], 'shop:3', 'Broken item']);
  assert.equal(c.messages[0].ja, '注文の品が壊れて届きました。');
  assert.equal((await cases.intake(input)).duplicate, true);
  assert.equal(cases.list().length, 1);
  assert.deepEqual([sent.length, sent[0].inReplyTo], [1, '<abc@example.org>']); // クレームにも受付の返信は出る
});

test('受付の自動返信は1日1通。機械のメール・自社・電話・モールには出さない', async (t) => {
  const { cases, sent, mail, clock } = setup(t);
  await mail({ externalId: 'a' });
  assert.match(sent[0].text, /We have received/);
  await mail({ externalId: 'b', body: 'One more thing' });
  await cases.intake({ route: 'mail', address: 'no-reply@example.org', body: 'auto' });
  await cases.intake({ route: 'mail', address: 'info@example.invalid', body: 'loop' });
  await cases.intake({ route: 'phone', name: '見本', body: '電話' });
  await cases.intake({ route: 'yahoo', address: 'relay@example.net', body: 'モール' });
  assert.equal(sent.length, 1);
  assert.equal(cases.list().filter((c) => c.address === 'john@example.org').length, 1);
  clock.at = new Date('2026-12-24T01:00:00Z');
  await cases.intake({ route: 'mail', address: 'hanako@example.com', body: 'こんにちは' });
  assert.match(sent[1].text, /受け付けました/);
});

test('見本の設定では何も出ていかない。試験の設定でも、試験のあて先以外は出ない', async (t) => {
  const preview = setup(t, { config: { mode: 'preview' } });
  await preview.mail();
  assert.equal(preview.sent.length, 0);
  assert.equal(preview.cases.detail(1).messages[1].state, 'preview');
  const held = setup(t, { config: { testRecipients: [] } });
  await held.mail();
  assert.equal(held.sent.length, 0);
  assert.equal(held.cases.detail(1).messages[1].state, 'held');
  assert.throws(() => makeSender({ config: { ...base, mode: 'live' } }));
});

test('返事は訳して日本語に戻し、確かめた文だけを一度だけ送る', async (t) => {
  const { cases, sent, mail } = setup(t);
  const { id } = await mail({ name: 'John' });
  const d = await cases.draft(id, { japanese: '{{Emma}} で彫ります。John様', by: '佐藤' });
  assert.equal(d.language, 'en');
  assert.ok(d.text.startsWith('<en>') && d.text.includes('Emma') && d.text.includes('John') && d.back.startsWith('<ja><en>'));
  const newer = await cases.draft(id, { japanese: '送ります', by: '佐藤' });
  await assert.rejects(cases.sendDraft(id, d.messageId), /下書きが変わって/);
  const results = await Promise.allSettled([cases.sendDraft(id, newer.messageId), cases.sendDraft(id, newer.messageId)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(sent.length, 2); // 受付返信と返事
  assert.equal(sent[1].text, newer.text);
  assert.equal(cases.detail(id).status, '対応中');
});

test('翻訳が壊れた・つながっていないときは送る文を作らない。受けた記録は残る', async (t) => {
  const broken = setup(t, { translator: async () => ({ text: '伏せ字が消えた', detected: 'en' }) });
  const a = await broken.mail();
  await assert.rejects(broken.cases.draft(a.id, { japanese: '{{Emma}}', by: '佐藤' }), /伏せ字/);
  const none = setup(t, { translator: null });
  const b = await none.mail();
  await assert.rejects(none.cases.draft(b.id, { japanese: 'はい', by: '佐藤' }), /翻訳がつながって/);
  assert.equal(none.cases.detail(b.id).messages[0].text, 'Do you ship abroad?');
});

test('モールの返事は貼って送る扱い。貼ったと記録するまで返事待ちのまま', async (t) => {
  const { cases, sent, clock } = setup(t);
  const { id } = await cases.intake({ route: 'rakuten', name: '見本花子', body: 'のしは付けられますか？', orderKey: 'rakuten:2' });
  const d = await cases.draft(id, { japanese: '付けられます。', by: '佐藤' });
  assert.equal(await cases.sendDraft(id, d.messageId), 'copy');
  assert.equal(sent.length, 0);
  clock.at = new Date('2026-12-24T01:00:00Z');
  assert.equal(cases.list()[0].overdue, true);
  cases.confirmPasted(id, d.messageId);
  assert.equal(cases.list()[0].overdue, false);
});

test('1営業日で赤。休みの日は数えない。朝の知らせは1日1通。社内メモと受付返信は返事に数えない', async (t) => {
  const { cases, sent, mail, clock } = setup(t);
  clock.at = new Date('2026-12-25T01:00:00Z'); // 金曜 10:00
  const { id } = await mail();
  cases.memo(id, { text: '社内の話', by: '佐藤' });
  clock.at = new Date('2026-12-28T00:59:00Z'); // 月曜 9:59
  assert.equal(cases.list()[0].overdue, false);
  assert.equal(await cases.digest(), null);
  clock.at = new Date('2026-12-28T01:00:00Z');
  assert.equal(cases.list()[0].overdue, true);
  assert.equal((await cases.digest()).state, 'sent');
  assert.equal(await cases.digest(), null);
  assert.ok(!sent.at(-1).text.includes('社内の話'));
  assert.ok(!sent.some((m) => m.to === 'john@example.org' && m.text.includes('社内の話')));
  cases.recordReply(id, { text: '電話で説明', by: '佐藤' });
  assert.equal(cases.list()[0].overdue, false);
});

test('よくある質問は人が何回かそのまま送ってから自動。クレームと発注元には自動で答えない', async (t) => {
  const { cases, sent, mail, clock } = setup(t, { config: { faqMinApprovals: 1, supplierAddresses: ['buyer@example.org'], testRecipients: [...TEST_TO, 'buyer@example.org', 'a@example.org'] } });
  cases.addFaq({ title: '海外発送', keywords: ['abroad'], answers: { ja: '海外にも送ります。', en: 'We ship abroad.' } });
  assert.throws(() => cases.setFaqAuto(1, true), /自動にできる/);
  const first = await mail();
  assert.equal(cases.detail(first.id).faq.title, '海外発送');
  const d = await cases.draft(first.id, { japanese: '海外にも送ります。', by: '佐藤', faqId: 1 });
  await cases.sendDraft(first.id, d.messageId);
  cases.setFaqAuto(1, true);
  clock.at = new Date('2026-12-24T01:00:00Z');
  await cases.intake({ route: 'mail', address: 'a@example.org', body: 'Do you ship abroad?' });
  assert.equal(sent.at(-1).text, 'We ship abroad.');
  await cases.intake({ route: 'mail', address: 'hanako@example.com', body: 'The broken item. Can you send abroad?' });
  await cases.intake({ route: 'mail', address: 'buyer@example.org', body: 'Do you ship abroad?' });
  assert.equal(sent.filter((m) => m.text === 'We ship abroad.').length, 1);
});

test('状態と分類は増やせる。終わり扱いの状態は返事待ちにしない', async (t) => {
  const { cases, mail, clock } = setup(t);
  const { id } = await mail();
  cases.addOption('status', '返品待ち', 'open');
  cases.addOption('category', '返品');
  cases.update(id, { status: '返品待ち', category: '返品', assignee: '佐藤' });
  clock.at = new Date('2026-12-24T01:00:00Z');
  assert.equal(cases.list()[0].overdue, true);
  cases.update(id, { status: '終わった' });
  assert.equal(cases.list()[0].overdue, false);
  assert.throws(() => cases.update(id, { status: 'ない状態' }), /状態/);
  assert.throws(() => cases.update(id, { customerId: 999 }), /お客さん/);
});

test('注文の外国語の文字を訳して、原文と並べる', async (t) => {
  const { cases } = setup(t);
  const rows = await cases.translateOrder('shop:3');
  assert.deepEqual(rows, [{ label: 'message', original: 'Happy wedding', ja: '<ja>Happy wedding' }]);
});

test('画面：パスワード、ほかのサイトからの操作、差し込まれた文字、CSVの権限', async (t) => {
  const s = setup(t);
  const tokens = { staffToken: 's'.repeat(32), adminToken: 'a'.repeat(32), apiToken: 'p'.repeat(32) };
  const server = makeServer({ db: s.db, cases: s.cases, customers: s.customers, config: s.cfg, ...tokens });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = (token) => ({ authorization: `Basic ${Buffer.from(`u:${token}`).toString('base64')}` });
  const get = (p, token = tokens.staffToken) => fetch(base + p, { headers: auth(token) });
  const post = (p, body, origin = base) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { ...auth(tokens.staffToken), origin, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });

  assert.equal((await fetch(`${base}/cases`)).status, 401);
  assert.equal((await post('/cases/new', { route: 'phone', body: 'x' }, 'https://evil.example')).status, 403);
  const made = await post('/cases/new', { route: 'mail', name: '<script>x</script>', address: 'john@example.org', body: '<img src=x onerror=alert(1)>' });
  assert.equal(made.status, 303);
  assert.equal(s.sent.length, 0); // 手で記録した分に自動返信はしない
  const html = await (await get(made.headers.get('location'))).text();
  assert.ok(!html.includes('<script>x') && !html.includes('<img src=x'));
  for (const p of ['/cases', '/cases/new', '/customers', `/customers/${s.ids[0]}`, '/order?key=shop%3A3&translate=1', '/settings']) assert.equal((await get(p)).status, 200, p);
  assert.equal((await get('/customers.csv')).status, 401);
  s.customers.ingest({ channel: 'yahoo', id: 'f', number: 'Y-f001', placedAt: '2026-12-01T00:00:00Z', buyer: { name: '=HYPERLINK("x")' } });
  const csv = await (await get('/customers.csv', tokens.adminToken)).text();
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  const api = (token) => fetch(`${base}/api/messages`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ route: 'other', body: 'api' }) });
  assert.equal((await api(tokens.staffToken)).status, 401);
  assert.equal((await api(tokens.apiToken)).status, 200);
});

test('MailBridgeの箱を読むだけで取り込む。開始日が空なら自動返信しない。何度読んでも増えない', async (t) => {
  const { readMailBridge } = require('./worker.cjs');
  const { cases, cfg, sent } = setup(t);
  const result = await processMessage({ subject: 'のしについて', body: 'のしは付けられますか？', fromAddress: 'hanako@example.com', returnAddress: 'box@example.invalid' });
  assert.equal(result.category, 'inquiry'); // 全角の「？」も問い合わせ
  const source = Buffer.from(buildRawReturn({ result, storeAddress: 'box@example.invalid', messageIdSeed: 'w', originalMessageId: '<w@example.com>' }));
  const opened = [];
  const client = {
    getMailboxLock: async (folder, options) => { opened.push([folder, options.readOnly]); return { release() {} }; },
    async *fetch() { if (opened.at(-1)[0].endsWith('inquiry')) yield { source, internalDate: new Date('2026-12-22T00:00:00Z') }; },
  };
  const read = () => readMailBridge({ client, cases, config: cfg, onError: (e) => { throw e; } });
  assert.equal(await read(), 1);
  assert.equal(await read(), 0);
  assert.ok(opened.every(([, readOnly]) => readOnly === true));
  assert.equal(sent.length, 0);
});

test('クレームはお詫びの自動返信。普通の受付のあとでも1通出る。発注元には出さない', async (t) => {
  const { cases, sent, mail } = setup(t, { config: { supplierAddresses: ['@supplier.example'], testRecipients: [...TEST_TO, 'b@supplier.example'] } });
  await mail();
  assert.match(sent[0].subject, /received/);
  await mail({ body: 'It arrived broken.' });
  await mail({ body: 'Still broken.' });
  assert.equal(sent.length, 2);
  assert.match(sent[1].text, /very sorry/);
  const s = await cases.intake({ route: 'mail', address: 'b@supplier.example', body: '納品の件です' });
  assert.equal(sent.length, 2);
  assert.deepEqual(cases.alerts().map((c) => c.id).sort(), [1, s.id].sort());
});

test('chocolate や plate はクレームにしない', (t) => {
  const { classify } = require('../mailbridge/mailbridge.cjs');
  assert.notEqual(classify('', 'Can I get a chocolate plate?'), 'complaint');
  assert.equal(classify('', 'My parcel is late.'), 'complaint');
});

test('アラートは届いた瞬間に出て、確認か返事で消え、次に届くとまた出る', async (t) => {
  const { cases, mail } = setup(t);
  const { id } = await mail({ body: 'The item is damaged.' });
  assert.equal(cases.alerts().length, 1);
  assert.equal(cases.list()[0].overdue, false); // 1営業日を待たない
  cases.seenAlert(id, '佐藤');
  assert.equal(cases.alerts().length, 0);
  await mail({ body: 'Any news? It is damaged.' });
  assert.equal(cases.alerts().length, 1);
  cases.recordReply(id, { text: '電話した', by: '佐藤' });
  assert.equal(cases.alerts().length, 0);
});

test('自動返信は届いた言葉で返す。訳せなければ英語。中国語・フランス語を取り違えない', async (t) => {
  const s = setup(t, { config: { testRecipients: ['t@example.org', 'c@example.org', 'f@example.org'] } });
  const send = (address, body) => s.cases.intake({ route: 'mail', address, body });
  await send('t@example.org', 'สวัสดีครับ');
  await send('c@example.org', '你好，请问可以刻字吗');
  await send('f@example.org', 'Bonjour, livrez-vous en France ?');
  assert.deepEqual(s.sent.map((m) => m.text.slice(0, 7)), ['<th>お問い', '<zh-CN>', '<fr>お問い']);
  assert.ok(s.sent.every((m) => m.text.includes('Luna Luce')));
  const failing = setup(t, { translator: async (text, target) => { if (target !== 'ja') throw new Error('down'); return translate(text, target); } });
  await failing.mail({ body: 'Bonjour' });
  assert.match(failing.sent[0].text, /We have received/);
});

test('営業日はOMSのカレンダーで数える。年末年始は赤くしない。読めなければ知らせる', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cal-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'calendar.json');
  fs.writeFileSync(file, JSON.stringify({ schema: 'luna-oms-calendar/1', revision: 1, days: { weekly: [0, 6], on: [], off: [], am: [], long: [{ from: '2026-12-26', to: '2027-01-04' }] } }));
  const { cases, mail, clock } = setup(t, { config: { calendarFile: file } });
  clock.at = new Date('2026-12-25T01:00:00Z');
  await mail();
  clock.at = new Date('2027-01-04T05:00:00Z');
  assert.equal(cases.list()[0].overdue, false);
  assert.equal(await cases.digest(), null);
  clock.at = new Date('2027-01-05T01:00:00Z');
  assert.equal(cases.list()[0].overdue, true);
  assert.equal(cases.calendar().warning, '');
  fs.writeFileSync(file, '{');
  assert.match(cases.calendar().warning, /読めない/);
});

test('注文関係は7年、ほかは3年。一覧で確認した分だけ本文を消す', async (t) => {
  const { db, cases, clock, mail } = setup(t);
  const other = await mail({ subject: 'Hello', body: 'Do you have a catalogue?' });
  const order = await cases.intake({ route: 'phone', body: 'L-1001の件', category: '問い合わせ' });
  const open = await cases.intake({ route: 'other', body: '終わっていない話' });
  for (const id of [other.id, order.id]) cases.update(id, { status: '終わった' });
  clock.at = new Date('2029-12-21T00:00:00Z');
  assert.equal(cases.retention().candidates.length, 0);
  clock.at = new Date('2029-12-23T00:00:00Z');
  const found = cases.retention();
  assert.deepEqual([found.candidates.map((c) => c.id), found.unfinished.map((c) => c.id)], [[other.id], [open.id]]);
  assert.deepEqual(cases.purge([`${other.id}:0`], '佐藤'), { deleted: 0, skipped: 1 }); // 一覧のあとに変わった分は消さない
  assert.deepEqual(cases.purge([found.candidates[0].token], '佐藤'), { deleted: 1, skipped: 0 });
  const gone = cases.detail(other.id);
  assert.deepEqual([gone.address, gone.messages.every((m) => !m.text && !m.ja)], ['', true]);
  assert.equal(cases.detail(order.id).messages[0].text, 'L-1001の件');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM purges').get().n, 1);
  clock.at = new Date('2033-12-23T00:00:00Z');
  assert.deepEqual(cases.retention().candidates.map((c) => c.id), [order.id]);
});

test('画面：急ぎの帯が出る。削除の画面は顧客情報を扱える人だけ', async (t) => {
  const s = setup(t);
  const tokens = { staffToken: 's'.repeat(32), adminToken: 'a'.repeat(32), apiToken: 'p'.repeat(32) };
  const server = makeServer({ db: s.db, cases: s.cases, customers: s.customers, config: s.cfg, ...tokens });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  await s.mail({ body: 'broken' });
  const get = (p, token) => fetch(`http://127.0.0.1:${server.address().port}${p}`, { headers: { authorization: `Basic ${Buffer.from(`u:${token}`).toString('base64')}` } });
  for (const p of ['/cases', '/customers', '/settings']) assert.match(await (await get(p, tokens.staffToken)).text(), /急ぎ 1件/, p);
  assert.equal((await get('/retention', tokens.staffToken)).status, 401);
  assert.equal((await get('/retention', tokens.adminToken)).status, 200);
});

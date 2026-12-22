'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOutbox } = require('./outbox.cjs');
const { shippingJobs, receivedJob } = require('./shipments.cjs');
const { render } = require('./template.cjs');
const { toEml } = require('./eml.cjs');
const split = require('../ordersplit/split.cjs');
const base = require('./config.json');
const templates = require('./templates.json');

const order = (extra = {}) => ({
  id: '9001', number: '00009001', channel: 'shop', weddingDate: '2027-05-08',
  buyer: { name: '見本 花子', email: 'hanako@example.com' },
  lines: [
    { id: '1', name: '見本A', quantity: 30, options: {} },
    { id: '2', name: '見本B', quantity: 1, options: { 名入れのお名前: 'Hanako & Taro' } },
  ],
  ...extra,
});
const receipt = (no, tracking, extra = {}) => ({ orderId: '9001', no, control: `W9001P${no}`, tracking, recordedAt: '2027-01-10T00:00:00Z', ...extra });
const twoParcels = (o) => split.split(o, split.createPlan(o), { items: [{ lineId: '2', quantity: 1 }], reason: '試験' }, require('../ordersplit/config.json'));
const make = (config = {}, transport, file = ':memory:') => {
  const sent = [];
  const outbox = createOutbox({ file, templates, config: { ...base, mode: 'test', autoSince: '2027-01-01T00:00:00Z', ...config }, transport: transport || (async (m) => { sent.push(m); }) });
  return { outbox, sent };
};
const confirm = (receipts) => receipts.map((r) => ({ orderId: r.orderId, no: r.no, shippedAt: r.recordedAt }));
const jobsFor = (o, receipts, plans = {}, mode = 'each') => shippingJobs([o], plans, receipts, { partialShipment: mode }, confirm(receipts)).jobs;

test('差し込み：名前・商品・式の日・名入れ・伝票番号が入り、ない項目は行ごと消える', () => {
  const { outbox } = make();
  const [item] = outbox.preview(jobsFor(order(), [receipt(1, '123456789012')])).ready;
  for (const text of ['見本 花子 様', '・見本A × 30', 'Hanako & Taro', '2027年5月8日（土）', '123456789012']) assert.ok(item.mail.body.includes(text), text);
  assert.ok(!/領収書|残りの品|\{/.test(item.mail.body));
  const [plain] = outbox.preview(jobsFor(order({ weddingDate: '', lines: [{ id: '1', name: '見本A', quantity: 2, options: {} }] }), [receipt(1, '123456789012')])).ready;
  assert.ok(!/お式の日|名入れ/.test(plain.mail.body));
});

test('お客さんの文字の中の差し込み記号は展開せず、件名に改行は入らない', () => {
  const { outbox } = make();
  const o = order({ buyer: { name: '{店名}\r\nBcc: x@example.com', email: 'a@example.com' } });
  const [item] = outbox.preview([receivedJob(o)]).ready;
  assert.ok(item.mail.body.includes('{店名} Bcc: x@example.com 様'));
  assert.ok(!/[\r\n]/.test(item.mail.subject));
  assert.throws(() => render({ subject: '{なまえ}', body: [] }, {}), /差し込みにない/);
});

test('足りない・おかしい注文は送らず理由を出す', () => {
  const { outbox } = make();
  const reason = (o) => outbox.preview([receivedJob(o)]).blocked[0].blocked;
  assert.match(reason(order({ buyer: { name: '', email: 'a@example.com' } })), /お客さんの名前/);
  assert.match(reason(order({ buyer: { name: 'a', email: 'a@example.com,b@example.com' } })), /アドレス/);
  assert.match(reason(order({ buyer: { name: 'a', email: 'a@example.com\r\nBcc: b@example.com' } })), /アドレス/);
  assert.match(reason(order({ channel: 'rakuten' })), /販路/);
  assert.match(reason(order({ cancelled: true })), /キャンセル/);
});

test('便ごとに1通。分割中は残りの便を知らせ、その便の品だけ載せる', () => {
  const o = order();
  const plans = { 9001: twoParcels(o) };
  const { outbox } = make();
  const first = outbox.preview(jobsFor(o, [receipt(1, '000000000001')], plans)).ready;
  assert.equal(first.length, 1);
  assert.ok(first[0].mail.body.includes('あと1便'));
  assert.ok(!first[0].mail.body.includes('見本B'));
  assert.ok(!first[0].mail.body.includes('Hanako'));
  assert.equal(jobsFor(o, [receipt(1, '000000000001')], plans, 'wait_all').length, 0);
  const all = jobsFor(o, [receipt(1, '000000000001'), receipt(2, '000000000002')], plans, 'wait_all');
  assert.equal(all.length, 1);
  assert.deepEqual(all[0].parcel.tracking, ['000000000001', '000000000002']);
});

test('合わない伝票番号は保留', () => {
  const { jobs, held } = shippingJobs([order()], {}, [
    receipt(1, '12345'), receipt(1, '000000000001', { control: 'W1P1' }), receipt(2, '000000000002'),
    receipt(1, '000000000003', { orderId: '1' }),
  ], { partialShipment: 'each' });
  assert.equal(jobs.length, 0);
  assert.equal(held.length, 4);
});

test('自動：新しい番号だけ1回。再取込・再起動でも二重に送らず、番号が変わったら人に回す', async (t) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ordermail-')), 'mail.db');
  t.after(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }));
  const jobs = jobsFor(order(), [receipt(1, '000000000001')]);
  let { outbox, sent } = make({}, null, file);
  assert.equal((await outbox.runAuto(jobs)).results[0].state, '送信済み');
  await outbox.runAuto(jobs);
  assert.equal(sent.length, 1);
  outbox.close();
  ({ outbox, sent } = make({}, null, file));
  await outbox.runAuto(jobs);
  const changed = await outbox.runAuto(jobsFor(order(), [receipt(1, '000000000009')]));
  assert.match(changed.blocked[0].blocked, /番号が変わった/);
  assert.equal(sent.length, 0);
  outbox.close();
});

test('自動：開始時刻が空、またはそれより前の番号は送らない', async () => {
  const jobs = jobsFor(order(), [receipt(1, '000000000001')]);
  for (const autoSince of ['', '2027-02-01T00:00:00Z']) {
    const { outbox, sent } = make({ autoSince });
    assert.deepEqual((await outbox.runAuto(jobs)).waiting, ['shipped:9001:1']);
    assert.equal(sent.length, 0);
  }
});

test('同時に2回動いても1通', async () => {
  let count = 0;
  const { outbox } = make({}, async () => { await new Promise((r) => setTimeout(r, 10)); count += 1; });
  const jobs = jobsFor(order(), [receipt(1, '000000000001')]);
  await Promise.all([outbox.runAuto(jobs), outbox.runAuto(jobs)]);
  assert.equal(count, 1);
});

test('失敗はやり直せる。届いたか不明なものは勝手に送り直さない', async () => {
  let error = Object.assign(new Error('断られた'), { definite: true });
  let count = 0;
  const { outbox } = make({}, async () => { count += 1; if (error) throw error; });
  const jobs = [receivedJob(order())];
  const go = async () => (await outbox.send(jobs, outbox.preview(jobs).token, '試験'))[0]?.state;
  assert.equal(await go(), '失敗');
  error = new Error('時間切れ');
  assert.equal(await go(), '不明');
  error = null;
  assert.equal(await go(), undefined);
  assert.equal(count, 2);
  outbox.resolve('received:9001', '失敗', '試験');
  assert.equal(await go(), '送信済み');
});

test('一括送信：確認のあとで中身が変わったら止める', async () => {
  const { outbox, sent } = make();
  const { token } = outbox.preview([receivedJob(order())]);
  await assert.rejects(outbox.send([receivedJob(order({ buyer: { name: '別の人', email: 'b@example.com' } }))], token, '試験'), /中身が変わりました/);
  assert.equal(sent.length, 0);
});

test('本物らしい宛先には出さない。preview は何も送らず記録しない。live は作れない', async () => {
  const real = [receivedJob(order({ buyer: { name: 'a', email: 'someone@gmail.com' } }))];
  const a = make();
  assert.match((await a.outbox.send(real, a.outbox.preview(real).token, '試験'))[0].state, /止めた/);
  const b = make({ mode: 'preview' });
  const jobs = [receivedJob(order())];
  await b.outbox.send(jobs, b.outbox.preview(jobs).token, '試験');
  assert.equal(a.sent.length + b.sent.length, 0);
  assert.equal(b.outbox.history().length, 0);
  await assert.rejects(a.outbox.testSend(jobs[0], 'staff@gmail.com'), /試験用/);
  assert.equal((await a.outbox.testSend(jobs[0], 'staff@example.com')).to, 'staff@example.com');
  assert.equal(a.outbox.history().length, 0);
  assert.throws(() => make({ mode: 'live' }), /本番の送信はまだ/);
});

test('eml：件名と本文が元の文字に戻る', () => {
  const eml = toEml({ from: 'a@example.invalid', replyTo: 'a@example.invalid', to: 'b@example.com', subject: '【ルナ・ルーチェ】発送しました'.repeat(3), body: '本文😀\n二行目' });
  const subject = [...eml.split('MIME-Version')[0].matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map((m) => Buffer.from(m[1], 'base64').toString()).join('');
  assert.equal(subject, '【ルナ・ルーチェ】発送しました'.repeat(3));
  assert.equal(Buffer.from(eml.split('\r\n\r\n')[1], 'base64').toString(), '本文😀\r\n二行目');
});

test('一部発送の設定を途中で変えても二度送らない', async () => {
  const o = order();
  const plans = { 9001: twoParcels(o) };
  const receipts = [receipt(1, '000000000001'), receipt(2, '000000000002')];
  for (const [first, then] of [['each', 'wait_all'], ['wait_all', 'each']]) {
    const { outbox, sent } = make();
    await outbox.runAuto(jobsFor(o, receipts, plans, first));
    const before = sent.length;
    await outbox.runAuto(jobsFor(o, receipts, plans, then));
    assert.equal(sent.length, before);
  }
});

test('伝票番号が入っただけでは発送メールを作らない。出荷を確定した便だけ', () => {
  const o = order();
  const plans = { 9001: twoParcels(o) };
  const receipts = [receipt(1, '000000000001'), receipt(2, '000000000002')];
  const run = (confirmed, mode = 'each') => shippingJobs([o], plans, receipts, { partialShipment: mode }, confirmed);
  assert.deepEqual([run().jobs.length, run().unconfirmed.length], [0, 2]);
  assert.equal(run([{ orderId: '9001', no: 1, shippedAt: '' }]).jobs.length, 0);
  assert.equal(run([{ orderId: '9001', no: 1, shippedAt: '2027-01-11 10:00' }]).jobs.length, 0); // 時刻の地域が分からない
  const one = [{ orderId: '9001', no: 1, shippedAt: '2027-01-11T10:00:00+09:00' }];
  assert.deepEqual(run(one).jobs.map((j) => [j.key, j.restParcels, j.recordedAt]), [['shipped:9001:1', 1, one[0].shippedAt]]);
  assert.equal(run(one, 'wait_all').jobs.length, 0);
});

test('受注メール：指定の内容は商品ごとに全部出る。お礼メールの文や配信停止は入らない', () => {
  const { outbox } = make();
  const o = order({ lines: [
    { id: '1', name: '見本ボード', quantity: 1, options: { 名入れのお名前: 'A & B', 日付: '2027.5.8' } },
    { id: '2', name: '見本ギフト', quantity: 2, options: { 名入れのお名前: 'C\nD' } },
  ] });
  const [item] = outbox.preview([receivedJob(o)]).ready;
  assert.ok(item.mail.body.includes('ご指定の内容：\n・見本ボード\n　名入れのお名前：A & B\n　日付：2027.5.8\n・見本ギフト\n　名入れのお名前：C\n　　D'));
  assert.ok(!/配信停止|レビュー|お式の日（/.test(item.mail.body));
  assert.equal(item.scene, 'received');
});

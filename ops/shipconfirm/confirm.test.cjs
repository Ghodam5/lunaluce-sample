'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createShipConfirm } = require('./confirm.cjs');
const { createEnclosures } = require('../enclosure/enclosure.cjs');
const { createStock } = require('../stock/stock.cjs');
const { createOutbox } = require('../ordermail/outbox.cjs');
const { shippingJobs } = require('../ordermail/shipments.cjs');
const split = require('../ordersplit/split.cjs');

const order = {
  id: '9001', number: '00009001', channel: 'shop', paymentMethod: '銀行振込', buyer: { name: '見本 花子', email: 'hanako@example.com' },
  lines: [{ id: '1', sku: 'A', name: '見本の菓子', quantity: 3, options: {} }, { id: '2', sku: 'B', name: '見本の板', quantity: 1, options: {} }],
};
const plan = split.split(order, split.createPlan(order), { items: [{ lineId: '2', quantity: 1 }], reason: '試験' }, require('../ordersplit/config.json'));
const receipts = [1, 2].map((no) => ({ orderId: '9001', no, control: `W9001P${no}`, tracking: `00000000000${no}`, recordedAt: '2027-04-01T00:00:00Z' }));

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shipconfirm-'));
  const enclosures = createEnclosures({ file: ':memory:', config: require('../enclosure/config.json') });
  const stock = createStock({ file: ':memory:', config: require('../stock/config.json') });
  stock.saveMaterial({ code: 'BOX', name: '見本の箱', stock: 100 });
  stock.saveProduct({ code: 'A', name: '見本の菓子', parts: [{ material: 'BOX', qty: 1 }] });
  stock.saveProduct({ code: 'B', name: '見本の板', parts: [{ material: 'BOX', qty: 2 }] });
  stock.order({ id: '9001', channel: 'shop', lines: order.lines });
  const card = enclosures.saveItem({ name: '見本のお礼カード', channels: ['shop'], stock: 10, low: 0 });
  enclosures.assign({ ...order, parcels: plan.parcels, recipient: order.buyer });
  enclosures.setManual('9001', [card], '試験');
  const file = path.join(dir, 'confirm.db');
  const open = () => createShipConfirm({ file, enclosures });
  let store = open();
  const outbox = createOutbox({ file: ':memory:', config: { ...require('../ordermail/config.json'), mode: 'preview' }, templates: require('../ordermail/templates.json'), transport: null });
  const jobs = (rows = receipts, orders = [order]) => shippingJobs(orders, { 9001: plan }, rows, { partialShipment: 'each' }, store.list());
  const draft = () => store.saveDrafts(outbox.preview(jobs().jobs).ready).added;
  const counts = () => [enclosures.items().find((i) => i.id === card).stock, stock.materials()[0].stock];
  const checked = (box) => enclosures.cardSteps('9001').filter((s) => s.id.startsWith(`enc-b${box}-`)).map((s) => s.id);
  const press = (box, extra = {}) => store.confirm('9001', { box, checked: checked(box), by: '試験', yamatoReceived: true, ...extra });
  t.after(() => { store.close(); outbox.close(); enclosures.close(); stock.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { press, draft, jobs, outbox, enclosures, stock, counts, checked, reopen: () => { store.close(); store = open(); }, get store() { return store; } };
}

test('送り状番号と箱のチェックだけでは、出荷も下書きも在庫の動きもない', (t) => {
  const s = setup(t);
  assert.deepEqual(s.draft(), []);
  assert.throws(() => s.press(1, { yamatoReceived: false }), /半券/);
  assert.throws(() => s.press(1, { checked: [] }), /出荷できません/);
  assert.throws(() => s.press(undefined), /どの箱/);
  assert.deepEqual([s.store.list(), s.draft(), s.counts()], [[], [], [10, 100]]);
});

test('同じ箱を2回確定しても、下書きは1通、在庫と封入物が動くのは1回', (t) => {
  const s = setup(t);
  assert.equal(s.press(1).added, true);
  assert.deepEqual(s.draft(), ['shipped:9001:1']);
  assert.equal(s.press(1).added, false);
  s.reopen();
  assert.equal(s.press(1).added, false);
  assert.deepEqual(s.draft(), []);
  assert.equal(s.store.drafts().length, 1);
  assert.deepEqual(s.counts(), [9, 100]); // 材料は出荷では減らさない
  assert.equal(s.store.list().length, 1);
});

test('分けた残りの箱は、確定するまで発送にしない。確定したら下書きが1通増える', (t) => {
  const s = setup(t);
  s.press(1); s.draft();
  assert.ok(s.store.drafts()[0].body.includes('あと1便') && !s.store.drafts()[0].body.includes('見本の板'));
  s.press(2); s.press(2); s.press(1);
  assert.deepEqual(s.draft(), ['shipped:9001:2']);
  assert.deepEqual(s.draft(), []);
  assert.equal(s.store.drafts().length, 2);
  assert.deepEqual(s.counts(), [9, 100]);
});

test('材料は制作で使った時に使った分だけ。出荷では動かず、封入物とは別', (t) => {
  const s = setup(t);
  const run = (id, sku, quantity) => s.stock.use('9001', { run: id, channel: 'shop', lines: [{ sku, quantity }] });
  assert.equal(run('r1', 'A', 2), true);
  assert.equal(run('r1', 'A', 2), false); // 同じ制作の押し直し
  s.stock.applyWorkState({ 9001: { steps: { print: {} } } }); // 分けて作っている注文は残りを減らさない
  assert.deepEqual(s.counts(), [10, 98]);
  s.stock.order({ id: '9001', channel: 'shop', lines: order.lines }); // 取り込み直しても使った分は戻らない
  assert.equal(s.stock.materials()[0].reserved, 3);
  run('r2', 'A', 1); run('r3', 'B', 1);
  assert.deepEqual(s.counts(), [10, 95]);
  assert.throws(() => run('r4', 'A', 1), /多く/);
  s.press(1); s.press(2);
  assert.deepEqual(s.counts(), [9, 95]);
});

test('30個を10個ずつ送っても、制作時に30個分。発送では減らない', (t) => {
  const s = setup(t);
  s.stock.order({ id: 'P1', channel: 'shop', lines: [{ sku: 'A', quantity: 30 }] });
  s.stock.use('P1', { run: 'all', channel: 'shop', lines: [{ sku: 'A', quantity: 30 }] });
  const stockNow = s.stock.materials()[0].stock;
  const lines = [{ id: '1', sku: 'A', name: '見本の菓子', quantity: 30 }];
  const parcels = [1, 2, 3].map((no) => ({ no, lines: [{ lineId: '1', quantity: 10 }] }));
  s.enclosures.assign({ id: 'P1', channel: 'shop', lines, parcels });
  for (const box of [1, 2, 3]) s.store.confirm('P1', { box, checked: s.enclosures.cardSteps('P1').map((x) => x.id), by: '試験', yamatoReceived: true });
  assert.equal(stockNow, 70);
  assert.equal(s.stock.materials()[0].stock, 70);
});

test('古い「出荷」ボタンの道：下書きは作られないが、封入物は半券の確認なしで減る（未完了の課題）', (t) => {
  const s = setup(t);
  const steps = Object.fromEntries([...s.checked(1), 'ship-1'].map((id) => [id, {}]));
  s.enclosures.applyWorkState({ 9001: { steps } });
  assert.deepEqual([s.store.list(), s.draft()], [[], []]);
  assert.deepEqual(s.counts(), [9, 100]); // ← ふさぐまでの今の動き
  s.press(1);
  assert.deepEqual([s.draft(), s.counts()], [['shipped:9001:1'], [9, 100]]);
});

test('宛先と伝票番号：便ごとに合う。重なる番号は止め、下書きの後の変更は知らせる', (t) => {
  const s = setup(t);
  s.press(1); s.press(2); s.draft();
  assert.deepEqual(s.store.drafts().map((d) => [d.key, d.recipient, d.tracking]), [
    ['shipped:9001:1', 'hanako@example.com', '000000000001'], ['shipped:9001:2', 'hanako@example.com', '000000000002']]);
  const same = s.jobs([receipts[0], { ...receipts[1], tracking: '000000000001' }]);
  assert.deepEqual([same.jobs.length, same.held.length], [0, 2]);
  const again = (rows, orders) => s.store.saveDrafts(s.outbox.preview(s.jobs(rows, orders).jobs).ready);
  assert.deepEqual(again([{ ...receipts[0], tracking: '000000000009' }, receipts[1]]), { added: [], changed: ['shipped:9001:1'] });
  assert.deepEqual(again(receipts, [{ ...order, buyer: { name: '見本 花子', email: 'other@example.com' } }]).changed, ['shipped:9001:1', 'shipped:9001:2']);
  assert.equal(s.store.drafts()[0].tracking, '000000000001');
});

test('自動送信（試験用の宛先）：押し直しても1通。有効にしていなければ出ない', async (t) => {
  const s = setup(t);
  const sent = [];
  const make = (autoSend) => createOutbox({ file: ':memory:', templates: require('../ordermail/templates.json'), transport: async (m) => sent.push(m),
    config: { ...require('../ordermail/config.json'), mode: 'test', autoSend, autoSince: '2026-01-01T00:00:00Z' } });
  const off = make(false);
  const on = make(true);
  t.after(() => { off.close(); on.close(); });
  s.press(1);
  await assert.rejects(off.runAuto(s.jobs().jobs), /有効にしていません/);
  await on.runAuto(s.jobs().jobs);
  s.press(1);
  await on.runAuto(s.jobs().jobs);
  assert.equal(sent.length, 1);
});

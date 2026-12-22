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
  const open = () => createShipConfirm({ file, enclosures, stock });
  let store = open();
  const outbox = createOutbox({ file: ':memory:', config: { ...require('../ordermail/config.json'), mode: 'preview' }, templates: require('../ordermail/templates.json'), transport: null });
  const draft = () => store.saveDrafts(outbox.preview(shippingJobs([order], { 9001: plan }, receipts, { partialShipment: 'each' }, store.list()).jobs).ready);
  const counts = () => [enclosures.items().find((i) => i.id === card).stock, stock.materials()[0].stock];
  const checked = (box) => enclosures.cardSteps('9001').filter((s) => s.id.startsWith(`enc-b${box}-`)).map((s) => s.id);
  const press = (box, extra = {}) => store.confirm('9001', { box, checked: checked(box), by: '試験', yamatoReceived: true, ...extra });
  t.after(() => { store.close(); outbox.close(); enclosures.close(); stock.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { press, draft, counts, checked, reopen: () => { store.close(); store = open(); }, get store() { return store; } };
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
  assert.deepEqual(s.counts(), [9, 100]); // 材料は残りの箱を渡すまで取り置きのまま
  assert.equal(s.store.list().length, 1);
});

test('分けた残りの箱は、確定するまで発送にしない。確定したら下書きが1通増え、材料は1回だけ減る', (t) => {
  const s = setup(t);
  s.press(1); s.draft();
  assert.ok(s.store.drafts()[0].body.includes('あと1便') && !s.store.drafts()[0].body.includes('見本の板'));
  s.press(2); s.press(2); s.press(1);
  assert.deepEqual(s.draft(), ['shipped:9001:2']);
  assert.deepEqual(s.draft(), []);
  assert.equal(s.store.drafts().length, 2);
  assert.deepEqual(s.counts(), [9, 95]);
});

'use strict';
// Codexの実物の台帳（読み込むだけ）で保存して、発送メールが出ることを確かめる。場所がなければ省略。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const split = require('../ordersplit/split.cjs');
const method = require('../shipmethod/method.cjs');
const { createOutbox } = require('./outbox.cjs');
const { sendSaved } = require('./ledger.cjs');

const codex = path.resolve(process.env.B2_DIR || path.join(__dirname, '../../../oms-b2-1222'), 'ops/welcart-intake/b2-ledger.cjs');
const skip = !fs.existsSync(codex) && 'Codexの台帳がこの端末にない';

test('便ごとの保存のたびに1通。同じ保存・競合では増えない', { skip }, async (t) => {
  const { openLedger } = require(codex);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ordermail-b2-'));
  const file = path.join(dir, 'labels.db');
  const order = (id, lines) => ({ id, number: `0000${id}`, placedAt: '2026-12-22T00:00:00.000Z', lines });
  const line = (id, extra = {}) => ({ id, sku: 'SYNTH', name: `合成品${id}`, quantity: 1, options: {}, ...extra });
  const orders = [order('1234', [line('1'), line('2', { options: { 名入れのお名前: 'Hanako & Taro' } })]), order('1235', [line('1')])];
  const divided = split.split({ ...orders[0], paymentMethod: '銀行振込' }, split.createPlan(orders[0]),
    { items: [{ lineId: '2', quantity: 1 }], reason: '試験' }, require('../ordersplit/config.json'));
  // 分けていない注文も、1便の確定版を渡せば台帳に保存できる。
  const plans = { 1234: split.markExported(divided, [1, 2]), 1235: split.markExported(split.createPlan(orders[1]), [1]) };
  const ledger = openLedger({
    file, origin: 'https://test.invalid', source: 'fixture', blocks: { split, method, config: require('../shipmethod/config.json') },
    resolvePlan: (id) => ({ site: 'fixture', orderId: id, paymentMethod: '銀行振込', plan: plans[id] }),
  });
  const sent = [];
  const config = { ...require('./config.json'), mode: 'test', autoSend: true, autoSince: '2026-01-01T00:00:00Z' };
  const outbox = createOutbox({ file: ':memory:', config, templates: require('./templates.json'), transport: async (m) => sent.push(m) });
  t.after(() => { outbox.close(); ledger.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  const mailOrders = orders.map((o) => ({ ...o, channel: 'shop', buyer: { name: '見本 花子', email: 'hanako@example.com' } }));
  const confirmed = [];
  const ship = (orderId, no) => confirmed.push({ orderId, no, shippedAt: new Date().toISOString() });
  const run = () => sendSaved({ file, site: 'fixture', orders: mailOrders, plans, outbox, config, confirmed });
  const save = (id, no, tracking) => {
    const found = ledger.decorate(orders).find((o) => o.id === id).b2Shipment;
    const receipt = found.receipts.find((r) => r.no === no);
    return ledger.record(orders, [{ ...receipt, orderId: id, revision: found.plan.revision, tracking }]);
  };

  await run();
  assert.equal(sent.length, 0);
  assert.equal(save('1234', 2, '000000000002'), 1);
  await run();
  assert.equal(sent.length, 0); // 伝票番号だけでは出ない
  ship('1234', 2);
  await run();
  assert.equal(sent.length, 1);
  assert.ok(sent[0].body.includes('合成品2') && !sent[0].body.includes('合成品1') && sent[0].body.includes('あと1便'));
  assert.equal(save('1234', 2, '000000000002'), 0); // 同じCSVの再取込
  assert.equal(save('1234', 2, '000000000009'), null); // 競合は台帳が保留
  await run();
  assert.equal(sent.length, 1);
  save('1234', 1, '000000000001');
  save('1235', 1, '000000000003');
  ship('1234', 1);
  ship('1235', 1);
  await run();
  await run();
  assert.equal(sent.length, 3);
  const lost = await sendSaved({ file, site: 'fixture', orders: mailOrders, plans: {}, outbox, config });
  assert.equal(lost.held.length, 3);
});

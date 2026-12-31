'use strict';
const test = require('node:test');
const assert = require('node:assert');
const s = require('./split.cjs');
const base = require('./config.json');
// 試験は固定の設定を使う（config.json を変えても壊れないように）
const config = { ...base, shippingFee: { mode: 'none', amount: 0, chargeReasons: ['お客さんの希望'] }, allowCashOnDelivery: false, maxParcels: 3 };
const order = {
  number: '1001', paymentMethod: 'クレジットカード', delivery: { date: '2027-01-10', time: '午前中' },
  lines: [
    { id: '1', quantity: 40, options: {} },
    { id: '2', quantity: 1, options: { '名入れのお名前': '架空 太郎' } },
  ],
};
const start = () => s.createPlan(order);
const cut = (plan, items, extra = {}, cfg = config, o = order) => s.split(o, plan, { items, reason: 'お客さんの希望', at: 'T', ...extra }, cfg);
const throws = (fn, pattern) => assert.throws(fn, (e) => e instanceof s.SplitError && pattern.test(e.message));

test('unsplit order is one parcel that keeps the order number', () => {
  const plan = start();
  assert.deepEqual([plan.parcels.length, plan.parcels[0].ref, plan.parcels[0].requestedDate], [1, '1001', '2027-01-10']);
  assert.deepEqual(s.check(order, plan), []);
});

test('splitting part of a line keeps the totals and leaves the input untouched', () => {
  const before = start();
  const plan = cut(before, [{ lineId: '1', quantity: 10 }]);
  assert.deepEqual(plan.parcels.map((p) => [p.ref, p.lines.map((l) => l.quantity)]), [['1001', [30, 1]], ['1001-2', [10]]]);
  assert.deepEqual(s.check(order, plan), []);
  assert.equal(before.parcels.length, 1);
  assert.equal(plan.revision, 2);
});

test('bad splits are refused', () => {
  throws(() => cut(start(), [{ lineId: '1', quantity: 41 }]), /数量/);
  throws(() => cut(start(), [{ lineId: '1', quantity: 0 }]), /数量/);
  throws(() => cut(start(), [{ lineId: '9', quantity: 1 }]), /ない明細/);
  throws(() => cut(start(), [{ lineId: '1', quantity: 1 }, { lineId: '1', quantity: 1 }]), /2回/);
  throws(() => cut(start(), [{ lineId: '1', quantity: 40 }, { lineId: '2', quantity: 1 }]), /空になる/);
  throws(() => cut(start(), [{ lineId: '1', quantity: 1 }], { reason: '' }), /理由/);
  throws(() => cut(start(), [{ lineId: '1', quantity: 1 }], {}, config, { ...order, paymentMethod: '代金引換' }), /代金引換/);
  let plan = cut(start(), [{ lineId: '1', quantity: 1 }]);
  plan = cut(plan, [{ lineId: '1', quantity: 1 }]);
  throws(() => cut(plan, [{ lineId: '1', quantity: 1 }]), /3便まで/);
});

test('merge puts items back and never reuses a parcel number', () => {
  let plan = s.merge(cut(start(), [{ lineId: '1', quantity: 10 }]), { from: 2, at: 'T' });
  assert.deepEqual(plan.parcels[0].lines.map((l) => l.quantity), [40, 1]);
  plan = cut(plan, [{ lineId: '2', quantity: 1 }]);
  assert.equal(plan.parcels[1].ref, '1001-3');
  throws(() => s.merge(plan, { from: 1, into: 3 }), /1便目は残す/);
});

test('name items can be sent later', () => {
  const idea = s.suggestNameLater(order, start(), config);
  assert.deepEqual(idea.items, [{ lineId: '2', quantity: 1 }]);
  assert.equal(cut(start(), idea.items, { reason: idea.reason }).parcels.length, 2);
  const noName = { ...order, lines: [order.lines[0], { id: '2', quantity: 1, options: { '名入れのお名前': 'なし' } }] };
  assert.equal(s.suggestNameLater(noName, s.createPlan(noName), config), null);
});

test('extra shipping fee follows the setting', () => {
  const plan = cut(start(), [{ lineId: '1', quantity: 10 }]);
  const store = cut(start(), [{ lineId: '2', quantity: 1 }], { reason: '名入れの品を後から送る' });
  const paid = { ...config, shippingFee: { mode: 'per_extra_parcel', amount: 800, chargeReasons: ['お客さんの希望'] } };
  assert.deepEqual([s.extraShippingFee(plan, config), s.extraShippingFee(plan, paid), s.extraShippingFee(store, paid)], [0, 800, 0]);
  throws(() => s.extraShippingFee(plan, { ...config, shippingFee: { mode: 'typo' } }), /送料の設定/);
});

test('a changed order is noticed', () => {
  const changed = { ...order, lines: [{ ...order.lines[0], quantity: 50 }, { id: '3', quantity: 1, options: {} }] };
  assert.equal(s.check(changed, start()).length, 3);
});

test('tracking numbers go to each parcel; exported parcels cannot be changed', () => {
  let plan = cut(start(), [{ lineId: '2', quantity: 1 }]);
  plan = s.markExported(plan, [1], { at: 'T' });
  throws(() => cut(plan, [{ lineId: '1', quantity: 1 }]), /送り状を出した/);
  throws(() => s.merge(plan, { from: 2 }), /送り状を出した/);
  const first = s.importTracking([plan], [{ ref: '1001', tracking: '1111-2222-3333' }, { ref: '9999', tracking: '000000000000' }]);
  assert.deepEqual([first.unmatched, first.missing, s.progress(first.plans[0]).state], [['9999'], ['1001-2'], '一部発送']);
  const again = s.importTracking(first.plans, [{ ref: '1001', tracking: '111122223333' }, { ref: '1001-2', tracking: '４４４４５５５５６６６６' }]);
  assert.deepEqual([again.plans[0].parcels.map((p) => p.tracking), s.progress(again.plans[0]).state], [[['111122223333'], ['444455556666']], '全部発送']);
  assert.equal(plan.parcels[0].tracking.length, 0);
});

test('発送を取り消した便だけ、送り状を出し直せる。前の番号は記録に残り、遅れて届いても使わない', () => {
  let plan = cut(start(), [{ lineId: '2', quantity: 1 }]);
  throws(() => s.reissue(plan, 1, { reason: '取り消し' }), /まだ出していない/);
  throws(() => s.reissue(s.markExported(plan, [1]), 1, { reason: '取り消し' }), /前の伝票番号が分からない/);
  assert.deepEqual(s.reissue(s.markExported(plan, [1]), 1, { reason: '取り消し', tracking: ['1111-2222-3333'] }).parcels[0].voided, ['111122223333']);
  plan = s.importTracking([s.markExported(plan, [1, 2])], [{ ref: '1001', tracking: '111122223333' }, { ref: '1001-2', tracking: '444455556666' }]).plans[0];
  throws(() => s.reissue(plan, 1), /理由/);
  const next = s.reissue(plan, 1, { reason: '取り消し', by: 'yoshi' });
  assert.deepEqual(next.parcels.map((p) => [p.exportedAt === '', p.tracking]), [[true, []], [false, ['444455556666']]]);
  assert.ok(next.revision === plan.revision + 1 && /旧伝票にした（.*111122223333/.test(next.history.at(-1).what) && plan.parcels[0].tracking.length === 1);
  const late = s.importTracking([next], [{ ref: '1001', tracking: '1111-2222-3333' }]);
  assert.deepEqual([late.voided, late.plans[0].parcels[0].tracking, late.missing], [['111122223333'], [], ['1001']]);
  throws(() => s.importTracking([next], [{ ref: '1001-2', tracking: '111122223333' }]), /同じ伝票番号/);
  const joined = s.merge(s.reissue(next, 2, { reason: '取り消し' }), { from: 2 }); // まとめても、前の番号は残る
  assert.deepEqual(joined.parcels[0].voided, ['111122223333', '444455556666']);
  const fresh = s.importTracking([s.markExported(next, [1])], [{ ref: '1001', tracking: '777788889999' }]);
  assert.deepEqual([fresh.plans[0].parcels[0].tracking, s.progress(fresh.plans[0]).state], [['777788889999'], '全部発送']);
});

test('a wrong or reused tracking number writes nothing', () => {
  const plan = cut(start(), [{ lineId: '2', quantity: 1 }]);
  throws(() => s.importTracking([plan], [{ ref: '1001', tracking: '123' }]), /伝票番号を確認/);
  throws(() => s.importTracking([plan], [{ ref: '1001', tracking: '111122223333' }, { ref: '1001-2', tracking: '111122223333' }]), /同じ伝票番号/);
  assert.equal(plan.parcels[0].tracking.length, 0);
});

test('代引きは書き方が違っても分けられない。分からない支払方法は人が確認する', () => {
  const at = (paymentMethod) => () => cut(start(), [{ lineId: '1', quantity: 1 }], {}, config, { ...order, paymentMethod });
  for (const name of ['代金引換', '代引き', '代引', '代引換', '代金引換（ヤマト）', 'ヤマト代金引き換え', ' 代 引 き ', 'COD', 'cod', 'cash_on_delivery', 'クレジットカード（代引き）']) throws(at(name), /代金引換の注文は分けられない/);
  for (const name of [undefined, '', 'その他', '店頭払い', 'CODE決済']) throws(at(name), /分からない/);
  for (const name of ['クレジットカード', '銀行振込（テスト）', 'ＰａｙＰａｙ', 'Amazon Pay', 'NP後払い', 'コンビニ決済', 'card', 'credit_card', 'bank_transfer', 'deferred']) assert.equal(at(name)().parcels.length, 2, name);
  assert.equal(cut(start(), [{ lineId: '1', quantity: 1 }], {}, { ...config, allowCashOnDelivery: true }, { ...order, paymentMethod: '代引き' }).parcels.length, 2);
});

const test = require('node:test'), assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
const ctx = vm.createContext({emit() {}, state: {}, escapeHtml: v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;'), URLSearchParams});
vm.runInContext(fs.readFileSync(require.resolve('../oms/js/89-welcart-orders.js'), 'utf8'), ctx);
const ok = {paymentMethod: 'クレジットカード決済', payment: 'none', cancelled: false, changed: false, note: '', overseas: null};
const order = (state) => ({id: '1002', number: '00001002', state, delivery: null,
  lines: [{id: '1', sku: 's', name: '品', quantity: 1, options: {}, personalization: ''}]});
const destination = {postalCode: '100-0001', address: 'a', building: '', name: 'n', phone: '0'};
const csv = state => ctx.welcartShippingCsv([order(state)], [{id: '1002', destination, state}]);

test('出荷してよい注文は送り状CSVを作れる', () => {
  for (const state of [ok, {...ok, payment: 'received'}]) assert.match(csv(state), /00001002/);
});
test('出荷してはいけない注文は送り状CSVを作らない', () => {
  for (const [state, why] of [[null, /未取込/], [{...ok, payment: 'unpaid'}, /入金/], [{...ok, payment: 'pending'}, /入金/],
    [{...ok, cancelled: true}, /キャンセル/], [{...ok, changed: true}, /訂正/], [{...ok, overseas: 'US'}, /海外/]]) {
    assert.throws(() => csv(state), why);
  }
});
test('画面の後で取消になった注文も、CSVを作る時点の情報で止める', () => {
  assert.throws(() => ctx.welcartShippingCsv([order(ok)], [{id: '1002', destination, state: {...ok, cancelled: true}}]), /キャンセル/);
});
test('受注一覧と制作指示書に、止める理由と備考を出す', () => {
  const held = order({...ok, cancelled: true, note: '<午後に電話>'});
  for (const html of [ctx.renderWelcartOrder(held), ctx.welcartWorkOrder(held)]) {
    assert.match(html, /キャンセル/);
    assert.match(html, /備考/);
    assert.match(html, /&lt;午後に電話>/);
  }
  assert.doesNotMatch(ctx.renderWelcartOrder(order(ok)), /出荷できません|備考/);
});

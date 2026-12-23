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
test('作業員の担当注文は、取消・訂正・確認できないときに作らないと出し、未入金は注意だけ', () => {
  const assigned = {id: '00001002', number: '00001002', printOnly: true, lines: [{quantity: 1, parts: [{kind: 'name', text: 'A'}]}]};
  const hold = {number: '00001002', known: true, cancelled: false, changed: false, unpaid: false};
  const [fine, cancelled, changed, unknown, missing, unpaid] = [
    [hold], [{...hold, cancelled: true}], [{...hold, changed: true}], [{...hold, known: false}], [], [{...hold, unpaid: true}]
  ].map(holds => ctx.withWelcartHolds([assigned], holds)[0]);
  assert.deepEqual([...ctx.welcartMakingStops(fine)], []);
  assert.match(ctx.welcartMakingStops(cancelled).join(), /キャンセル/);
  assert.match(ctx.welcartMakingStops(changed).join(), /訂正/);
  assert.match(ctx.welcartMakingStops(unknown).join(), /確認ができません/);
  assert.match(ctx.welcartMakingStops(missing).join(), /確認ができません/);
  assert.deepEqual([...ctx.welcartMakingStops(unpaid)], []);
  assert.match(ctx.renderWelcartOrder(cancelled), /作らないでください：キャンセル/);
  assert.match(ctx.renderWelcartOrder(unpaid), /入金が未確認/);
  assert.doesNotMatch(ctx.renderWelcartOrder(fine), /作らないでください|入金/);
});
test('管理者の注文も、取消と訂正は面付け印刷で止める。未取込やダミー注文は止めない', () => {
  assert.match(ctx.welcartMakingStops(order({...ok, cancelled: true})).join(), /キャンセル/);
  assert.match(ctx.welcartMakingStops(order({...ok, changed: true})).join(), /訂正/);
  for (const o of [order(ok), order(null), {id: 'D-1', coupleNames: 'x'}]) assert.deepEqual([...ctx.welcartMakingStops(o)], []);
});
test('取消の注文は面付け印刷の画面を開かない', () => {
  const toasts = [];
  const sheet = vm.createContext({emit() {}, state: {}, showToast: text => toasts.push(text), document: {createElement() { throw Error('印刷画面が開いた'); }}});
  for (const file of ['../oms/js/89-welcart-orders.js', '../oms/js/56-label-sheet.js']) {
    vm.runInContext(fs.readFileSync(require.resolve(file), 'utf8'), sheet);
  }
  sheet.openLabelSheet([order({...ok, cancelled: true})]);
  assert.match(toasts.join(), /00001002 は作らないでください：キャンセル/);
});

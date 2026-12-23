const test = require('node:test'), assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
const ctx = vm.createContext({emit() {}, state: {}, escapeHtml: v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')});
for (const file of ['../oms/js/89-welcart-orders.js', '../oms/js/89-welcart-corrections.js']) {
  vm.runInContext(fs.readFileSync(require.resolve(file), 'utf8'), ctx);
}
const destination = {postalCode: '100-0001', name: '宛先', address: '東京都', building: '', phone: '000'};
const line = (name, quantity = 1) => ({id: '7', name: '品', sku: 's', quantity, options: {'名入れのお名前': name}});
const welcart = {displayNumber: '00001002', amount: '540.00', lines: [line('さくら')], delivery: null, destination};
const detail = extra => ({id: '1002', changed: false, welcart, edits: {}, current: {...welcart, memo: ''}, latest: null,
  digest: '', linesRevised: false, baseId: '0', history: [], ...extra});
const revised = {...welcart, lines: [line('<さくら子>', 2)], destination: {...destination, address: '大阪府'}};

test('届いた訂正は、変更前と変更後を並べて出す', () => {
  const rows = ctx.welcartDiffRows(welcart, revised);
  assert.deepEqual([...rows].map(row => row.label), ['明細 1　品', 'お届け先']);
  assert.match(rows[0].before, /さくら.*1点|1点.*さくら/s);
  assert.match(rows[0].after, /さくら子/);
  assert.match(rows[1].after, /大阪府/);
  assert.deepEqual([...ctx.welcartDiffRows(welcart, welcart)], []);
});
test('訂正がある注文は「確認して反映」を出し、文字はそのまま表示する', () => {
  const html = ctx.welcartCorrectionHtml(detail({changed: true, latest: revised, digest: 'a'.repeat(64)}));
  assert.match(html, /data-fix-confirm/);
  assert.match(html, /確認して反映/);
  assert.match(html, /&lt;さくら子>/);
  assert.doesNotMatch(html, /name="use"/);
  assert.doesNotMatch(ctx.welcartCorrectionHtml(detail()), /data-fix-confirm/);
});
test('OMSで直した項目にも訂正が届いたら、どちらを使うか選べる', () => {
  const edited = {...destination, address: '京都府'};
  const html = ctx.welcartCorrectionHtml(detail({changed: true, latest: revised, digest: 'a'.repeat(64),
    edits: {destination: edited}, current: {...welcart, destination: edited, memo: ''}}));
  assert.match(html, /name="use" value="destination"/);
  assert.match(html, /京都府/);
});
test('修正欄には今の内容を入れ、履歴には誰がどの経路で直したかを出す', () => {
  const html = ctx.welcartCorrectionHtml(detail({current: {...welcart, memo: '別の箱'}, linesRevised: true,
    history: [{field: 'memo', before: '', after: '別の箱', route: 'phone', note: '本人から', by: 'staff1', at: '2026-12-24T01:00:00'}]}));
  assert.match(html, /value="100-0001"/);
  assert.match(html, />別の箱<\/textarea>/);
  assert.match(html, /電話/);
  assert.match(html, /staff1/);
  assert.match(html, /本人から/);
  assert.match(html, /data-fix-release/);
});
test('訂正を反映した後の作業員の指示書は、登録し直すまで作らないと出す', () => {
  const assigned = {id: '00001002', number: '00001002', printOnly: true, lines: [{quantity: 1, parts: []}]};
  const hold = {number: '00001002', known: true, cancelled: false, changed: false, unpaid: false, revised: true};
  assert.match(ctx.welcartMakingStops(ctx.withWelcartHolds([assigned], [hold])[0]).join(), /登録し直/);
  assert.doesNotMatch(ctx.welcartHolds({payment: 'none', changed: true}).join(), /Welcartで確認/);
});

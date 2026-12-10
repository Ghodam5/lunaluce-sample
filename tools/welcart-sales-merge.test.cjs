'use strict';
// v102 welcart-sales-merge.js：Welcart の価格・在庫を重ねても、選択肢(o)・SKUごとの写真が残ること
const test = require('node:test'), a = require('node:assert'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'welcart-sales-merge.js'), 'utf8');
function run(products, items) {
  const window = { SAMPLE_CATALOG: { products }, WELCART_SALES: { ok: true, generated: 't', items }, addEventListener() {} };
  const document = { addEventListener() {} };
  vm.runInNewContext(src, { window, document, location: { pathname: '/top-design.html', search: '' }, URLSearchParams });
  return window;
}
test('同じSKUは価格・在庫だけ上書きし、選択肢と写真は残す', () => {
  const p = { id: '1', code: 'a', price: 100, skus: [
    { code: 'A1', t: '青', price: 100, o: ['青'], photos: [{ src: 'b.jpg' }] },
    { code: 'A2', t: '赤', price: 100, o: ['赤'], photos: [{ src: 'r.jpg' }] }] };
  const w = run([p], [{ post_id: 9, code: 'a', url: 'u9', skus: [{ code: 'a1', price: 120, soldout: false }, { code: 'A2', price: 130, soldout: true }] }]);
  a.deepStrictEqual(p.skus.map(s => [s.price, s.soldout, s.o[0], s.photos[0].src, s.welcart.url]), [[120, false, '青', 'b.jpg', 'u9'], [130, true, '赤', 'r.jpg', 'u9']]);
  a.strictEqual(p.price, 120);
  a.strictEqual(w.WELCART_LINK.ok, true);
  a.strictEqual(p.welcart.soldout, false);
});
test('まとめた商品は、SKUごとに Welcart の商品ページを覚える', () => {
  const p = { id: '1', code: 'a', price: 100, skus: [{ code: 'A1', price: 100, o: ['x'] }, { code: 'B1', price: 100, o: ['y'] }, { code: 'C1', price: 90, o: ['z'] }] };
  run([p], [{ post_id: 1, url: 'u1', skus: [{ code: 'A1', price: 110 }] }, { post_id: 2, url: 'u2', skus: [{ code: 'B1', price: 120 }] }]);
  a.deepStrictEqual(p.skus.map(s => s.welcart && s.welcart.url), ['u1', 'u2', undefined]);
  a.strictEqual(p.skus.length, 3);
});
test('新HPに無い商品は足す・データが無ければ何もしない', () => {
  const ps = [{ id: '1', code: 'a', price: 1, skus: [{ code: 'a', price: 1 }] }];
  run(ps, [{ post_id: 20, code: 'T', name: 'テスト', url: 'u', skus: [{ code: 'T', price: 100 }] }]);
  a.strictEqual(ps[1].id, 'wc20');
  const window = { SAMPLE_CATALOG: { products: ps } };
  vm.runInNewContext(src, { window, document: { addEventListener() {} }, location: {}, URLSearchParams });
  a.strictEqual(window.WELCART_LINK.ok, false);
});

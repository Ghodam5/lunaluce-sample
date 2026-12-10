/* v98 商品名の表示の整え方と、1個あたりの値段（統合指示 2026-12-10「5 公開を止める項目」9）。
   商品データ（site-src/products・Welcart）は変えない。お客様に見せるときだけ整える。
   ・商品名の頭の「1457★」「★」、末尾の社内の4桁番号（例「… 1803」）を外す
   ・「プリモモ 1個 花 フラワー」のように同じ意味の言葉が続くときは「プリモモ 1個」にする
   ・商品名に「40個セット」「50本セット」などの入数があれば、1個あたりの値段を出す（入数が分からない商品には出さない）
   ビルド（tools/build-site.cjs が最初から書く商品カード）と、ページで後から描く商品カードの両方で、この同じ決まりを使う。 */
(function (root) {
  'use strict';
  function name(t) {
    var s = String(t == null ? '' : t);
    s = s.replace(/^\s*\d{3,5}\s*★\s*/, '').replace(/★/g, '');
    // 社内の番号は「空白＋4けた（-枝番）」で終わるときだけ外す（数字の一部だけ削らない。20xx 年の表記は残す）
    s = s.replace(/\s+(?!20\d\d(?:\s*$))[0-9０-９]{4}(?:[-－][0-9０-９]{1,2})?\s*$/, '');
    s = s.replace(/\s+花\s+フラワー\s*$/, '');
    return s.replace(/\s{2,}/g, ' ').trim();
  }
  // 入数（2以上のときだけ）。「40個セット」「50本セット」「48個入」など
  function unit(t) { var m = String(t == null ? '' : t).match(/[0-9０-９]{1,4}\s*(個|本|枚|袋|粒|箱)\s*(?:セット|入り?)/); return m ? m[1] : '個'; }
  function count(t) {
    var m = String(t == null ? '' : t).match(/([0-9０-９]{1,4})\s*(?:個|本|枚|袋|粒|箱)\s*(?:セット|入り?)/);
    if (!m) return 0;
    var n = Number(m[1].replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xfee0); }));
    return n >= 2 ? n : 0;
  }
  function perUnit(t, price) {
    var n = count(t), p = Number(price);
    if (!n || !isFinite(p) || p <= 0) return 0;
    return Math.floor(p / n); // 例：15,752円の40個セット → 393円（切り捨て）
  }
  function perUnitHtml(t, price) {
    var u = perUnit(t, price);
    return u ? '<span class="per-unit">1' + unit(t) + 'あたり' + u.toLocaleString('ja-JP') + '円</span>' : '';
  }
  var api = { name: name, count: count, unit: unit, perUnit: perUnit, perUnitHtml: perUnitHtml };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (!root || !root.document) return;
  root.LunaProductDisplay = api;
  // ページで後から描く商品カード（.prod）にも同じ決まりを当てる
  var price = function (el) { var m = (el.textContent || '').replace(/,/g, '').match(/(\d+)\s*円/); return m ? Number(m[1]) : 0; };
  function fix(card) {
    if (card.__lpd) return; card.__lpd = 1;
    var h = card.querySelector('h3'); if (!h) return;
    var raw = h.getAttribute('data-title') || h.textContent;
    var nm = name(raw); if (nm !== h.textContent) h.textContent = nm;
    var pr = card.querySelector('.price');
    if (pr && !pr.querySelector('.per-unit')) { var html = perUnitHtml(raw, price(pr)); if (html) pr.insertAdjacentHTML('beforeend', html); }
  }
  function scan(rootEl) { (rootEl || root.document).querySelectorAll('.prod').forEach(fix); }
  var start = function () {
    scan();
    if ('MutationObserver' in root) new MutationObserver(function (ms) { ms.forEach(function (m) { m.addedNodes.forEach(function (n) { if (n.nodeType !== 1) return; if (n.matches && n.matches('.prod')) fix(n); else if (n.querySelectorAll) scan(n); }); }); }).observe(root.document.body, { childList: true, subtree: true });
  };
  if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', start); else start();
})(typeof window !== 'undefined' ? window : null);

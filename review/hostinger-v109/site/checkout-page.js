(() => {
  'use strict';
  const root = document.getElementById('checkout-cart');
  if (!root) return;
  const esc = OrderForm.escape;
  const money = n => n.toLocaleString('ja-JP') + '円';
  let lines = [];
  let quote;
  let blocked = [];

  function details(row, result) {
    const options = row.opts.map(option => ({
      label: option.name,
      text: option.value + (option.note ? '（' + option.note + '）' : '')
    }));
    const entries = options.concat(result.summary);
    return entries.length ? '<dl>' + entries.map(entry =>
      '<dt>' + esc(entry.label) + '</dt><dd style="white-space:pre-wrap">' + esc(entry.text) + '</dd>'
    ).join('') + '</dl>' : '';
  }

  function renderLines() {
    return lines.map(({ row, product, result }) => {
      const title = '<p>' + esc(product.title) + '</p>';
      if (row.issue) return '<div class="service-order-line">' + title + '<p>' + esc(row.issue) + '</p></div>';
      const image = window.ProductOptions ? ProductOptions.image(product, row) : product.image;
      const sku = row.skuCode ? '<p>SKU：' + esc(row.skuCode) + '</p>' : '';
      const subtotal = '<p>' + money(DemoCart.price(row)) + ' × ' + row.qty + (product.pack === 50 ? 'セット' : '個') + '</p>';
      const fees = result.parts.length ? '<p>追加料金：' + esc(result.parts.join('／')) + '</p>' : '';
      return '<div class="service-order-line"><img src="' + esc(image) + '" alt="" width="64" height="64"><div>' +
        title + sku + subtotal + details(row, result) + fees + '</div></div>';
    }).join('');
  }

  function refresh() {
    const rows = DemoCart.read();
    const state = DemoCart.readOrder();
    quote = state.previewQuote;
    const valid = quote?.valid === true && quote.fingerprint === ShopServices.signature(rows, state.options) && Number.isFinite(quote.total);
    blocked = [];
    lines = rows.map(row => {
      const product = ShopCatalog.get(row.id);
      if (row.issue) {
        blocked.push(product.title + '：' + row.issue);
        return { row, product };
      }
      const formProduct = window.ProductOptions ? ProductOptions.forRow(product, row) : product;
      const result = OrderForm.evaluate(formProduct, row);
      if (ShopServices.stock(product, row.skuCode).blocked) blocked.push(product.title + '：現在の販売状態をご確認ください。');
      if (result.need.length || result.bad.length ||
          ((row.enabled || OrderForm.requiresInput(formProduct)) && row.qty < product.minq)) {
        blocked.push(product.title + '：名入れ・ご指定の内容をカートで確認してください。');
      }
      return { row, product, result };
    });
    if (!valid) blocked.push('送料以外の明細・名入れ・包装料金を、カートで再確認してください。');
    if (!rows.length) blocked.push('カートに商品がありません。');
    const total = valid ? '商品・名入れ・包装等の試算：<strong>' + money(quote.total) + '</strong>（税込）'
      : '<strong>カートで金額を確認してください</strong>';
    root.innerHTML = renderLines() + '<div class="service-notice">' + total +
      '<p>送料・決済手数料：確認中。最終支払総額は未確定です。</p>' +
      '<a href="sample-cart.html">カートで数量・名入れ・包装を確認／修正する ›</a></div>' +
      (blocked.length ? '<ul class="service-notice">' + blocked.map(text => '<li>' + esc(text) + '</li>').join('') + '</ul>' : '');
    document.querySelectorAll('[data-checkout-next]').forEach(button => { button.disabled = blocked.length > 0; });
  }

  function step(n) {
    root.hidden = n === 3;
    document.querySelectorAll('[data-checkout-step]').forEach(panel => { panel.hidden = Number(panel.dataset.checkoutStep) !== n; });
    document.querySelectorAll('.checkout-progress li').forEach((item, i) => item.classList.toggle('on', i === n - 1));
    document.querySelector('[data-checkout-step="' + n + '"]').scrollIntoView({block:'start'});
  }

  function renderReview(addressForm) {
    const address = new FormData(addressForm);
    const payment = new FormData(document.getElementById('checkout-payment')).get('payment');
    const value = key => esc(address.get(key) || '');
    document.getElementById('checkout-review').innerHTML = '<div class="guide-section"><h3>商品と名入れ・ご指定</h3>' + renderLines() +
      '<h3>お届け先</h3><p>' + value('customer_name') + ' 様<br>' + value('postal_code') + '<br>' + value('prefecture') + value('address') + ' ' + value('building') +
      '</p><h3>お支払い</h3><p>' + esc(payment) + '</p><h3>ご使用日・希望日</h3><p>ご使用日：' + (value('use_date') || '指定なし') +
      '<br>希望日：' + (value('delivery_date') || '指定なし') + '（確約ではありません）' +
      (address.get('rush') ? '<br>お急ぎ制作：希望する（お受けできるか・料金は当店からメールでご連絡します）' : '') +
      '</p><h3>お支払金額</h3><p>商品・名入れ・包装等：' + money(quote.total) +
      '<br>送料・手数料：確認中<br><strong>最終総額：未確定のため注文できません</strong></p>' +
      '<h3>お届け・取消条件</h3><p>商品ごとの製作日数・出荷予定と、<a href="legal.html">販売条件</a>をご確認ください。本番の条件確定後に表示します。</p>' +
      '<h3>備考</h3><p>' + (value('memo') || 'なし') + '</p></div>';
  }

  document.querySelectorAll('[data-checkout-next]').forEach(button => button.addEventListener('click', () => {
    refresh();
    if (blocked.length) return;
    const n = Number(button.dataset.checkoutNext);
    const addressForm = document.getElementById('checkout-address');
    const form = n === 2 ? addressForm : document.getElementById('checkout-payment');
    if (!form.reportValidity()) return;
    if (n === 3) renderReview(addressForm);
    step(n);
  }));
  document.querySelectorAll('[data-checkout-back]').forEach(button => button.addEventListener('click', () => step(Number(button.dataset.checkoutBack))));
  document.querySelectorAll('form').forEach(form => form.addEventListener('submit', event => event.preventDefault()));
  window.addEventListener('democartchange', () => { refresh(); step(1); });
  refresh();
})();

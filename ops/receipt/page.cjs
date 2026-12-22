'use strict';
// お客さんの画面と、PDFにする書類のHTML。お客さんの文字はすべて escape する。
const escape = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const money = (n) => `${n.toLocaleString('ja-JP')}円`;
const day = (value) => (value ? new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'long' }).format(new Date(value)) : '');

const STYLE = 'body{font-family:"Noto Sans JP","Noto Sans CJK JP",sans-serif;margin:0 auto;max-width:720px;padding:16px;color:#222;line-height:1.6}'
  + 'h1{font-size:22px;text-align:center;letter-spacing:.3em}table{width:100%;border-collapse:collapse;margin:12px 0}'
  + 'th,td{border-bottom:1px solid #bbb;padding:4px;text-align:left}td.n,th.n{text-align:right;white-space:nowrap}'
  + '.total{font-size:22px;text-align:center;border:2px solid #222;padding:8px;margin:12px 0}.stamp{color:#b00;border:2px solid #b00;display:inline-block;padding:0 8px}'
  + '.hanko{position:absolute;top:8px;right:24px;width:104px;height:104px;border:4px double #c8161d;border-radius:50%;color:#c8161d;'
  + 'display:flex;align-items:center;justify-content:center;font:700 26px "Yu Mincho","Noto Serif JP",serif;transform:rotate(-14deg);opacity:.85}'
  + '.small{font-size:12px}.right{text-align:right}input{font-size:16px;width:100%;box-sizing:border-box;padding:8px}button,a.button{font-size:16px;padding:10px 16px;margin-top:8px;display:inline-block}';

const wrap = (title, body) => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${escape(title)}</title><style>${STYLE}</style></head><body>${body}</body></html>`;

const items = (sums) => `<table><tr><th>品名</th><th class="n">数</th><th class="n">単価</th><th class="n">金額</th></tr>${sums.rows.map((r) =>
  `<tr><td>${escape(r.name)}${r.rate === 8 ? ' ※' : ''}</td><td class="n">${r.quantity}</td><td class="n">${money(r.unitPrice)}</td><td class="n">${money(r.amount)}</td></tr>`).join('')}${
  sums.discount ? `<tr><td colspan="3">値引き</td><td class="n">-${money(sums.discount)}</td></tr>` : ''}</table>`;

const taxes = (sums) => `<table><tr><th>税率</th><th class="n">対象の金額（税込）</th><th class="n">うち消費税額</th></tr>${sums.taxes.map((t) =>
  `<tr><td>${t.rate}%対象</td><td class="n">${money(t.total)}</td><td class="n">${money(t.tax)}</td></tr>`).join('')}</table>${
  sums.taxes.some((t) => t.rate === 8) ? '<p class="small">※は軽減税率（8%）の対象です。</p>' : ''}`;

const honorificSelect = (config, selected) => `<label>敬称<select name="honorific">${config.honorifics.map((h) => `<option${h === selected ? ' selected' : ''}>${escape(h)}</option>`).join('')}</select></label>`;

const issuer = (config) => `<p class="right">${escape(config.shop.name)}<br>${escape(config.shop.address)}<br>電話 ${escape(config.shop.phone)}<br>登録番号 ${escape(config.registrationNumber)}</p>${
  /^T0{13}$/.test(config.registrationNumber) ? '<p class="stamp">見本（登録番号は仮）</p>' : ''}`;

function documentHtml({ kind, order, sums, addressee, honorific = '様', note, reissue, config, date }) {
  const receipt = kind === 'receipt';
  const title = receipt ? '領収書' : '納品書';
  const facts = `<p>発行日 ${day(date)}<br>注文番号 ${escape(order.number)}<br>ご注文日 ${day(order.placedAt)}${
    order.shipDate ? `<br>発送日 ${day(order.shipDate)}` : ''}<br>お支払い方法 ${escape(order.paymentMethod)}</p>`;
  const head = receipt
    ? `<p>${escape(addressee)} ${escape(honorific)}</p><div class="total">${money(sums.total)}（税込）</div><p>但し ${escape(note)}<br>上の金額を正に受け取りました。</p>`
    : `<p>${escape(order.buyer?.name)} 様</p><div class="total">合計 ${money(sums.total)}（税込）</div>`;
  return wrap(title, `<h1>${title}</h1>${reissue ? '<div class="hanko">再発行</div>' : ''}${head}${facts}${items(sums)}${taxes(sums)}${issuer(config)}`);
}

function customerPage({ token, state, config, message = '' }) {
  const { order, sums, paid, issued, addressee, honorific, note, noReceipt } = state;
  const base = `/r/${escape(token)}`;
  let receipt;
  if (noReceipt) receipt = '<p>代金引換のご注文は、お荷物と一緒にお渡しする運送会社の領収証をご利用ください。</p>';
  else if (!paid) receipt = '<p>ご入金の確認後に、領収書を出せるようになります。</p>';
  else {
    const name = addressee && config.lockAddressee ? `<p>宛名：${escape(addressee)} ${escape(honorific)}</p>`
      : `<p><label>宛名（会社名にもできます）<input name="addressee" required maxlength="40" value="${escape(addressee || order.buyer?.name)}"></label></p><p>${honorificSelect(config, honorific || config.honorifics[0])}</p>`;
    const memo = note && config.lockNote ? `<p>但し書き：${escape(note)}</p>`
      : `<p><label>但し書き<input name="note" maxlength="40" value="${escape(note || config.defaultNote)}"></label></p>`;
    const fixed = [config.lockAddressee && '宛名', config.lockNote && '但し書き'].filter(Boolean).join('と');
    const fields = `${name}${memo}<p class="small">${issued ? `2回目以降の領収書には「再発行」の印が付きます（これまで${issued}回）。` : fixed ? `${fixed}は、一度出すと変えられません。` : ''}</p>`;
    receipt = `<form method="post" action="${base}/receipt">${fields}<button>領収書のPDFをダウンロード</button></form>`;
  }
  return wrap('納品書・領収書', `${message ? `<p class="stamp">${escape(message)}</p>` : ''}<h1>納品書</h1><p>${escape(order.buyer?.name)} 様　注文番号 ${escape(order.number)}</p>${
    items(sums)}<div class="total">合計 ${money(sums.total)}（税込）</div>${taxes(sums)}<a class="button" href="${base}/delivery.pdf">納品書のPDFをダウンロード</a><h1>領収書</h1>${receipt}${issuer(config)}`);
}

function staffPage(config, message = '') {
  return wrap('領収書の宛名を直す', `<h1>宛名の修正</h1>${message ? `<p class="stamp">${escape(message)}</p>` : ''}<form method="post" action="/staff"><p><label>注文番号<input name="number" required inputmode="numeric"></label></p><p><label>新しい宛名<input name="addressee" required maxlength="40"></label></p><p>${honorificSelect(config, config.honorifics[0])}</p><button>直す</button></form><p class="small">直した後にお客さんがダウンロードすると、新しい宛名になります。2回目以降には「再発行」の印が付きます。</p>`);
}

module.exports = { documentHtml, customerPage, staffPage, escape };

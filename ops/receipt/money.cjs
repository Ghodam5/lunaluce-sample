'use strict';
// 税率ごとの合計と消費税額（金額はすべて税込の円）。合わない注文は書類を出さない。
class ReceiptError extends Error {}
const fail = (message) => { throw new ReceiptError(message); };
const yen = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : fail('金額が正しくありません'));
const ROUND = { floor: Math.floor, round: Math.round, ceil: Math.ceil };

function breakdown(order, config) {
  const round = ROUND[config.rounding] || fail('端数の設定が正しくありません');
  if (!order.lines?.length) fail('明細がありません');
  const rows = order.lines.map((l) => {
    if (![8, 10].includes(l.taxRate)) fail('税率が分からない商品があります');
    if (!Number.isInteger(l.quantity) || l.quantity < 1) fail('数量が正しくありません');
    return { name: l.name, quantity: l.quantity, unitPrice: yen(l.unitPrice), amount: yen(l.unitPrice * l.quantity), rate: l.taxRate };
  });
  for (const [name, value] of [['送料', order.shippingFee || 0], ['代引手数料', order.codFee || 0]]) {
    if (yen(value)) rows.push({ name, quantity: 1, unitPrice: value, amount: value, rate: config.feeTaxRate });
  }
  const gross = new Map();
  for (const row of rows) gross.set(row.rate, (gross.get(row.rate) || 0) + row.amount);
  const subtotal = [...gross.values()].reduce((a, b) => a + b, 0);
  // 値引き（ポイント利用を含む）は税率ごとの金額の割合で分け、端数は金額の大きい方に寄せる。
  const discount = yen(order.discount || 0);
  if (discount > subtotal) fail('値引きが合計より大きいです');
  const rates = [...gross].sort((a, b) => b[1] - a[1]);
  const shares = rates.map(([, amount]) => (subtotal ? Math.floor((discount * amount) / subtotal) : 0));
  if (shares.length) shares[0] += discount - shares.reduce((a, b) => a + b, 0);
  const taxes = rates.map(([rate, amount], i) => {
    const net = amount - shares[i];
    return { rate, total: net, tax: round((net * rate) / (100 + rate)) };
  }).sort((a, b) => b.rate - a.rate);
  const total = subtotal - discount;
  if (total !== order.total) fail(`明細の合計（${total}円）が注文の金額（${order.total}円）と合いません`);
  return { rows, discount, taxes, total };
}

module.exports = { ReceiptError, fail, breakdown };

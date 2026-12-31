'use strict';
// 支払方法の名前から、代引きかどうかを見分ける。分からない名前は、代引きでないとは決めずに人へ回す。
// 受注側でそろえた決まった符号（cod / card / credit_card / bank_transfer / deferred など）も、お店の表示の名前も受け取る。
// 名前の一覧は仮。OMSで使う支払方法の名前が決まったら、ここだけを直す。
const COD = /代引|代金引換|代金引き換え|代金引替|代金引き替え|^cod$|^cashondelivery$/;
const CODES = /^(card|credit|creditcard|bank|banktransfer|convenience|cvs|deferred|postpay|paylater)$/;
const OTHER = /^(クレジット|カード決済|カード払|銀行振込|銀行振り込み|振込|郵便振替|ゆうちょ|コンビニ|後払|あと払|npあと払|np後払|paypay|paypal|amazonpay|applepay|googlepay|楽天ペイ|楽天pay|d払い|auかんたん決済|ソフトバンクまとめて|ポイント)/;

// 'cod' = 代引き、'other' = 代引きではない、'unknown' = 分からない
function paymentKind(method) {
  const name = String(method ?? '').normalize('NFKC').replace(/[\s_\-]/g, '').toLowerCase();
  if (COD.test(name)) return 'cod';
  return OTHER.test(name) || CODES.test(name) ? 'other' : 'unknown';
}

module.exports = { paymentKind };

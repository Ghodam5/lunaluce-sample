'use strict';
// 画面の見本と試験で使う架空の注文。実在の人・注文・伝票番号ではない。
const split = require('../ordersplit/split.cjs');
const method = require('../shipmethod/method.cjs');

const line = (id, sku, name, quantity) => ({ id, sku, name, quantity, category: '焼き菓子', options: {} });
const order = (id, name, lines, more) => ({ id, number: `0000${id}`, channel: 'shop', buyer: { name: `見本 ${name}`, email: `sample${id}@example.com` }, lines, ...more });
// 毎回新しい物を返す（試験で中身を変えても、ほかに残らない）。
const orders = () => [
  order('9001', '花子', [line('1', 'SAMPLE-A', '見本の菓子', 30), line('2', 'SAMPLE-B', '見本の板', 1)], { paymentMethod: '銀行振込', paid: true }),
  order('9002', '次郎', [line('1', 'SAMPLE-C', '見本の焼き菓子', 50)], { paymentMethod: '銀行振込', paid: true }),
  order('9003', '三子', [line('1', 'SAMPLE-A', '見本の菓子', 1)], { paymentMethod: 'クレジットカード', paid: true, hold: true }),
  order('9004', '四郎', [line('1', 'SAMPLE-A', '見本の菓子', 2)], { paymentMethod: '後払い', review: 'ok' }),
  order('9005', '五月', [line('1', 'SAMPLE-A', '見本の菓子', 3)], { paymentMethod: '後払い', review: 'waiting' }),
  order('9006', '六助', [line('1', 'SAMPLE-A', '見本の菓子', 4)], { paymentMethod: '銀行振込', paid: false }),
  // 止まる注文：送り方の登録がない、温度帯の登録がない、商品の対応の登録がない
  order('9007', '七美', [line('1', 'SAMPLE-M', '見本の新しい品', 1)], { paymentMethod: '銀行振込', paid: true }),
  order('9008', '八重', [line('1', 'SAMPLE-N', '見本の食品', 1), line('2', 'SAMPLE-A', '見本の菓子', 1)], { paymentMethod: '銀行振込', paid: true }),
  order('9009', '九郎', [line('1', 'SAMPLE-O', '見本の未登録品', 1)], { paymentMethod: '銀行振込', paid: true }),
  // 名入れの品（2箱目）と、名入れのない品（1箱目）。名入れの制作が終わった記録がまだない
  order('9010', '十和', [line('1', 'SAMPLE-A', '見本の菓子', 5), { ...line('2', 'SAMPLE-P', '見本の名入れ品', 2), options: { 名入れのお名前: 'MIHON' } }], { paymentMethod: '銀行振込', paid: true, nameWork: 'waiting' }),
];
// 送り方の登録の見本。SAMPLE-N は、わざと温度帯を書いていない。
const box = { capacity: { 60: 100, 80: 200, 100: 300, 120: 400, 140: 500, 160: 600 } };
const methodConfig = { ...require('../shipmethod/config.json'),
  classes: { 常温の品: { ...box, temp: 'normal' }, 温度帯が未登録の品: box },
  products: { 'SAMPLE-A': '常温の品', 'SAMPLE-B': '常温の品', 'SAMPLE-C': '常温の品', 'SAMPLE-N': '温度帯が未登録の品', 'SAMPLE-O': '常温の品', 'SAMPLE-P': '常温の品' } };
const twoBoxes = (o, quantity) => split.split(o, split.createPlan(o), { items: [{ lineId: '2', quantity }], reason: '見本' }, require('../ordersplit/config.json'));
const plansOf = (list) => Object.fromEntries([['9001', 1], ['9010', 2]].map(([id, n]) => [id, twoBoxes(list.find((o) => o.id === id), n)]));
const receipts = () => [['9001', 1], ['9001', 2], ['9002', 1], ['9004', 1], ['9005', 1], ['9006', 1], ['9007', 1], ['9008', 1], ['9009', 1], ['9010', 1], ['9010', 2]].map(([orderId, no], i) => ({ orderId, no, control: `W${orderId}P${no}`, tracking: String(i + 1).padStart(12, '0'), recordedAt: '2027-04-01T00:00:00Z' }));

// 出荷してよいかの判定の見本。本物は受注側（取り消し・保留・決済・審査と、送り方の登録を知っている所）が渡す。
function judge(o, plans, no) {
  if (!o) return '注文が見つかりません';
  if (o.cancelled) return 'キャンセルの注文です';
  if (o.hold) return '保留の注文です';
  // 1箱でも決まらなければ、注文の全部の箱を止める。
  const plan = plans[o.id] || split.createPlan(o);
  if (!plan.parcels.some((p) => p.no === no)) return '箱が見つかりません';
  if (split.check(o, plan).length) return '箱の中身が注文と合いません';
  const stop = plan.parcels.map((p) => method.stopReason(o, p, methodConfig)).find(Boolean);
  if (stop) return stop;
  // 名入れがある注文は、制作が終わった記録がなければ、全部の箱を止める。記録の読み方と名入れの見分け方は受注側が決める（ここは見本）。
  if (o.lines.some((l) => l.options['名入れのお名前']) && o.nameWork !== 'done') return '名入れの制作が終わった記録がありません';
  if (o.paymentMethod === '後払い') return o.review === 'ok' || `後払いの審査が${o.review === 'ng' ? '通っていません' : 'まだ終わっていません'}`;
  return o.paid === true || '入金がまだ確認できていません';
}

// 封入物と在庫の側に、見本の注文と商品を登録する。
function register({ enclosures, stock }, list, plans) {
  for (const [code, name, count] of [['SAMPLE-A', '見本の菓子', 200], ['SAMPLE-B', '見本の板', 20], ['SAMPLE-C', '見本の焼き菓子', 100], ['SAMPLE-M', '見本の新しい品', 10], ['SAMPLE-N', '見本の食品', 10], ['SAMPLE-P', '見本の名入れ品', 10]]) {
    stock.saveMaterial({ code: `M-${code}`, name, stock: count, deduct: 'ship' }, { opening: true });
    stock.saveProduct({ code, name, parts: [{ material: `M-${code}`, qty: 1 }] });
  }
  const card = enclosures.saveItem({ name: '見本のお礼カード', channels: ['shop'], stock: 10, low: 0 }, { opening: true });
  for (const o of list) {
    stock.order({ id: o.id, channel: o.channel, lines: o.lines });
    enclosures.assign({ ...o, parcels: (plans[o.id] || split.createPlan(o)).parcels, recipient: o.buyer });
    enclosures.setManual(o.id, [card], '見本');
  }
  return { card };
}

module.exports = { orders, plansOf, receipts, judge, register };

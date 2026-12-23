'use strict';
// 画面の見本と試験で使う架空の注文。実在の人・注文・伝票番号ではない。
const split = require('../ordersplit/split.cjs');

const line = (id, name, quantity) => ({ id, sku: `SAMPLE-${id}`, name, quantity, category: '焼き菓子', options: {} });
const orders = [
  { id: '9001', number: '00009001', channel: 'shop', paymentMethod: '銀行振込', buyer: { name: '見本 花子', email: 'hanako@example.com' }, lines: [line('1', '見本の菓子', 30), line('2', '見本の板', 1)] },
  { id: '9002', number: '00009002', channel: 'shop', paymentMethod: '銀行振込', buyer: { name: '見本 次郎', email: 'jiro@example.com' }, lines: [line('1', '見本の焼き菓子', 50)] },
  { id: '9003', number: '00009003', channel: 'shop', hold: true, buyer: { name: '見本 三子', email: 'sanko@example.com' }, lines: [line('1', '見本の品', 1)] },
];
const plans = { 9001: split.split(orders[0], split.createPlan(orders[0]), { items: [{ lineId: '2', quantity: 1 }], reason: '見本' }, require('../ordersplit/config.json')) };
const receipts = [['9001', 1], ['9001', 2], ['9002', 1]].map(([orderId, no], i) => ({ orderId, no, control: `W${orderId}P${no}`, tracking: `00000000000${i + 1}`, recordedAt: '2027-04-01T00:00:00Z' }));

// 封入物の側に注文を登録する（便ごとの箱になる）。
const assign = (enclosures) => orders.forEach((o) => enclosures.assign({ ...o, parcels: (plans[o.id] || split.createPlan(o)).parcels, recipient: o.buyer }));

module.exports = { orders, plans, receipts, assign };

'use strict';
// 架空の注文で、送り方の案と便の分け方を表示する。
const m = require('./method.cjs');
const s = require('../ordersplit/split.cjs');
const config = require('./config.json');
const splitConfig = require('../ordersplit/config.json');

const samples = {
  'コースター10枚セット1点': [['pb005coster10', 1]],
  'コースター10枚セット2点': [['pb005coster10', 2]],
  'プチギフト40個（架空コード）': [['demo-petit', 40]],
  'プチギフト300個（架空コード）': [['demo-petit', 300]],
  '登録していない商品': [['demo-unknown', 1]],
};
// 温度帯は見本のために常温にする（本物の設定では、お店が決めるまで要確認になる）。
const classes = Object.fromEntries(Object.entries(config.classes).map(([name, c]) => [name, { temp: 'normal', ...c }]));
const cfg = { ...config, classes, products: { ...config.products, 'demo-petit': 'プチギフト' } };
for (const [name, lines] of Object.entries(samples)) {
  const order = { number: '1001', paymentMethod: 'クレジットカード', delivery: {}, lines: lines.map(([sku, quantity], i) => ({ id: String(i + 1), sku, quantity, options: {} })) };
  let plan = s.createPlan(order);
  if (m.suggestBoxSplits(order, plan, cfg).length) plan = m.applyBoxSplits(order, plan, cfg, splitConfig);
  console.log(name);
  for (const r of m.choose(order, plan, cfg)) {
    const what = r.boxes.map((b) => `${b.method}${b.size === 'nekopos' ? '' : ` ${b.size}`}（${b.lines.reduce((n, l) => n + l.quantity, 0)}点）`).join(' ');
    console.log(`  ${r.ref}: ${what || '要確認'} ${[...r.notes, ...r.problems].join(' / ')}`);
  }
}

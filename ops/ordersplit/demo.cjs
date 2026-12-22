'use strict';
// 架空の注文で、名入れの品を後から送る流れを見せる。 node demo.cjs
const s = require('./split.cjs');
const config = require('./config.json');
const order = {
  number: 'TEST-1001', paymentMethod: 'クレジットカード',
  lines: [
    { id: '1', name: '架空のプチギフト', quantity: 40, options: {} },
    { id: '2', name: '架空のウェルカムボード', quantity: 1, options: { '名入れのお名前': 'Sample' } },
  ],
};
const show = (title, plan) => {
  console.log(`\n■ ${title}（${s.progress(plan).state}・追加送料 ${s.extraShippingFee(plan, config)}円）`);
  for (const p of plan.parcels) {
    const items = p.lines.map((i) => `${order.lines.find((l) => l.id === i.lineId).name}×${i.quantity}`).join('、');
    console.log(`  ${p.ref}: ${items}  伝票番号 ${p.tracking.join(', ') || 'なし'}`);
  }
};
let plan = s.createPlan(order);
show('分ける前', plan);
plan = s.split(order, plan, s.suggestNameLater(order, plan, config), config);
show('名入れの品を後から送る', plan);
plan = s.importTracking([s.markExported(plan, [1])], [{ ref: 'TEST-1001', tracking: '111122223333' }]).plans[0];
show('1便目を発送', plan);

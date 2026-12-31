'use strict';
// 架空の注文で、分割あり・なしの発送メールの見本を out/ に作る。何も送らない。
const fs = require('node:fs');
const path = require('node:path');
const { createOutbox } = require('./outbox.cjs');
const { shippingJobs } = require('./shipments.cjs');
const { toEml } = require('./eml.cjs');
const split = require('../ordersplit/split.cjs');
const config = require('./config.json');

const order = {
  id: '9001', number: '00009001', channel: 'shop', paymentMethod: '銀行振込', weddingDate: '2027-05-08',
  buyer: { name: '見本 花子', email: 'hanako@example.com' },
  lines: [
    { id: '1', sku: 'SAMPLE-A', name: '見本のプチギフト', quantity: 30, options: {} },
    { id: '2', sku: 'SAMPLE-B', name: '見本のウェルカムボード', quantity: 1, options: { 名入れのお名前: 'Hanako & Taro\n2027.5.8' } },
  ],
};
const plan = split.split(order, split.createPlan(order), { items: [{ lineId: '2', quantity: 1 }], reason: '名入れの品を後から送る' }, require('../ordersplit/config.json'));
const { jobs } = shippingJobs([order], { 9001: plan }, [{ orderId: '9001', no: 1, control: 'W9001P1', tracking: '000000000001' }], config, [{ orderId: '9001', no: 1, shippedAt: '2027-04-20T15:00:00+09:00' }]);
const outbox = createOutbox({ file: ':memory:', config, templates: require('./templates.json'), transport: null });
const result = outbox.preview([...jobs, { scene: 'received', key: 'received:9001', order }]);
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });
for (const item of result.ready) {
  const name = item.key.replace(/:/g, '-');
  fs.writeFileSync(path.join(__dirname, 'out', `${name}.eml`), toEml(item.mail));
  console.log(`----- ${item.key}\n宛先: ${item.mail.to}\n件名: ${item.mail.subject}\n\n${item.mail.body}\n`);
}
console.log(`送る候補 ${result.count} 件（送っていない）`);

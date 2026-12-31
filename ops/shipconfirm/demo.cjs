'use strict';
// 画面の見本（架空データ、送信なし）。合言葉は環境変数 DEMO_STAFF_TOKEN（32文字以上）。好きなログイン名で入る。admin と admin2 が管理者。
// 発送の画面は8077番、取り消しの申請と承認をする封入物の画面は8076番。どちらも同じ部品を使う。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { assemble } = require('./assemble.cjs');
const { makeServer } = require('./server.cjs');
const enclosureScreen = require('../enclosure/server.cjs');
const { createOutbox } = require('../ordermail/outbox.cjs');
const sample = require('./sample.cjs');

const token = process.env.DEMO_STAFF_TOKEN;
if (!token || token.length < 32) throw new Error('DEMO_STAFF_TOKEN は32文字以上にしてください');
const orders = sample.orders();
const plans = sample.plansOf(orders);
const app = assemble({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'ship-demo-')), canShip: (id, no) => sample.judge(orders.find((o) => o.id === id), plans, no), slipNumbers: (id, no) => sample.receipts().filter((r) => r.orderId === id && r.no === no).map((r) => r.tracking) });
sample.register(app, orders, plans);
const config = { ...require('../ordermail/config.json'), mode: 'preview' };
const outbox = createOutbox({ file: ':memory:', config, templates: require('../ordermail/templates.json'), transport: null });
const identify = (req) => {
  const [user, ...rest] = Buffer.from((req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString('utf8').split(':');
  return user && rest.join(':') === token ? { user, role: ['admin', 'admin2'].includes(user) ? 'admin' : 'staff' } : null;
};
makeServer({ ...app, orders: () => orders, plans: () => plans, receipts: sample.receipts, outbox, config, identify, onError: console.error,
  estimateContext: { config: require('../shipdate/config.json'), calendar: require('../ordermail/sample-orders.json').calendar, now: new Date().toISOString() } })
  .listen(8077, '127.0.0.1', () => console.log('発送 http://127.0.0.1:8077/'));
enclosureScreen.makeServer({ store: app.enclosures, identify, apiToken: randomUUID(), onError: console.error })
  .listen(8076, '127.0.0.1', () => console.log('封入物と取り消しの承認 http://127.0.0.1:8076/'));

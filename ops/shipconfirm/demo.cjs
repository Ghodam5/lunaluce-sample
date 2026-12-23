'use strict';
// 画面の見本（架空データ、送信なし）。合言葉は環境変数 DEMO_STAFF_TOKEN（32文字以上）。好きなログイン名で入る。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createShipConfirm } = require('./confirm.cjs');
const { makeServer } = require('./server.cjs');
const { createEnclosures } = require('../enclosure/enclosure.cjs');
const { createOutbox } = require('../ordermail/outbox.cjs');
const sample = require('./sample.cjs');

const token = process.env.DEMO_STAFF_TOKEN;
if (!token || token.length < 32) throw new Error('DEMO_STAFF_TOKEN は32文字以上にしてください');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-demo-'));
const enclosures = createEnclosures({ file: path.join(dir, 'e.db'), config: require('../enclosure/config.json') });
sample.assign(enclosures);
const ship = createShipConfirm({ file: path.join(dir, 'confirm.db'), enclosures });
const config = { ...require('../ordermail/config.json'), mode: 'preview' };
const outbox = createOutbox({ file: ':memory:', config, templates: require('../ordermail/templates.json'), transport: null });
const identify = (req) => {
  const [user, ...rest] = Buffer.from((req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString('utf8').split(':');
  return user && rest.join(':') === token ? { user, role: 'staff' } : null;
};
makeServer({ ship, enclosures, orders: sample.orders, plans: sample.plans, receipts: () => sample.receipts, outbox, config, identify, onError: console.error,
  estimateContext: { config: require('../shipdate/config.json'), calendar: require('../ordermail/sample-orders.json').calendar, now: new Date().toISOString() } })
  .listen(8077, '127.0.0.1', () => console.log('http://127.0.0.1:8077/'));

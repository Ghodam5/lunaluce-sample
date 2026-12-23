'use strict';
// 画面の見本（架空データ）。合言葉は環境変数 DEMO_STAFF_TOKEN / DEMO_API_TOKEN（32文字以上）。
// 本番はOMSのログインを使う。手元では好きなログイン名と DEMO_STAFF_TOKEN で入る。admin と admin2 が管理者。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createEnclosures } = require('./enclosure.cjs');
const { makeServer } = require('./server.cjs');
const samples = require('./sample-orders.json');

const store = createEnclosures({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'enc-demo-')), 'e.db'), config: require('./config.json') });
for (const order of samples) store.assign(order);
const staffToken = process.env.DEMO_STAFF_TOKEN;
if (!staffToken || staffToken.length < 32) throw new Error('DEMO_STAFF_TOKEN は32文字以上にしてください');
const identify = (req) => {
  const [user, ...rest] = Buffer.from((req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString('utf8').split(':');
  return user && rest.join(':') === staffToken ? { user, role: ['admin', 'admin2'].includes(user) ? 'admin' : 'staff' } : null;
};
makeServer({ store, identify, apiToken: process.env.DEMO_API_TOKEN, onError: console.error })
  .listen(8076, '127.0.0.1', () => console.log('http://127.0.0.1:8076/  /order?id=WC-SAMPLE-1'));

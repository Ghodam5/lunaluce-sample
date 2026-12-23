'use strict';
// 架空のデータで画面を試す。 node demo.cjs → http://127.0.0.1:8077 （ログイン名は何でも。admin・admin2 は管理者（スーパーユーザー）、super1・super2 は確定できる。パスワードは画面に出る文字）
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const { createStock } = require('./stock.cjs');
const { makeServer } = require('./server.cjs');
const config = require('./config.json');
const data = require('./sample-data.json');

const file = process.env.STOCK_DB || path.join(__dirname, 'demo.db');
for (const suffix of ['', '-journal']) fs.rmSync(file + suffix, { force: true });
const store = createStock({ file, config });
for (const m of data.materials) store.saveMaterial(m);
for (const p of data.products) store.saveProduct(p);
for (const c of data.codes) store.mapCode(...c);
for (const o of data.orders) store.order(o);

// 本物のモールの代わり。何もしないで記録を出すだけ。
const adapters = Object.fromEntries(['shop', 'rakuten', 'yahoo', 'amazon'].map((c) => [c, { setStock: async (sku, qty) => console.log(`（架空）${c} ${sku} → ${qty}`) }]));
const run = async () => {
  for (const c of Object.keys(adapters)) store.markImported(c); // 本番では、注文の取り込みが成功したときに呼ぶ
  await store.sync(adapters);
};

// 本番はOMSのログインを使う。手元では代わりに、好きなログイン名と画面に出るパスワードで入る。
// admin は管理者。super1 と super2 には、この手元の試しだけ確定の権限を付ける。
for (const account of ['super1', 'super2']) {
  for (const permission of ['stock.count.approve', 'correction.approve.stock', 'correction.approve.order']) store.changePermission({ by: 'admin', role: 'admin', account, permission, action: 'add' });
}
const staffToken = process.env.STAFF_TOKEN || crypto.randomBytes(24).toString('hex');
const identify = (req) => {
  const [user, ...rest] = Buffer.from((req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString('utf8').split(':');
  return user && rest.join(':') === staffToken ? { user, role: ['admin', 'admin2'].includes(user) ? 'admin' : 'staff' } : null;
};
const apiToken = crypto.randomBytes(24).toString('hex');
const port = Number(process.env.PORT || 8077);
makeServer({ store, adapters, identify, apiToken, onError: console.error }).listen(port, '127.0.0.1', async () => {
  console.log(`http://127.0.0.1:${port}  パスワード: ${staffToken}`);
  await run();
  setInterval(run, config.syncMinutes * 60_000);
  console.log('\n朝の知らせに載る行:\n' + store.digestLines().join('\n'));
});

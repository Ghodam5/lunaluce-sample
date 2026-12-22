'use strict';
// 手元で画面を見るための見本。架空のデータ、翻訳は見せかけ、送信なし。合言葉は環境変数から。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDb } = require('./db.cjs');
const { createCustomers } = require('./customers.cjs');
const { createCases } = require('./cases.cjs');
const { makeSender } = require('./send.cjs');
const { makeServer } = require('./server.cjs');
const samples = require('./sample-data.json');

const fakeTranslate = async (text, target) => ({ text: `〔${target}への見本の訳〕${text}`, detected: /[\u3040-\u30ff]/.test(text) ? 'ja' : 'en' });

async function main() {
  const config = { ...require('./config.json'), calendarFile: process.env.CALENDAR_FILE || '' };
  const db = openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'crm-demo-')), 'crm.db'));
  const customers = createCustomers(db);
  const cases = createCases(db, { config, customers, translate: fakeTranslate, send: makeSender({ config }) });
  for (const order of samples.orders) customers.ingest(order);
  for (const message of samples.messages) await cases.intake(message);
  const { DEMO_STAFF_TOKEN: staffToken, DEMO_ADMIN_TOKEN: adminToken, DEMO_API_TOKEN: apiToken } = process.env;
  makeServer({ db, cases, customers, config, staffToken, adminToken, apiToken, onError: console.error })
    .listen(8075, '127.0.0.1', () => console.log('http://127.0.0.1:8075/cases'));
}
main();

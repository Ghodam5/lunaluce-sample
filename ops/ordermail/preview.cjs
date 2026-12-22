'use strict';
// 架空の注文の受注メールをまとめて確認する画面を out/preview.html に作る。送る機能はない。 node preview.cjs
const fs = require('node:fs');
const path = require('node:path');
const { createOutbox } = require('./outbox.cjs');
const { receivedJob } = require('./shipments.cjs');
const { orders } = require('./sample-orders.json');

const escape = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const outbox = createOutbox({ file: ':memory:', config: { ...require('./config.json'), mode: 'preview' }, templates: require('./templates.json'), transport: null });
const result = outbox.preview(orders.map(receivedJob));
outbox.close();
const of = (key) => orders.find((o) => `received:${o.id}` === key);
const rows = result.blocked.map((b) => `<tr><td>${escape(of(b.key).number)}</td><td>${escape(of(b.key).buyer.name || '（名前なし）')}</td><td>${escape(b.blocked)}</td></tr>`).join('');
const mails = result.ready.map((r) => `<details open><summary>${escape(of(r.key).number)}　${escape(r.mail.to)}</summary><p>件名：${escape(r.mail.subject)}</p><pre>${escape(r.mail.body)}</pre></details>`).join('');
const out = path.join(__dirname, 'out');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'preview.html'), `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>受注メールの確認</title><style>
body{font-family:system-ui,sans-serif;margin:0 auto;max-width:800px;padding:12px;line-height:1.6}details{border:1px solid #ccc;padding:4px 12px;margin:8px 0}pre{white-space:pre-wrap;font:inherit}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:4px 8px;text-align:left}.note{background:#fff0c2;padding:6px}</style></head><body>
<h1>受注メールの確認</h1><p class="note">架空の注文の見本。送る機能はない。文面はすべて仮。発送メールは別で、出荷を確定した後に作る。</p>
<p><b>出せる ${result.count}件／出せない ${result.blocked.length}件</b></p>
<h2>出せないもの</h2><table><tr><th>注文番号</th><th>お客さん</th><th>理由</th></tr>${rows}</table>
<h2>出せるメール</h2>${mails}</body></html>`);
console.log(`出せる ${result.count} / 出せない ${result.blocked.length}\n${path.join(out, 'preview.html')}`);

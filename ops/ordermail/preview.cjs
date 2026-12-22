'use strict';
// 架空の注文の受注メールをまとめて確認する画面を out/preview.html に作る。送る機能はない。 node preview.cjs
const fs = require('node:fs');
const path = require('node:path');
const { createOutbox } = require('./outbox.cjs');
const { receivedJob } = require('./shipments.cjs');
const { estimate } = require('./estimate.cjs');
const { createFollowups } = require('./followup.cjs');
const split = require('../ordersplit/split.cjs');
const realConfig = require('../shipdate/config.json');
const shipConfig = { ...realConfig, _provisional: [] }; // 見本用：根拠がそろったことにした架空の状態
const { orders, splits, calendar, now } = require('./sample-orders.json');

const planOf = (order) => (splits[order.id] || []).reduce((plan, p) => split.split(order, plan, { items: [{ lineId: p.lineId, quantity: p.quantity }], reason: '見本', requestedDate: p.requestedDate, destination: p.destination }, require('../ordersplit/config.json')), split.createPlan(order));

const escape = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const outbox = createOutbox({ file: ':memory:', config: { ...require('./config.json'), mode: 'preview' }, templates: require('./templates.json'), transport: null });
const context = { config: shipConfig, calendar, now };
const jobs = orders.map((o) => receivedJob(o, estimate(o, planOf(o), context)));
const result = outbox.preview(jobs);
const followups = createFollowups({ file: ':memory:', now: () => new Date(now) });
const of = (key) => orders.find((o) => `received:${o.id}` === key);
for (const r of result.ready) followups.keep(of(r.key), jobs.find((j) => j.key === r.key).estimate);
const waiting = followups.list();
const dated = result.ready.filter((r) => /日頃/.test(r.mail.body)).length;
const realDated = outbox.preview(orders.map((o) => receivedJob(o, estimate(o, planOf(o), { ...context, config: realConfig })))).ready.filter((r) => /日頃/.test(r.mail.body)).length;
const sample = orders.find((o) => o.id === '9010');
const note = outbox.preview([followups.setDate(sample, planOf(sample), 1, '2027-05-01', '見本の担当')]).ready[0].mail;
outbox.close();
followups.close();
const table = (rows) => `<table><tr><th>注文番号</th><th>お客さん</th><th>便</th><th>理由</th></tr>${rows.map((w) => { const o = orders.find((x) => x.id === w.orderId); return `<tr><td>${escape(o.number)}</td><td>${escape(o.buyer.name)}</td><td>${w.no}</td><td>${escape(w.reasons)}</td></tr>`; }).join('')}</table>`;
const rows = result.blocked.map((b) => `<tr><td>${escape(of(b.key).number)}</td><td>${escape(of(b.key).buyer.name || '（名前なし）')}</td><td>${escape(b.blocked)}</td></tr>`).join('');
const show = (mail, title) => `<details open><summary>${escape(title)}　${escape(mail.to)}</summary><p>件名：${escape(mail.subject)}</p><pre>${escape(mail.body)}</pre></details>`;
const mails = result.ready.map((r) => show(r.mail, `${of(r.key).number}${r.priority ? '　【優先して個別連絡】' : ''}`)).join('');
const out = path.join(__dirname, 'out');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'preview.html'), `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>受注メールの確認</title><style>
body{font-family:system-ui,sans-serif;margin:0 auto;max-width:800px;padding:12px;line-height:1.6}details{border:1px solid #ccc;padding:4px 12px;margin:8px 0}pre{white-space:pre-wrap;font:inherit}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:4px 8px;text-align:left}.note{background:#fff0c2;padding:6px}</style></head><body>
<h1>受注メールの確認</h1><p class="note">架空の注文の見本。送る機能はない。文面はすべて仮。日付の根拠は「そろったことにした」架空の状態で、今の実際の設定では日付が入るメールは ${realDated}件。</p>
<p><b>出せる ${result.count}件（日付あり ${dated}件）／出せない ${result.blocked.length}件</b></p>
<h2>優先して個別連絡（式に間に合わないおそれ）</h2>${table(waiting.filter((w) => w.priority))}
<h2>日付を後で案内する便</h2>${table(waiting.filter((w) => !w.priority))}
<h2>出せないもの</h2><table><tr><th>注文番号</th><th>お客さん</th><th>理由</th></tr>${rows}</table>
<h2>スタッフが日付を入れた案内（見本）</h2>${show(note, sample.number)}
<h2>受注メール</h2>${mails}</body></html>`);
console.log(`出せる ${result.count}（日付あり ${dated}、今の設定では ${realDated}）/ 優先 ${waiting.filter((w) => w.priority).length} / 後で案内 ${waiting.filter((w) => !w.priority).length} / 出せない ${result.blocked.length}\n${path.join(out, 'preview.html')}`);

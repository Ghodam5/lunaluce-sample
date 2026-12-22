'use strict';
// Codexの伝票台帳（b2_receipts）を読み取り専用で開き、「伝票番号を保存」で入った行を読む。発送メールは、出荷の確定（confirmed）がある便だけ。
// 台帳には書かない。何度読んでも、送信の記録（outbox）があるので二重には出ない。
const { DatabaseSync } = require('node:sqlite');
const { shippingJobs } = require('./shipments.cjs');

function readReceipts(file, site) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=3000');
    return db.prepare('SELECT order_id, parcel, control, tracking, created FROM b2_receipts WHERE site = ? ORDER BY order_id, parcel').all(site)
      .map((r) => ({
        orderId: r.order_id, no: r.parcel, control: r.control, tracking: r.tracking,
        recordedAt: `${r.created.replace(' ', 'T')}Z`, // SQLiteの時刻はUTC
      }));
  } finally { db.close(); }
}

// orders と plans は、台帳に保存するときに使った確定版を渡す。
async function sendSaved({ file, site, orders, plans, outbox, config, confirmed = [] }) {
  const rows = readReceipts(file, site);
  // 便の中身が分からないまま送ると、分けた注文の1便目に全部の品を載せてしまうので出さない。
  const known = rows.filter((r) => plans[r.orderId]);
  const { jobs, held, unconfirmed } = shippingJobs(orders, plans, known, config, confirmed);
  held.push(...rows.filter((r) => !plans[r.orderId]).map((row) => ({ row, reason: '便の中身がない' })));
  return { ...await outbox.runAuto(jobs), held, unconfirmed };
}

module.exports = { readReceipts, sendSaved };

'use strict';
// 日付を入れずに受注メールを出した便を残し、スタッフが日付を入れた案内の下書きを作る。送る機能はない。
const { DatabaseSync } = require('node:sqlite');
const { createPlan } = require('../ordersplit/split.cjs');
const { isDate } = require('../shipdate/plan.cjs');
const { monthDay, awaitingProof } = require('./estimate.cjs');

function createFollowups({ file, now = () => new Date() }) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS followups (order_id TEXT NOT NULL, parcel INTEGER NOT NULL, priority INTEGER NOT NULL, '
    + "reasons TEXT NOT NULL, date TEXT NOT NULL DEFAULT '', by TEXT NOT NULL DEFAULT '', contacted TEXT NOT NULL DEFAULT '', PRIMARY KEY(order_id, parcel)) STRICT");
  const at = () => now().toISOString();

  // 何度呼んでも増えない。優先の印は、あとで外れない。
  function keep(order, estimate) {
    for (const p of estimate.parcels.length ? estimate.parcels : [{ no: 1, date: '', reasons: estimate.reasons }]) {
      if (p.date && !estimate.priority) continue;
      db.prepare('INSERT INTO followups(order_id, parcel, priority, reasons) VALUES (?,?,?,?) ON CONFLICT(order_id, parcel) DO UPDATE SET '
        + 'priority = MAX(priority, excluded.priority), reasons = excluded.reasons')
        .run(order.id, p.no, estimate.priority ? 1 : 0, p.reasons.join('、'));
    }
  }
  const list = () => db.prepare('SELECT * FROM followups ORDER BY priority DESC, order_id, parcel').all()
    .map((r) => ({ orderId: r.order_id, no: r.parcel, priority: Boolean(r.priority), reasons: r.reasons, date: r.date, by: r.by, contacted: r.contacted }));
  const row = (orderId, no) => list().find((r) => r.orderId === orderId && r.no === no);

  // 優先の注文にスタッフが個別に連絡したら残す。印そのものは消さない。
  function contacted(orderId, by) {
    if (!by) throw new Error('担当者の名前を入れてください');
    if (!db.prepare("UPDATE followups SET contacted = ? WHERE order_id = ? AND priority = 1 AND contacted = ''").run(`${at()} ${by}`, orderId).changes) throw new Error('連絡待ちの優先の注文ではありません');
  }

  // スタッフが確認した日付を便ごとに入れる。返すのは案内メールの元（outbox.preview に渡す）。
  function setDate(order, plan, no, date, by) {
    if (!by) throw new Error('担当者の名前を入れてください');
    const today = new Date(now().getTime() + 9 * 36e5).toISOString().slice(0, 10);
    if (!isDate(date) || date < today) throw new Error('今日より後の、正しい日付を入れてください');
    if (order.weddingDate && date >= order.weddingDate) throw new Error('式の日以降になります。案内メールではなく、個別に連絡してください');
    if (awaitingProof(order)) throw new Error('名入れの確認がまだです。確認後に日付を入れてください');
    const split = plan || createPlan(order);
    const parcel = split.parcels.find((p) => p.no === no);
    if (!parcel || !row(order.id, no)) throw new Error('日付の案内を待っている便ではありません');
    db.prepare('UPDATE followups SET date = ?, by = ? WHERE order_id = ? AND parcel = ?').run(date, by, order.id, no);
    const head = split.parcels.length > 1 ? `${no}便目の` : '';
    return { scene: 'delivery', key: `delivery:${order.id}:${no}`, order, parcel: { lines: parcel.lines, tracking: [] }, dateText: `${head}お届け予定：${monthDay(date)}\n※予定のため、前後することがあります。` };
  }

  return { keep, list, contacted, setDate, close: () => db.close() };
}

module.exports = { createFollowups };

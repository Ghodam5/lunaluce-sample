'use strict';
// 出荷確定（発送ボタン）。ヤマトが送り状を読み取り、半券を受け取ったのを確かめて押す。
// 箱のチェックが終わっていない箱は確定できない。在庫が動くのも、発送メールの下書きも、ここから一度だけ。
const { DatabaseSync } = require('node:sqlite');

function createShipConfirm({ file, enclosures, stock = null, now = () => new Date() }) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS confirmed (order_id TEXT NOT NULL, parcel INTEGER NOT NULL, shipped_at TEXT NOT NULL, by TEXT NOT NULL, PRIMARY KEY(order_id, parcel)) STRICT;'
    + 'CREATE TABLE IF NOT EXISTS packed (order_id TEXT NOT NULL, parcel INTEGER NOT NULL, steps TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(order_id, parcel)) STRICT;'
    + 'CREATE TABLE IF NOT EXISTS drafts (key TEXT PRIMARY KEY, tracking TEXT NOT NULL, recipient TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL) STRICT');

  const list = () => db.prepare('SELECT * FROM confirmed ORDER BY order_id, parcel').all()
    .map((r) => ({ orderId: r.order_id, no: r.parcel, shippedAt: r.shipped_at, by: r.by }));

  // 箱チェック完了（発送準備完了）の記録。在庫も発送の状態も動かない。
  function pack(orderId, { box, checked = [], by } = {}) {
    if (!Number.isInteger(box)) throw new Error('どの箱かを指定してください');
    if (!by) throw new Error('担当者の名前を入れてください');
    const { ok, missing } = enclosures.check(orderId, { box, checked });
    if (!ok) throw new Error(`箱チェックが終わっていません：${missing.map((m) => m.label).join('、')}`);
    db.prepare('INSERT OR REPLACE INTO packed VALUES (?,?,?,?,?)').run(orderId, box, JSON.stringify(checked), by, now().toISOString());
  }
  // valid が false なら、チェックの後で中身が変わった。
  function packed(orderId, box) {
    const row = db.prepare('SELECT * FROM packed WHERE order_id = ? AND parcel = ?').get(orderId, box);
    if (!row) return null;
    const checked = JSON.parse(row.steps);
    return { by: row.by, at: row.at, checked, valid: enclosures.check(orderId, { box, checked }).ok };
  }

  // checked はチェック済みの工程 id。途中で止まっても、同じ操作をもう一度すれば続きからになる。
  function confirm(orderId, { box, checked = [], by, yamatoReceived } = {}) {
    if (!Number.isInteger(box)) throw new Error('どの箱かを指定してください');
    if (!by) throw new Error('担当者の名前を入れてください');
    if (yamatoReceived !== true) throw new Error('ヤマトの読み取りと半券の受け取りを確かめてから押してください');
    enclosures.ship(orderId, { box, checked }); // チェック不足はここで止まる。出荷済みなら何もしない
    const added = db.prepare('INSERT OR IGNORE INTO confirmed VALUES (?,?,?,?)').run(orderId, box, now().toISOString(), by).changes === 1;
    // 制作しない完成品・梱包箱は、この箱で出した分だけ減らす。名入れ材料は減らさない（制作の記録で減らす）。
    const view = enclosures.view(orderId);
    stock?.shipped(orderId, { run: `box-${box}`, channel: view.channel, lines: view.boxes.find((b) => b.no === box).skus });
    return { added };
  }

  // 発送メールの下書き。同じ便は1通だけ残る。
  // 下書きの後で宛先か伝票番号が変わった便は、上書きせず changed に出して人が見る。
  function saveDrafts(ready) {
    const insert = db.prepare('INSERT OR IGNORE INTO drafts VALUES (?,?,?,?,?)');
    const find = db.prepare('SELECT tracking, recipient FROM drafts WHERE key = ?');
    const added = [];
    const changed = [];
    for (const { key, tracking, mail } of ready) {
      if (insert.run(key, tracking, mail.to, mail.subject, mail.body).changes === 1) { added.push(key); continue; }
      const old = find.get(key);
      if (old.tracking !== tracking || old.recipient !== mail.to) changed.push(key);
    }
    return { added, changed };
  }
  const drafts = () => db.prepare('SELECT * FROM drafts ORDER BY key').all().map((r) => ({ ...r }));

  return { pack, packed, confirm, list, saveDrafts, drafts, close: () => db.close() };
}

module.exports = { createShipConfirm };

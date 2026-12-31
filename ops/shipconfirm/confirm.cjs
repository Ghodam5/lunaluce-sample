'use strict';
// 出荷確定（発送ボタン）。ヤマトが送り状を読み取り、半券を受け取ったのを確かめて押す。
// 箱のチェックが終わっていない箱は確定できない。在庫が動くのも、発送メールの下書きも、ここから一度だけ。
const { DatabaseSync } = require('node:sqlite');
const { UserError, Blocked } = require('../enclosure/enclosure.cjs');
const { UserError: StockError } = require('../stock/stock.cjs');

// canShip(注文番号, 箱) は、今その箱を出してよいかの判定（受注の取り消し・保留・決済など。OMSの受注側が渡す）。
// 出してよい時だけ true を返す。だめな時は理由の文字を返す。true 以外は全部止める。渡していなければ、どの箱も確定できない。
// slipNumbers(注文番号, 箱) は、今その箱に付いている伝票番号の一覧。取り消しの時に呼び、発送の後で番号が直された箱も、両方を旧伝票にする。渡していなければ、取り消しは承認できない。
function createShipConfirm({ file, enclosures, stock = null, canShip = null, slipNumbers = null, now = () => new Date() }) {
  const db = new DatabaseSync(file);
  // confirmations と undone は足すだけ。seq は同じ箱の何回目の出荷か（取り消して出し直すと増える）。
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS confirmations (order_id TEXT NOT NULL, parcel INTEGER NOT NULL, seq INTEGER NOT NULL, shipped_at TEXT NOT NULL, by TEXT NOT NULL, PRIMARY KEY(order_id, parcel, seq)) STRICT;
    CREATE TABLE IF NOT EXISTS undone (order_id TEXT NOT NULL, parcel INTEGER NOT NULL, seq INTEGER NOT NULL, request INTEGER NOT NULL, reason TEXT NOT NULL, requested_by TEXT NOT NULL, requested_at TEXT NOT NULL, approved_by TEXT NOT NULL, approved_at TEXT NOT NULL, PRIMARY KEY(order_id, parcel, seq)) STRICT;
    CREATE TABLE IF NOT EXISTS finished (order_id TEXT NOT NULL, parcel INTEGER NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY(order_id, parcel, seq)) STRICT;
    CREATE TABLE IF NOT EXISTS slips (order_id TEXT NOT NULL, parcel INTEGER NOT NULL, seq INTEGER NOT NULL, tracking TEXT NOT NULL, PRIMARY KEY(order_id, parcel, seq, tracking)) STRICT;
    CREATE TABLE IF NOT EXISTS packed (order_id TEXT NOT NULL, parcel INTEGER NOT NULL, seq INTEGER NOT NULL, steps TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(order_id, parcel)) STRICT;
    CREATE TABLE IF NOT EXISTS drafts (key TEXT PRIMARY KEY, tracking TEXT NOT NULL, recipient TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS undone_drafts (key TEXT NOT NULL, tracking TEXT NOT NULL, recipient TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, request INTEGER NOT NULL) STRICT;`);
  // 前の版の記録（1箱1件）は、1回目の出荷として写す。
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'confirmed'").get()) db.exec('INSERT OR IGNORE INTO confirmations SELECT order_id, parcel, 1, shipped_at, by FROM confirmed');
  const tx = (work) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = work(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  // 取り消しも含めた全部の記録。undone が null の行が、有効な出荷確定。
  const rows = () => db.prepare('SELECT c.*, u.request, u.reason, u.requested_by, u.requested_at, u.approved_by, u.approved_at FROM confirmations c LEFT JOIN undone u USING (order_id, parcel, seq) ORDER BY c.order_id, c.parcel, c.seq').all()
    .map((r) => ({ orderId: r.order_id, no: r.parcel, seq: r.seq, shippedAt: r.shipped_at, by: r.by,
      undone: r.request === null ? null : { request: r.request, reason: r.reason, requestedBy: r.requested_by, requestedAt: r.requested_at, approvedBy: r.approved_by, approvedAt: r.approved_at } }));
  const history = (orderId) => rows().filter((r) => r.orderId === orderId);
  const list = () => rows().filter((r) => !r.undone).map(({ undone, ...r }) => r);
  const isUndone = (orderId, no, seq) => Boolean(db.prepare('SELECT 1 FROM undone WHERE order_id = ? AND parcel = ? AND seq = ?').get(orderId, no, seq));
  // 在庫の側の記録の番号。出し直しは別の番号にして、もう一度減らす。
  const runOf = (no, seq) => (seq > 1 ? `box-${no}-r${seq}` : `box-${no}`);

  const asUser = (work) => { try { return work(); } catch (e) { throw e instanceof StockError ? new UserError(e.message, { need: e.need }) : e; } };
  // 今その箱を出せない理由。出せるなら空。画面と確定の両方が、これだけを見る。
  function stopReason(orderId, box) {
    if (!canShip) return '出荷してよいかの判定（受注の取り消し・決済）とつながっていないので、出荷を確定できません';
    const answer = canShip(orderId, box);
    if (answer !== true) return `この注文は出荷できません：${typeof answer === 'string' && answer ? answer : '出荷してよいか確かめられません'}`;
    if (!stock) return '';
    const view = enclosures.view(orderId);
    return stock.shipStop(orderId, { channel: view.channel, lines: view.boxes.find((b) => b.no === box)?.skus });
  }
  const boxOf = (orderId, no) => enclosures.view(orderId).boxes.find((b) => b.no === no);

  // 旧伝票：発送を取り消した時の伝票番号。消さずに残し、どの注文のどの箱でも二度と使わない。
  // tracking が空の行は、番号の記録がない（番号を記録しない前の版で確定した）取り消し。
  const oldSlips = () => db.prepare("SELECT u.order_id AS orderId, u.parcel AS no, u.seq, COALESCE(s.tracking, '') AS tracking FROM undone u LEFT JOIN slips s USING (order_id, parcel, seq) ORDER BY u.rowid").all().map((r) => ({ ...r }));
  const isOld = (tracking) => oldSlips().some((s) => s.tracking === tracking);
  const addSlip = (orderId, no, seq, tracking) => db.prepare('INSERT OR IGNORE INTO slips VALUES (?,?,?,?)').run(orderId, no, seq, tracking);
  // その回の発送で使った伝票番号。
  const slipsOf = (orderId, no, seq) => db.prepare('SELECT tracking FROM slips WHERE order_id = ? AND parcel = ? AND seq = ? ORDER BY rowid').all(orderId, no, seq).map((r) => r.tracking);
  // その番号で、もう発送したほかの箱があるか。
  const usedBy = (tracking, orderId, no) => db.prepare('SELECT * FROM slips WHERE tracking = ? AND NOT (order_id = ? AND parcel = ?)').all(tracking, orderId, no)
    .some((r) => { const b = boxOf(r.order_id, r.parcel); return Boolean(b?.shipped && b.seq === r.seq); });

  // 箱チェック完了（発送準備完了）の記録。在庫も発送の状態も動かない。
  function pack(orderId, { box, checked = [], by } = {}) {
    if (!Number.isInteger(box)) throw new UserError('どの箱かを指定してください');
    if (!by) throw new UserError('担当者の名前を入れてください');
    const { ok, missing } = enclosures.check(orderId, { box, checked });
    if (!ok) throw new Blocked(missing, '箱チェックが終わっていない');
    const { seq, shipped } = boxOf(orderId, box);
    if (shipped) throw new UserError('この箱は出荷済みです');
    db.prepare('INSERT OR REPLACE INTO packed VALUES (?,?,?,?,?,?)').run(orderId, box, seq, JSON.stringify(checked), by, now().toISOString());
  }
  // valid が false なら、チェックの後で中身が変わったか、出荷が取り消された（seq が今の箱と違う）。
  function packed(orderId, box) {
    const row = db.prepare('SELECT * FROM packed WHERE order_id = ? AND parcel = ?').get(orderId, box);
    if (!row) return null;
    const checked = JSON.parse(row.steps);
    return { by: row.by, at: row.at, seq: row.seq, checked, valid: enclosures.check(orderId, { box, checked }).ok };
  }

  // tracking はその箱の伝票番号。まだ出していない箱には必ず要る。旧伝票の番号と、ほかの箱で使った番号は断る。
  // checked はチェック済みの工程 id。seq を渡すと、今の箱の回数と違う時（取り消す前の画面から届いた時）は断る。途中で止まっても、同じ操作をもう一度すれば続きからになる。
  function confirm(orderId, { box, seq: asked, tracking, checked = [], by, yamatoReceived } = {}) {
    if (!Number.isInteger(box)) throw new UserError('どの箱かを指定してください');
    if (!by) throw new UserError('担当者の名前を入れてください');
    if (yamatoReceived !== true) throw new UserError('ヤマトの読み取りと半券の受け取りを確かめてから押してください');
    if (asked !== undefined && asked !== boxOf(orderId, box)?.seq) throw new UserError('前の出荷の画面です。開き直してください');
    // もう出した箱は判定し直さない（途中で止まった確定の続きを、残さず記録するため）。
    const stop = boxOf(orderId, box)?.shipped ? '' : stopReason(orderId, box);
    if (stop) throw new UserError(stop);
    const target = boxOf(orderId, box);
    if (target?.shipped) {
      // 番号が残る前に止まった箱は、続きの時に残す。
      if (/^\d{12}$/.test(tracking) && !slipsOf(orderId, box, target.seq).length && !isOld(tracking)) addSlip(orderId, box, target.seq, tracking);
    } else if (target) {
      if (tracking === undefined) throw new UserError('伝票番号がまだ入っていません');
      if (!/^\d{12}$/.test(tracking)) throw new UserError('伝票番号を確認してください');
      if (isOld(tracking)) throw new UserError('旧伝票の番号です。新しい送り状の番号を入れてください');
      if (usedBy(tracking, orderId, box)) throw new UserError('この伝票番号は、ほかの箱でもう使っています');
      db.prepare('DELETE FROM slips WHERE order_id = ? AND parcel = ? AND seq = ?').run(orderId, box, target.seq);
      addSlip(orderId, box, target.seq, tracking);
    }
    const { seq } = enclosures.shipConfirmed(orderId, { box, checked }); // チェック不足と、取り消しの途中はここで止まる。出荷済みなら何もしない
    const added = db.prepare('INSERT OR IGNORE INTO confirmations VALUES (?,?,?,?,?)').run(orderId, box, seq, now().toISOString(), by).changes === 1;
    if (isUndone(orderId, box, seq)) throw new UserError('この出荷確定は取り消されています。箱をチェックし直してください');
    // 制作しない完成品・梱包箱は、この箱で出した分だけ減らす。名入れ材料は減らさない（制作の記録で減らす）。
    const view = enclosures.view(orderId);
    asUser(() => stock?.shipped(orderId, { run: runOf(box, seq), channel: view.channel, lines: view.boxes.find((b) => b.no === box).skus }));
    db.prepare('INSERT OR IGNORE INTO finished VALUES (?,?,?)').run(orderId, box, seq);
    return { added };
  }
  // 封入物・確定の記録・在庫の3つとも終わったか。出荷済みなのに false の箱は、confirm をもう一度呼ぶと続きをする。
  const isFinished = (orderId, no, seq) => Boolean(db.prepare('SELECT 1 FROM finished WHERE order_id = ? AND parcel = ? AND seq = ?').get(orderId, no, seq));

  // 出荷の取り消し。申請と承認は封入物の側（unship / decideUnship）にあり、承認された箱だけがここに来る。
  // u = { request, orderId, boxes: [{ no, seq }], reason, by, at, approvedBy, approvedAt, boxCounted }。途中で止まったら、同じ u でもう一度呼ばれる。
  const link = {
    // 始める前の確認。戻せない理由があれば投げて、何も変えない。
    check: (u) => asUser(() => {
      if (!stock) throw new UserError('在庫の部品とつながっていないので、出荷の取り消しは承認できません');
      if (!slipNumbers) throw new UserError('伝票番号の一覧とつながっていないので、出荷の取り消しは承認できません');
      for (const b of u.boxes) slipNumbers(u.orderId, b.no); // 読めなければ、ここで止める
      for (const b of u.boxes) stock.checkUnshipped(u.orderId, { run: runOf(b.no, b.seq), boxCounted: u.boxCounted });
    }),
    undo: (u) => asUser(() => u.boxes.map((b) => {
      const given = slipNumbers(u.orderId, b.no).map(String);
      tx(() => {
        // 確定の記録が書かれる前に止まっていた箱にも残す。遅れて届いた確定を有効にしないため。
        if (!db.prepare('INSERT OR IGNORE INTO undone VALUES (?,?,?,?,?,?,?,?,?)').run(u.orderId, b.no, b.seq, u.request, u.reason, u.by, u.at, u.approvedBy, u.approvedAt).changes) return;
        const draft = db.prepare('SELECT tracking FROM drafts WHERE key = ?').get(`shipped:${u.orderId}:${b.no}`)?.tracking.split(',') ?? [];
        for (const n of new Set([...draft, ...given])) if (n) addSlip(u.orderId, b.no, b.seq, n);
        for (const key of [`shipped:${u.orderId}:${b.no}`, `shipped:${u.orderId}:all`]) {
          db.prepare('INSERT INTO undone_drafts SELECT key, tracking, recipient, subject, body, ? FROM drafts WHERE key = ?').run(u.request, key);
          db.prepare('DELETE FROM drafts WHERE key = ?').run(key);
        }
      });
      return stock.unshipped(u.orderId, { run: runOf(b.no, b.seq), since: u.at, by: u.by, approvedBy: u.approvedBy, approvedAt: u.approvedAt, reason: u.reason, boxCounted: u.boxCounted }).note;
    }).filter(Boolean)),
  };

  // 有効な出荷確定がある便か。key は shipped:注文番号:箱の番号（まとめて1通なら all）。
  function isConfirmed(key) {
    const [, orderId, no] = /^shipped:(.+):(\d+|all)$/.exec(key) || [];
    const active = new Set(list().filter((r) => r.orderId === orderId).map((r) => String(r.no)));
    return no === 'all' ? enclosures.view(orderId).boxes.every((b) => active.has(String(b.no))) : active.has(no);
  }
  // 発送メールの下書き。同じ便は1通だけ残る。取り消した便の下書きは undone_drafts に移してあり、使わない。
  // 下書きの後で宛先か伝票番号が変わった便は、上書きせず changed に出して人が見る。
  function saveDrafts(ready) {
    const insert = db.prepare('INSERT OR IGNORE INTO drafts VALUES (?,?,?,?,?)');
    const find = db.prepare('SELECT tracking, recipient FROM drafts WHERE key = ?');
    const added = [];
    const changed = [];
    const gone = new Set(oldSlips().map((s) => s.tracking));
    const retired = []; // 旧伝票の番号。前の下書きも番号も使わない
    const wasUndone = db.prepare('SELECT 1 FROM undone_drafts WHERE key = ? AND tracking = ?');
    const unconfirmed = []; // 作った後で出荷が取り消された便。下書きにしない
    for (const { key, tracking, mail } of ready) {
      if (!isConfirmed(key)) { unconfirmed.push(key); continue; }
      if (wasUndone.get(key, tracking) || tracking.split(',').some((n) => gone.has(n))) { retired.push(key); continue; }
      if (insert.run(key, tracking, mail.to, mail.subject, mail.body).changes === 1) { added.push(key); continue; }
      const old = find.get(key);
      if (old.tracking !== tracking || old.recipient !== mail.to) changed.push(key);
    }
    return { added, changed, ...(retired.length && { retired }), ...(unconfirmed.length && { unconfirmed }) };
  }
  const drafts = () => db.prepare('SELECT * FROM drafts ORDER BY key').all().map((r) => ({ ...r }));

  const undoneDrafts = () => db.prepare('SELECT * FROM undone_drafts ORDER BY rowid').all().map((r) => ({ ...r }));

  const release = stock?.connectUndos(() => enclosures.openUndos().flatMap((u) => u.boxes.map((b) => ({ orderId: u.orderId, run: runOf(b.no, b.seq) }))));
  const disconnect = enclosures.connectShipping(link); // 途中で止まっていた取り消しがあれば、ここで続きをする
  return { pack, packed, oldSlips, slipsOf, usedBy, stopReason, isFinished, confirm, list, history, saveDrafts, drafts, undoneDrafts, close: () => { release?.(); disconnect(); db.close(); } };
}

module.exports = { createShipConfirm };

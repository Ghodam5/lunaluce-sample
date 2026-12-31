'use strict';
// 在庫管理：材料で数える／全店の数を計算して差し替え口に渡す／発注リスト／棚卸し。
// stock は棚にある数（注文の取り置き分を含む）。使える数 = stock - 取り置き。
const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const { createPermissions } = require('./permissions.cjs');

class UserError extends Error {
  constructor(message, more = {}) { super(message); Object.assign(this, more); }
}
const fail = (message) => { throw new UserError(message); };
const CHANNELS = { shop: '本店', rakuten: '楽天', yahoo: 'Yahoo!', amazon: 'Amazon' };
const int = (value, label, min = 0) => {
  const n = Number(value === '' || value == null ? min : value);
  if (!Number.isInteger(n) || n < min || n > 1e7) fail(`${label}は${min}以上の整数にしてください`);
  return n;
};
const text = (value, max, label, optional = false) => {
  const v = String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (!v && !optional) fail(`${label}を入力してください`);
  if (v.length > max) fail(`${label}は${max}文字までです`);
  return v;
};

// ledger(番号) は土台の台帳の商品名（無ければ null）。渡すと、台帳にある番号しか登録できない。
function createStock({ file, config, now = () => new Date(), ledger = null }) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS materials (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, food INTEGER NOT NULL, mode TEXT NOT NULL,
      stock INTEGER NOT NULL, reorder_point INTEGER NOT NULL, reorder_qty INTEGER NOT NULL, supplier TEXT NOT NULL, lead_days INTEGER NOT NULL, on_order INTEGER NOT NULL DEFAULT 0, at_ship INTEGER NOT NULL DEFAULT 0) STRICT;
    CREATE TABLE IF NOT EXISTS products (code TEXT PRIMARY KEY, name TEXT NOT NULL, parts TEXT NOT NULL, ratios TEXT NOT NULL DEFAULT '') STRICT;
    CREATE TABLE IF NOT EXISTS codes (channel TEXT NOT NULL, sku TEXT NOT NULL, product TEXT NOT NULL, PRIMARY KEY(channel, sku)) STRICT;
    CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, state TEXT NOT NULL, need TEXT NOT NULL, unknown TEXT NOT NULL, lines TEXT NOT NULL DEFAULT '{}', pressed INTEGER NOT NULL DEFAULT 0) STRICT;
    CREATE TABLE IF NOT EXISTS uses (order_id TEXT NOT NULL, run TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL, reason TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(order_id, run)) STRICT;
    CREATE TABLE IF NOT EXISTS ship_parts (order_id TEXT NOT NULL, run TEXT NOT NULL, parts TEXT NOT NULL, PRIMARY KEY(order_id, run)) STRICT;
    CREATE TABLE IF NOT EXISTS ship_undos (order_id TEXT NOT NULL, run TEXT NOT NULL, requested_by TEXT NOT NULL, approved_by TEXT NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL, note TEXT NOT NULL, PRIMARY KEY(order_id, run)) STRICT;
    CREATE TABLE IF NOT EXISTS food (order_id TEXT NOT NULL, code TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY(order_id, code)) STRICT;
    CREATE TABLE IF NOT EXISTS food_alloc (order_id TEXT NOT NULL, code TEXT NOT NULL, material INTEGER NOT NULL, run TEXT NOT NULL, qty INTEGER NOT NULL, PRIMARY KEY(order_id, code, material, run)) STRICT;
    CREATE TABLE IF NOT EXISTS stock_counts (id INTEGER PRIMARY KEY AUTOINCREMENT, counted_at TEXT NOT NULL, by TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', decided_by TEXT NOT NULL DEFAULT '', decided_at TEXT NOT NULL DEFAULT '') STRICT;
    CREATE TABLE IF NOT EXISTS stock_count_lines (count_id INTEGER NOT NULL, material_id INTEGER NOT NULL, recorded INTEGER NOT NULL, counted INTEGER NOT NULL, PRIMARY KEY(count_id, material_id)) STRICT;
    CREATE TABLE IF NOT EXISTS receipts (id INTEGER PRIMARY KEY AUTOINCREMENT, run TEXT NOT NULL UNIQUE, material_id INTEGER NOT NULL, ordered INTEGER NOT NULL, extra INTEGER NOT NULL, reason TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL, status TEXT NOT NULL, decided_by TEXT NOT NULL DEFAULT '', decided_at TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '') STRICT;
    CREATE TABLE IF NOT EXISTS order_extras (id INTEGER PRIMARY KEY AUTOINCREMENT, run TEXT NOT NULL UNIQUE, material_id INTEGER NOT NULL, within INTEGER NOT NULL, extra INTEGER NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', decided_by TEXT NOT NULL DEFAULT '', decided_at TEXT NOT NULL DEFAULT '') STRICT;
    CREATE TABLE IF NOT EXISTS spoils (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT NOT NULL, run TEXT NOT NULL, detail TEXT NOT NULL, reason TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', decided_by TEXT NOT NULL DEFAULT '', decided_at TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', UNIQUE(order_id, run)) STRICT;
    CREATE TABLE IF NOT EXISTS counted (material_id INTEGER NOT NULL, at TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS corrections (id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, run TEXT NOT NULL, kind TEXT NOT NULL, before TEXT NOT NULL, after TEXT NOT NULL, reason TEXT NOT NULL,
      requested_by TEXT NOT NULL, requested_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', decided_by TEXT NOT NULL DEFAULT '', decided_at TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '') STRICT;
    CREATE TABLE IF NOT EXISTS moves (at TEXT NOT NULL, material_id INTEGER NOT NULL, change INTEGER NOT NULL, stock INTEGER NOT NULL, reason TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS sent (channel TEXT NOT NULL, sku TEXT NOT NULL, qty INTEGER NOT NULL, at TEXT NOT NULL, error TEXT NOT NULL DEFAULT '', PRIMARY KEY(channel, sku)) STRICT;
    CREATE TABLE IF NOT EXISTS imported (channel TEXT PRIMARY KEY, at TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS code_changes (id INTEGER PRIMARY KEY AUTOINCREMENT, channel TEXT NOT NULL, sku TEXT NOT NULL, before TEXT NOT NULL, after TEXT NOT NULL, reason TEXT NOT NULL,
      by TEXT NOT NULL, at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', decided_by TEXT NOT NULL DEFAULT '', decided_at TEXT NOT NULL DEFAULT '') STRICT;
    CREATE TABLE IF NOT EXISTS notes (key TEXT PRIMARY KEY, text TEXT NOT NULL) STRICT;`);
  const at = () => now().toISOString();
  const tx = (work) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = work(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  // --- 材料 ---
  const toMaterial = (r) => ({ id: r.id, code: r.code, name: r.name, food: Boolean(r.food), mode: r.mode, stock: r.stock, reorderPoint: r.reorder_point, reorderQty: r.reorder_qty, supplier: r.supplier, leadDays: r.lead_days, onOrder: r.on_order, atShip: Boolean(r.at_ship) });
  const material = (id) => toMaterial(db.prepare('SELECT * FROM materials WHERE id = ?').get(id) || fail('材料が見つかりません'));
  const byCode = (code) => { const r = db.prepare('SELECT * FROM materials WHERE code = ?').get(code); return r ? toMaterial(r) : null; };

  // role は OMS のログインから渡す。いつもの発注量（承認なしで発注できる数）を増やせるのは管理者だけ。
  // 新しい材料の最初の数は、棚卸しと同じ承認待ちにする。opening は導入時の一括登録だけ（画面と入口からは渡さない）。
  function saveMaterial(input, { role, by, opening } = {}) {
    const code = text(input.code, 64, '材料の番号');
    const before = byCode(code);
    const mode = input.mode === 'order' ? 'order' : 'keep'; // order＝取り寄せ（注文が来てから発注）
    const values = [text(input.name, 60, '材料の名前'), input.food ? 1 : 0, mode, int(input.reorderPoint, '発注する数の線'), int(input.reorderQty, 'いつもの発注量'), text(input.supplier, 60, '仕入れ先', true), int(input.leadDays, '届くまでの日数'), input.deduct === 'ship' ? 1 : 0]; // ship＝制作しない完成品・梱包箱（出荷確定で減らす）
    if (int(input.reorderQty, 'いつもの発注量') > (before?.reorderQty ?? 0) && role !== 'admin') fail('いつもの発注量を増やせるのは、スーパーユーザー（OMSの管理者）だけです');
    if (before) db.prepare('UPDATE materials SET name=?, food=?, mode=?, reorder_point=?, reorder_qty=?, supplier=?, lead_days=?, at_ship=? WHERE id=?').run(...values, before.id);
    else tx(() => {
      const first = int(input.stock, '今の数');
      const who = first && !opening ? text(by, 40, '担当者') : '';
      const id = Number(db.prepare('INSERT INTO materials(name, food, mode, reorder_point, reorder_qty, supplier, lead_days, at_ship, code, stock) VALUES (?,?,?,?,?,?,?,?,?,?)').run(...values, code, opening ? first : 0).lastInsertRowid);
      if (!who) return;
      const request = Number(db.prepare('INSERT INTO stock_counts(counted_at, by, reason) VALUES (?,?,?)').run(at(), who, '新しい材料の最初の数').lastInsertRowid);
      db.prepare('INSERT INTO stock_count_lines VALUES (?,?,?,?)').run(request, id, 0, first);
    });
    return byCode(code).id;
  }
  function move(id, change, reason) {
    db.prepare('UPDATE materials SET stock = stock + ? WHERE id = ?').run(change, id);
    db.prepare('INSERT INTO moves VALUES (?,?,?,?,?)').run(at(), id, change, material(id).stock, reason);
  }
  // 「発注した」ボタン。食品の取り寄せ材料なら、待っている明細を注文の古い順に発注済みにする。
  // 数が足りない分は、どの明細を頼んだか分からないので「分からない」にして、取り消し時にスタッフが確かめる。
  // run はボタン1回の番号。同じ画面の押し直しは数えない。
  // いつもの発注量（取り寄せは注文で足りない数も）までは、そのまま発注中にする。超える分はスーパーユーザーの承認まで数えない。
  function bookOrder(m, n, runId, by) {
    const added = db.prepare("INSERT OR IGNORE INTO uses VALUES (?,?,'order',?,'',?,?)").run(`material:${m.id}`, runId, JSON.stringify({ material: m.code, quantity: n }), by, at());
    if (!added.changes) return false;
    db.prepare('UPDATE materials SET on_order = on_order + ? WHERE id = ?').run(n, m.id);
    if (m.food && m.mode === 'order') markOrdered(m, n, runId);
    return true;
  }
  const ordered = (id, qty, run = '', by = '') => tx(() => {
    const n = int(qty, '発注した数', 1);
    const m = material(id);
    const runId = String(run || randomUUID());
    const who = text(by, 40, '担当者', true);
    if (db.prepare('SELECT 1 FROM uses WHERE order_id = ? AND run = ?').get(`material:${m.id}`, runId) || db.prepare('SELECT 1 FROM order_extras WHERE run = ?').get(runId)) return false;
    const short = m.mode === 'order' ? (reservedMap()[m.id] || 0) - m.stock - m.onOrder : 0;
    const within = Math.min(n, Math.max(0, short, m.reorderQty - m.onOrder));
    if (within) bookOrder(m, within, runId, who);
    if (n > within) db.prepare('INSERT INTO order_extras(run, material_id, within, extra, by, at) VALUES (?,?,?,?,?,?)').run(runId, m.id, within, n - within, who, at());
    return true;
  });
  // スーパーユーザー＝OMSに「管理者」でログインした人。by と role は OMS のログインから渡す。
  function superOnly(row, by, role, approve, what) {
    if (!by) fail('ログインが必要です');
    // 取り下げは本人もできる。
    if (!(!approve && row.by === by) && role !== 'admin') fail(`${what}を承認できるのは、スーパーユーザー（OMSの管理者）だけです`);
  }
  function decideOrder(id, { by, role, approve } = {}) {
    return tx(() => {
      const r = db.prepare('SELECT * FROM order_extras WHERE id = ?').get(Number(id)) || fail('発注の申請がありません');
      superOnly(r, by, role, approve, 'いつもより多い発注');
      if (r.status !== 'pending') return false;
      if (approve && r.by === by) fail('自分が入れた発注は承認できません。別のスーパーユーザーの承認まで保留です');
      if (approve) bookOrder(material(r.material_id), r.extra, `extra-${r.id}`, r.by);
      db.prepare('UPDATE order_extras SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?').run(approve ? 'approved' : 'rejected', by, at(), r.id);
      return true;
    });
  }
  const orderExtras = () => db.prepare('SELECT r.*, m.code, m.name FROM order_extras r JOIN materials m ON m.id = r.material_id ORDER BY r.id DESC').all().map((r) => ({
    id: r.id, code: r.code, name: r.name, within: r.within, extra: r.extra, by: r.by, at: r.at, status: r.status, decidedBy: r.decided_by, decidedAt: r.decided_at,
  }));
  const allocated = (orderId, code, materialId) => db.prepare('SELECT COALESCE(SUM(qty), 0) AS n FROM food_alloc WHERE order_id = ? AND code = ? AND material = ?').get(orderId, code, materialId).n;
  // その明細の発注で、この材料がまだ足りない数。
  function lacking(row, code, quantity, part) {
    const done = counts(row.id, part.material.atShip ? 'ship' : 'made')[code] || 0;
    return part.per * (quantity - done) - allocated(row.id, code, part.material.id);
  }
  function markOrdered(m, qty, run) {
    let left = qty;
    for (const row of db.prepare("SELECT * FROM orders WHERE state <> 'cancelled' AND lines <> '{}' ORDER BY rowid").all()) {
      for (const [code, quantity] of activeLines(row)) {
        const part = partsOf(code).find((p) => p.material.id === m.id);
        if (!part || statusOf(row.id, code) === 'ordered') continue;
        // 前の発注で一部を頼んだ分は、残りだけを足す。
        const want = lacking(row, code, quantity, part);
        const take = Math.min(left, Math.max(0, want));
        if (want > 0 && !take) continue;
        left -= take;
        if (take) db.prepare('INSERT INTO food_alloc VALUES (?,?,?,?,?) ON CONFLICT(order_id, code, material, run) DO UPDATE SET qty = qty + excluded.qty').run(row.id, code, m.id, run, take);
        setStatus(row.id, code, take >= want ? 'ordered' : 'unknown');
      }
    }
  }
  // 入荷。発注中の数まではそのまま棚に足す。超える分（発注なしを含む）は、承認されるまで棚の数を変えない。
  // run は入荷1回の番号。同じ画面の押し直しは数えない。
  function receive(id, qty, { by, run, reason } = {}) {
    const who = text(by, 40, '担当者');
    const why = text(reason, 100, '理由', true);
    return tx(() => {
      if (!permissions.can(who, 'stock.receive')) fail('入荷の権限がありません');
      const n = int(qty, '届いた数', 1);
      const m = material(id);
      const runId = String(run || randomUUID());
      const old = db.prepare('SELECT * FROM receipts WHERE run = ?').get(runId);
      if (old) {
        if (old.material_id !== m.id || old.ordered + old.extra !== n) fail('同じ入荷の番号で、違う内容は保存できません。画面を開き直してください');
        return { added: 0, waiting: 0 };
      }
      const within = Math.min(n, m.onOrder);
      const extra = n - within;
      db.prepare('INSERT INTO receipts(run, material_id, ordered, extra, reason, by, at, status) VALUES (?,?,?,?,?,?,?,?)').run(runId, m.id, within, extra, why, who, at(), extra ? 'pending' : 'done');
      if (within) {
        move(m.id, within, `入荷（${who}）`);
        db.prepare('UPDATE materials SET on_order = on_order - ? WHERE id = ?').run(within, m.id);
      }
      return { added: within, waiting: extra };
    });
  }
  function decideReceipt(id, { by, role, approve } = {}) {
    return tx(() => {
      const r = db.prepare('SELECT * FROM receipts WHERE id = ?').get(Number(id)) || fail('入荷の申請がありません');
      superOnly(r, by, role, approve, '発注外の入荷');
      if (r.status !== 'pending') return false;
      if (approve && r.by === by) fail('自分が入れた入荷は承認できません。別のスーパーユーザーの承認まで保留です');
      let note = '';
      if (approve) {
        const m = material(r.material_id);
        // 入荷の後に数えた棚卸しには、届いた品も入っている。先にそちらを決めないと二重に足す。
        if (db.prepare("SELECT 1 FROM stock_count_lines l JOIN stock_counts c ON c.id = l.count_id WHERE l.material_id = ? AND c.status = 'pending' AND c.counted_at >= ?").get(m.id, r.at)) fail(`${m.name}は、承認待ちの棚卸しがあります。先に棚卸しを承認か却下してください`);
        if (db.prepare("SELECT 1 FROM order_extras WHERE material_id = ? AND status = 'pending' AND at <= ?").get(m.id, r.at)) fail(`${m.name}は、承認待ちの発注があります。先に発注を承認か却下してください`);
        // この品の発注が届いた後に承認されていたら、その分は発注中から引く。
        if (db.prepare("SELECT 1 FROM order_extras WHERE material_id = ? AND status = 'approved' AND at <= ? AND decided_at >= ?").get(m.id, r.at, r.at)) db.prepare('UPDATE materials SET on_order = MAX(0, on_order - ?) WHERE id = ?').run(r.extra, m.id);
        note = adjustShelf(m.id, r.extra, r.at, `入荷・発注外（入れた人 ${r.by}・承認 ${by}）`);
      }
      db.prepare('UPDATE receipts SET status = ?, decided_by = ?, decided_at = ?, note = ? WHERE id = ?').run(approve ? 'approved' : 'rejected', by, at(), note, r.id);
      return true;
    });
  }
  const receipts = () => db.prepare('SELECT r.*, m.code, m.name FROM receipts r JOIN materials m ON m.id = r.material_id ORDER BY r.id DESC').all().map((r) => ({
    id: r.id, code: r.code, name: r.name, ordered: r.ordered, extra: r.extra, reason: r.reason, by: r.by, at: r.at, status: r.status, decidedBy: r.decided_by, decidedAt: r.decided_at, note: r.note,
  }));
  // 出荷の取り消しを待っている箱に入っている物は、取り消しが承認か却下されるまで棚卸しを止める。
  // undos() は { orderId, run } の一覧を返す。createShipConfirm がつなぐ。外す関数を返す。
  let undos = null;
  function connectUndos(list) {
    undos = list;
    return () => { if (undos === list) undos = null; };
  }
  function countable(ids) {
    for (const u of undos?.() ?? []) {
      const saved = db.prepare('SELECT parts FROM ship_parts WHERE order_id = ? AND run = ?').get(String(u.orderId), `ship:${u.run}`);
      const hit = saved && JSON.parse(saved.parts).find(([id, qty]) => qty && ids.includes(id));
      if (hit) fail(`${material(hit[0]).name}は、出荷の取り消しを待っている箱（${u.orderId}）に入っています。取り消しが承認か却下されてから、数え直してください`);
    }
  }
  // 棚卸し：数えた結果を出して承認に回す。出しただけでは棚の数は変わらない。
  function submitCount(counts, { reason, by } = {}) {
    const who = text(by, 40, '担当者');
    const why = text(reason, 100, '理由');
    return tx(() => {
      if (!permissions.can(who, 'stock.count')) fail('棚卸しの権限がありません');
      const lines = [];
      for (const [id, actual] of Object.entries(counts)) {
        if (actual === '' || actual == null) continue; // 数えていない物は触らない
        const m = material(Number(id));
        if (db.prepare("SELECT 1 FROM stock_count_lines l JOIN stock_counts c ON c.id = l.count_id WHERE l.material_id = ? AND c.status = 'pending'").get(m.id)) fail(`${m.name}は、承認待ちの棚卸しがあります`);
        lines.push([m.id, m.stock, int(actual, '数えた数')]);
      }
      if (!lines.length) fail('数えた数を入れてください');
      countable(lines.map(([m]) => m));
      const id = Number(db.prepare('INSERT INTO stock_counts(counted_at, by, reason) VALUES (?,?,?)').run(at(), who, why).lastInsertRowid);
      for (const line of lines) db.prepare('INSERT INTO stock_count_lines VALUES (?,?,?,?)').run(id, ...line);
      return id;
    });
  }
  // 承認で棚の数が変わる。数えた後の入荷や制作は残るように、数えた時の差だけを足し引きする。
  function decideCount(id, { by, role, approve } = {}) {
    return tx(() => {
      if (!by || role !== 'admin') fail('棚卸しを承認できるのは、スーパーユーザー（OMSの管理者）だけです');
      const c = db.prepare('SELECT * FROM stock_counts WHERE id = ?').get(Number(id)) || fail('棚卸しの申請がありません');
      if (c.status !== 'pending') return false;
      if (approve && c.by === by) fail('自分が数えた結果は承認できません。別のスーパーユーザーの承認まで保留です');
      if (approve) {
        const counted = db.prepare('SELECT * FROM stock_count_lines WHERE count_id = ?').all(c.id);
        countable(counted.map((l) => l.material_id));
        for (const l of counted) {
          const m = material(l.material_id);
          if (db.prepare("SELECT 1 FROM moves WHERE material_id = ? AND at >= ? AND reason LIKE '訂正%'").get(m.id, c.counted_at)) fail(`${m.name}は、数えた後に訂正が確定しています。却下して数え直してください`);
          const diff = l.counted - l.recorded;
          if (m.stock + diff < 0) fail(`${m.name}の棚の数がマイナスになります。却下して数え直してください`);
          if (diff) move(m.id, diff, `棚卸し（数えた人 ${c.by}・承認 ${by}）：${c.reason}`);
          db.prepare('INSERT INTO counted VALUES (?, ?)').run(m.id, c.counted_at); // 訂正で棚の数を二重に直さないための印
        }
      }
      db.prepare('UPDATE stock_counts SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?').run(approve ? 'approved' : 'rejected', by, at(), c.id);
      return true;
    });
  }
  const countRequests = () => db.prepare('SELECT * FROM stock_counts ORDER BY id DESC').all().map((c) => ({
    id: c.id, by: c.by, countedAt: c.counted_at, reason: c.reason, status: c.status, decidedBy: c.decided_by, decidedAt: c.decided_at,
    lines: db.prepare('SELECT l.recorded, l.counted, m.code, m.name, m.stock FROM stock_count_lines l JOIN materials m ON m.id = l.material_id WHERE l.count_id = ? ORDER BY m.code').all(c.id),
  }));

  // --- 商品と、お店ごとのコード ---
  const product = (code) => {
    const r = db.prepare('SELECT * FROM products WHERE code = ?').get(code);
    return r && { code: r.code, name: r.name, parts: JSON.parse(r.parts), ratios: r.ratios ? JSON.parse(r.ratios) : null };
  };
  const products = () => db.prepare('SELECT code FROM products ORDER BY code').all().map((r) => product(r.code));

  // 商品1つに要る材料。セット商品は中の商品まで開く。
  function needOf(code, qty = 1, seen = [], out = {}) {
    if (seen.includes(code)) fail('セットの中身が自分自身を含んでいます');
    const p = product(code) || fail(`商品 ${code} がありません`);
    for (const part of p.parts) {
      if (part.product) needOf(part.product, qty * part.qty, [...seen, code], out);
      else {
        const m = byCode(part.material) || fail(`材料 ${part.material} がありません`);
        out[m.id] = (out[m.id] || 0) + qty * part.qty;
      }
    }
    return out;
  }
  function saveProduct({ code, name, parts }) {
    const id = text(code, 64, '商品番号');
    if (ledger) name = ledger(id) || fail(`商品番号 ${id} は台帳にありません`);
    const list = (parts || []).map((p) => {
      const qty = int(p.qty, '使う数', 1);
      return p.product ? { product: String(p.product), qty } : { material: text(p.material, 64, '材料の番号'), qty };
    });
    tx(() => {
      db.prepare('INSERT INTO products(code, name, parts) VALUES (?,?,?) ON CONFLICT(code) DO UPDATE SET name=excluded.name, parts=excluded.parts').run(id, text(name, 80, '商品名'), JSON.stringify(list));
      needOf(id); // 無い材料・ぐるぐる回るセットはここで取り消す
      // 台帳の番号は本店（Welcart）のSKUと同じ。
      db.prepare("INSERT OR IGNORE INTO codes VALUES ('shop', ?, ?)").run(id, id);
    });
  }
  // お店のコードを商品につなぐ。もう別の商品につながっているコードは、ここでは変えない（requestCodeChange へ）。
  function mapCode(channel, sku, code) {
    if (!CHANNELS[channel]) fail('お店を選んでください');
    if (!product(code)) fail('商品番号がありません');
    const key = text(sku, 100, 'お店の商品コード');
    tx(() => {
      const old = codeOf(channel, key);
      if (old && old !== code) fail(`${CHANNELS[channel]}の「${key}」は、もう商品 ${old} につながっています。変えるには、理由を入れて申請してください`);
      if (!old) db.prepare('INSERT INTO codes VALUES (?,?,?)').run(channel, key, code);
    });
  }
  // つなぎ先の変更。申請した人とは別の管理者が承認するまで変わらない。
  function requestCodeChange({ channel, sku, product: code, reason, by } = {}) {
    if (!CHANNELS[channel]) fail('お店を選んでください');
    if (!product(code)) fail('商品番号がありません');
    const key = text(sku, 100, 'お店の商品コード');
    const why = text(reason, 100, '変える理由');
    const who = text(by, 40, '担当者');
    return tx(() => {
      const old = codeOf(channel, key) || fail('まだどの商品にもつながっていないコードです');
      if (old === code) fail('もうその商品につながっています');
      if (db.prepare("SELECT 1 FROM code_changes WHERE channel = ? AND sku = ? AND status = 'pending'").get(channel, key)) fail('このコードは、承認待ちの変更があります');
      return Number(db.prepare('INSERT INTO code_changes(channel, sku, before, after, reason, by, at) VALUES (?,?,?,?,?,?,?)').run(channel, key, old, code, why, who, at()).lastInsertRowid);
    });
  }
  function decideCodeChange(id, { by, role, approve } = {}) {
    return tx(() => {
      const c = db.prepare('SELECT * FROM code_changes WHERE id = ?').get(Number(id)) || fail('変更の申請がありません');
      if (!by) fail('ログインが必要です');
      if (!(!approve && c.by === by) && role !== 'admin') fail('お店のコードの変更を承認できるのは、スーパーユーザー（OMSの管理者）だけです');
      if (c.status !== 'pending') return false;
      if (approve && c.by === by) fail('自分が申請した変更は承認できません。別のスーパーユーザーの承認まで保留です');
      if (approve) {
        if (codeOf(c.channel, c.sku) !== c.before) fail('申請の後につなぎ先が変わっています。却下して、申請し直してください');
        db.prepare('UPDATE codes SET product = ? WHERE channel = ? AND sku = ?').run(c.after, c.channel, c.sku);
        // 前のつなぎ先で取り置いた注文は、取り込み直すまで前の商品のまま。取り込み直すと、この知らせは消える（order）。
        for (const o of db.prepare("SELECT id, lines FROM orders WHERE state = 'reserved'").all()) {
          if (JSON.parse(o.lines)[c.before]) note(`recode:${o.id}`, `お店のコードを変えたので、注文を取り込み直してください：${o.id}（${CHANNELS[c.channel]}の「${c.sku}」）`);
        }
      }
      db.prepare('UPDATE code_changes SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?').run(approve ? 'approved' : 'rejected', by, at(), c.id);
      return true;
    });
  }
  const codeChanges = () => db.prepare('SELECT * FROM code_changes ORDER BY id DESC').all().map((c) => ({
    id: c.id, channel: c.channel, sku: c.sku, before: c.before, after: c.after, reason: c.reason, by: c.by, at: c.at, status: c.status, decidedBy: c.decided_by, decidedAt: c.decided_at,
  }));
  // 今この注文を出荷すると、在庫を正しく減らせない理由。なければ空。channel と lines は、これから出す箱の今の中身。
  function shipStop(id, { channel, lines = [] } = {}) {
    const row = orderRow(String(id));
    if (!row) return '在庫に取り込まれていない注文です。取り込んでから確定してください';
    const left = lines.filter((l) => !product(codeOf(channel, l.sku) ?? '')?.parts.length).map((l) => `${CHANNELS[channel] ?? channel}の「${l.sku}」`);
    const unknown = [...new Set([...JSON.parse(row.unknown), ...left])];
    if (unknown.length) return `商品の対応が分からない明細があります（${unknown.join('、')}）。対応を登録し、注文を取り込み直してから確定してください`;
    return needsReimport(id) ? 'お店のコードを変えた後、まだ取り込み直していない注文です。取り込み直してから確定してください' : '';
  }
  const needsReimport = (id) => Boolean(db.prepare('SELECT 1 FROM notes WHERE key = ?').get(`recode:${id}`));
  const codes = () => db.prepare('SELECT channel, sku, product FROM codes ORDER BY product, channel, sku').all();
  // 全部空欄なら分けない（全店が同じ数）。入れるときは合計100%まで。
  function setRatios(code, ratios) {
    if (!product(code)) fail('商品番号がありません');
    const filled = Object.entries(ratios).filter(([k, v]) => CHANNELS[k] && String(v).trim() !== '');
    const value = filled.length ? Object.fromEntries(Object.keys(CHANNELS).map((k) => [k, int(ratios[k], '割合')])) : null;
    if (value && Object.values(value).reduce((a, b) => a + b, 0) > 100) fail('割合の合計は100までです');
    db.prepare('UPDATE products SET ratios = ? WHERE code = ?').run(value ? JSON.stringify(value) : '', code);
  }

  // --- 注文：取り置き → 制作の記録・出荷確定で減らす ／ キャンセル ---
  // 名入れ材料は制作数と失敗の記録で、制作しない完成品・梱包箱は出荷確定で、出した分だけ減らす。
  const orderRow = (id) => db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  const reservedMap = () => {
    const out = {};
    for (const row of db.prepare('SELECT need FROM orders').all()) {
      for (const [id, n] of Object.entries(JSON.parse(row.need))) out[id] = (out[id] || 0) + n;
    }
    return out;
  };
  const note = (key, value) => db.prepare('INSERT INTO notes VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET text = excluded.text').run(key, value);

  const approved = (owner, run) => db.prepare("SELECT after FROM corrections WHERE owner = ? AND run = ? AND status = 'approved' ORDER BY decided_at DESC, id DESC LIMIT 1").get(owner, run);
  const effective = (r) => JSON.parse(approved(r.order_id, r.run)?.after ?? r.detail);
  const records = (orderId) => db.prepare('SELECT * FROM uses WHERE order_id = ? ORDER BY at, rowid').all(orderId)
    .map((r) => ({ run: r.run, kind: r.kind, ...effective(r), corrected: Boolean(approved(r.order_id, r.run)), reason: r.reason, by: r.by, at: r.at }));
  const shipUndo = (orderId, run) => db.prepare('SELECT * FROM ship_undos WHERE order_id = ? AND run = ?').get(orderId, run);
  // 記録した数（商品番号ごと）。kind は 'made'（制作）か 'ship'（出荷確定）。失敗と、取り消した出荷は入れない。
  const counts = (orderId, kind) => {
    const out = {};
    for (const r of records(orderId).filter((x) => x.kind === kind && !(kind === 'ship' && shipUndo(orderId, x.run)))) {
      for (const [code, n] of Object.entries(r.products)) out[code] = (out[code] || 0) + n;
    }
    return out;
  };
  const partsOf = (code) => Object.entries(needOf(code)).map(([id, per]) => ({ material: material(Number(id)), per }));
  const isFood = (code) => partsOf(code).some((p) => p.material.food);
  const isMade = (code) => partsOf(code).some((p) => !p.material.atShip);
  // 食品の明細ごとの仕入れ先への発注。記録がなければ未発注。
  const PURCHASE = { none: '未発注', ordering: '発注中', ordered: '発注済み', failed: '発注失敗', unknown: '発注したか分からない' };
  const statusOf = (orderId, code) => db.prepare('SELECT status FROM food WHERE order_id = ? AND code = ?').get(orderId, code)?.status;
  const setStatus = (orderId, code, status) => db.prepare('INSERT INTO food VALUES (?,?,?) ON CONFLICT(order_id, code) DO UPDATE SET status = excluded.status').run(orderId, code, status);
  // まだ生きている明細。取り消した注文は、仕入れ先への発注が「未発注」でない食品だけが残る。
  const activeLines = (row) => Object.entries(JSON.parse(row.lines)).filter(([code]) => row.state !== 'cancelled' || (isFood(code) && statusOf(row.id, code) !== 'none'));
  // 取り置きと状態を、注文の数と記録から計算し直す。
  function recompute(key) {
    const row = orderRow(key);
    const made = counts(key, 'made');
    const out = counts(key, 'ship');
    const need = {};
    for (const [code, quantity] of activeLines(row)) {
      for (const { material: m, per } of partsOf(code)) {
        const left = quantity - ((m.atShip ? out : made)[code] || 0);
        if (left > 0) need[m.id] = (need[m.id] || 0) + per * left;
      }
    }
    const done = row.lines !== '{}' && !Object.keys(need).length;
    const state = row.state === 'cancelled' ? 'cancelled' : done ? 'used' : 'reserved';
    db.prepare('UPDATE orders SET need = ?, state = ? WHERE id = ?').run(JSON.stringify(need), state, key);
    return state;
  }

  const codeOf = (channel, sku) => db.prepare('SELECT product FROM codes WHERE channel = ? AND sku = ?').get(channel, String(sku))?.product;
  // 注文を受けた時点で取り置く（仕入れ先への発注とは別）。何度取り込んでも、記録した分は戻らない。
  function order({ id, channel, lines }) {
    const key = text(id, 64, '注文番号');
    if (!CHANNELS[channel]) fail('お店が分かりません');
    const ordered = {};
    const unknown = [];
    for (const line of lines || []) {
      const qty = int(line.quantity, '数', 1);
      const code = codeOf(channel, line.sku);
      if (!code || !product(code).parts.length) unknown.push(`${CHANNELS[channel]}の「${line.sku}」`);
      else ordered[code] = (ordered[code] || 0) + qty;
    }
    return tx(() => {
      const before = orderRow(key);
      if (before?.state === 'cancelled') return { state: 'cancelled', unknown };
      // 仕入れ先へ発注した（かもしれない）食品は、注文の変更で減っても自動では減らさない。
      for (const [code, n] of Object.entries(before ? JSON.parse(before.lines) : {})) {
        if (isFood(code) && (statusOf(key, code) || 'none') !== 'none' && n > (ordered[code] || 0)) {
          ordered[code] = n;
          note(`foodchange:${key}:${code}`, `スタッフ確認：${key} ${product(code).name}の数が減る変更（仕入れ先への発注：${PURCHASE[statusOf(key, code)]}）`);
        }
      }
      db.prepare("INSERT INTO orders(id, state, need, unknown, lines) VALUES (?, 'reserved', '{}', ?, ?) ON CONFLICT(id) DO UPDATE SET unknown=excluded.unknown, lines=excluded.lines")
        .run(key, JSON.stringify(unknown), JSON.stringify(ordered));
      db.prepare('DELETE FROM notes WHERE key = ?').run(`recode:${key}`);
      return { state: recompute(key), unknown };
    });
  }

  // run は記録1回ごとの番号。同じ中身の保存し直しは数えず、中身が違えば受けない。
  function record(orderId, run, kind, detail, reason, by, apply) {
    const key = text(orderId, 64, '注文番号');
    const runId = text(run, 64, '記録の番号');
    const who = text(by, 40, '担当者', true);
    return tx(() => {
      if (kind === 'ship' && shipUndo(key, runId)) return false; // 取り消した出荷の続きが遅れて届いても、減らさない
      const old = db.prepare('SELECT kind, detail, reason FROM uses WHERE order_id = ? AND run = ?').get(key, runId);
      if (old) {
        if (old.kind === kind && old.detail === JSON.stringify(detail) && old.reason === reason) return false;
        fail('同じ記録の番号で、違う内容は保存できません。画面を開き直してください');
      }
      const row = orderRow(key) || fail('取り置きのある注文ではありません');
      db.prepare('INSERT INTO uses VALUES (?,?,?,?,?,?,?)').run(key, runId, kind, JSON.stringify(detail), reason, who, at());
      apply(row, key);
      recompute(key);
      return true;
    });
  }
  // 数を足して、注文より多くないかを見て、そのときに減る材料（atShip かどうか）を減らす。減らした [材料, 数] を返す。
  function consume(row, key, kind, products, atShip, reason) {
    const ordered = JSON.parse(row.lines);
    const total = counts(key, kind); // 今回の分を含む
    const moved = [];
    for (const [code, quantity] of Object.entries(products)) {
      if (!ordered[code]) fail(`この注文にない商品です：${code}`);
      if (total[code] > ordered[code]) fail(kind === 'made' ? '注文の数より多くなっています。作り直しで壊した分は、失敗として記録してください' : '注文の数より多く出荷しようとしています');
      for (const { material: m, per } of partsOf(code)) if (m.atShip === atShip) {
        move(m.id, -per * quantity, reason);
        moved.push([m.id, per * quantity]);
      }
    }
    return moved;
  }
  const tally = (lines, label) => {
    const products = {};
    for (const line of lines || []) products[String(line.code)] = (products[String(line.code)] || 0) + int(line.quantity, label, 1);
    return products;
  };
  // 作った数の記録。lines は今回作った商品と数 [{ code: 商品番号, quantity }]。
  function use(id, { run, lines, by } = {}) {
    const products = tally(lines, '作った数');
    if (!Object.keys(products).length) fail('作った数を入れてください');
    return record(id, run, 'made', { products }, '', by, (row, key) => {
      if (row.state === 'cancelled' && !Object.keys(products).every((c) => activeLines(row).some(([code]) => code === c))) fail('キャンセルした注文です');
      consume(row, key, 'made', products, false, `制作 ${key}`);
    });
  }
  // 出荷確定した便の分。lines はその箱の商品と数 [{ sku, quantity }]。run は便ごと（例 box-1）。
  function shipped(id, { run, channel, lines } = {}) {
    const key = String(id);
    if (!orderRow(key)) { note(`noorder:${key}`, `在庫に取り置きのない注文を出荷しました：${key}（在庫は減らしていません）`); return false; }
    const found = [];
    for (const line of lines || []) {
      const code = codeOf(channel, line.sku);
      if (code) found.push({ code, quantity: line.quantity });
      else note(`nosku:${key}:${line.sku}`, `対応表にない商品を出荷しました：${key}「${line.sku}」（在庫は減らしていません）`);
    }
    const products = tally(found, '出した数');
    return record(key, `ship:${run}`, 'ship', { products }, '', '', (row) => {
      if (row.state === 'cancelled' && !Object.keys(products).every((c) => activeLines(row).some(([code]) => code === c))) note(`cancelled:${key}`, `取り消した注文が出荷されています：${key}`);
      const moved = consume(row, key, 'ship', products, true, `出荷 ${key}`);
      db.prepare('INSERT INTO ship_parts VALUES (?,?,?)').run(key, `ship:${run}`, JSON.stringify(moved)); // 取り消しで戻す数
    });
  }
  // 出荷確定した便の取り消し。戻すのは、その便を出した時に減らした完成品・梱包箱だけ（制作で使った材料と失敗の分は戻さない）。
  // 申請と承認は ../enclosure の unship / decideUnship、呼ぶのは ../shipconfirm。since は申請の時刻。
  // 出荷の後に棚卸しをした物は、数に箱の中身を入れたかどうかで戻す数が変わる。boxCounted は、承認する人の答え（true=中身も数えた、false=数えていない）。
  function shippedParts(key, runId) {
    const used = db.prepare('SELECT at FROM uses WHERE order_id = ? AND run = ?').get(key, runId);
    if (!used) return []; // 在庫を減らす前に止まっていた便
    const saved = db.prepare('SELECT parts FROM ship_parts WHERE order_id = ? AND run = ?').get(key, runId) || fail('この出荷は、減らした数の記録がない古い記録です。取り消しは保留にして、棚卸しで数を合わせてください');
    return JSON.parse(saved.parts).map(([id, qty]) => {
      if (db.prepare("SELECT 1 FROM stock_count_lines l JOIN stock_counts c ON c.id = l.count_id WHERE l.material_id = ? AND c.status = 'pending' AND c.counted_at >= ?").get(id, used.at)) fail(`${material(id).name}は、承認待ちの棚卸しがあります。先に棚卸しを却下して、取り消しが終わってから数えてください`);
      return { id, qty, countedAt: db.prepare('SELECT MAX(at) AS at FROM counted WHERE material_id = ? AND at >= ?').get(id, used.at).at };
    });
  }
  // 戻せない時は理由を投げる。何も変えない。
  function checkUnshipped(id, { run, boxCounted } = {}) {
    if (shipUndo(String(id), `ship:${run}`)) return;
    for (const p of shippedParts(String(id), `ship:${run}`)) {
      if (p.countedAt && typeof boxCounted !== 'boolean') throw new UserError(`${material(p.id).name}は、出荷の後に棚卸しをしています。最後に数えた時に、この箱の中身も数えたかを選んでください`, { need: 'boxCounted' });
    }
  }
  // 同じ便は一度だけ戻す。二度目からは changed: false と、前に残した note を返す。
  function unshipped(id, { run, since, by, approvedBy, approvedAt, reason, boxCounted } = {}) {
    const key = text(id, 64, '注文番号');
    const runId = text(`ship:${run}`, 64, '記録の番号');
    return tx(() => {
      const old = shipUndo(key, runId);
      if (old) return { changed: false, note: old.note };
      const label = `出荷の取り消し ${key}（申請 ${by}・承認 ${approvedBy}）：${reason}`;
      // 承認の後（訂正の途中）に数えた物と、答えのない前の版の承認で申請の後に数えた物は、戻った分も数に入っているとみなす。
      const included = (p) => p.countedAt && ((approvedAt && p.countedAt > approvedAt) || (boxCounted ?? p.countedAt >= since));
      const notes = shippedParts(key, runId).map((p) => {
        if (included(p)) return `${material(p.id).name}は、棚卸しの数に箱の中身が入っているので、棚の数は変えていません`;
        if (p.qty) move(p.id, p.qty, label);
        return '';
      }).filter(Boolean).join('／');
      db.prepare('INSERT INTO ship_undos VALUES (?,?,?,?,?,?,?)').run(key, runId, text(by, 40, '申請した人'), text(approvedBy, 40, '承認した人'), text(reason, 100, '理由'), at(), notes);
      if (orderRow(key)) recompute(key);
      return { changed: true, note: notes };
    });
  }
  // 制作の失敗：使えなくなった材料と数と理由。別のスーパーユーザーが承認するまで棚の数は変わらない。取り置き（これから作る分）は減らさない。
  function spoil(id, { run, material: code, quantity, reason, by } = {}) {
    const found = byCode(text(code, 64, '材料の番号')) || fail('材料がありません');
    const detail = { material: found.code, quantity: int(quantity, '失敗した数', 1) };
    const why = text(reason, 100, '失敗の理由');
    const key = text(id, 64, '注文番号');
    const runId = text(run, 64, '記録の番号');
    const who = text(by, 40, '担当者');
    return tx(() => {
      const old = db.prepare('SELECT detail, reason FROM spoils WHERE order_id = ? AND run = ?').get(key, runId)
        || db.prepare('SELECT detail, reason FROM uses WHERE order_id = ? AND run = ?').get(key, runId);
      if (old) {
        if (old.detail === JSON.stringify(detail) && old.reason === why) return false;
        fail('同じ記録の番号で、違う内容は保存できません。画面を開き直してください');
      }
      if (!orderRow(key)) fail('取り置きのある注文ではありません');
      db.prepare('INSERT INTO spoils(order_id, run, detail, reason, by, at) VALUES (?,?,?,?,?,?)').run(key, runId, JSON.stringify(detail), why, who, at());
      return true;
    });
  }
  function decideSpoil(id, { by, role, approve } = {}) {
    return tx(() => {
      const r = db.prepare('SELECT * FROM spoils WHERE id = ?').get(Number(id)) || fail('失敗の申請がありません');
      superOnly(r, by, role, approve, '失敗の記録');
      if (r.status !== 'pending') return false;
      if (approve && r.by === by) fail('自分が入れた失敗の記録は承認できません。別のスーパーユーザーの承認まで保留です');
      let note = '';
      if (approve) {
        const detail = JSON.parse(r.detail);
        const m = byCode(detail.material) || fail('材料がありません');
        if (db.prepare("SELECT 1 FROM stock_count_lines l JOIN stock_counts c ON c.id = l.count_id WHERE l.material_id = ? AND c.status = 'pending' AND c.counted_at >= ?").get(m.id, r.at)) fail(`${m.name}は、承認待ちの棚卸しがあります。先に棚卸しを承認か却下してください`);
        db.prepare("INSERT INTO uses VALUES (?,?,'fail',?,?,?,?)").run(r.order_id, r.run, r.detail, r.reason, r.by, r.at);
        note = adjustShelf(m.id, -detail.quantity, r.at, `失敗 ${r.order_id}（入れた人 ${r.by}・承認 ${by}）：${r.reason}`);
        recompute(r.order_id);
      }
      db.prepare('UPDATE spoils SET status = ?, decided_by = ?, decided_at = ?, note = ? WHERE id = ?').run(approve ? 'approved' : 'rejected', by, at(), note, r.id);
      return true;
    });
  }
  const spoils = () => db.prepare('SELECT * FROM spoils ORDER BY id DESC').all().map((r) => ({
    id: r.id, orderId: r.order_id, ...JSON.parse(r.detail), reason: r.reason, by: r.by, at: r.at, status: r.status, decidedBy: r.decided_by, decidedAt: r.decided_at, note: r.note,
  }));

  // 制作の画面に出す一覧。制作しない商品は出さない。
  function productions() {
    return db.prepare("SELECT * FROM orders WHERE lines <> '{}' ORDER BY state, id").all().map((row) => {
      const made = counts(row.id, 'made');
      return {
        id: row.id, pressed: Boolean(row.pressed), records: records(row.id).filter((r) => r.kind !== 'ship'),
        lines: activeLines(row).filter(([code]) => isMade(code)).map(([code, quantity]) => ({ code, name: product(code)?.name || code, quantity, made: made[code] || 0 })),
      };
    }).filter((o) => o.lines.length);
  }
  // 工程を押したのに、作った数の記録が足りない注文。
  const unrecorded = () => productions().filter((o) => o.pressed && o.lines.some((l) => l.made < l.quantity))
    .map((o) => `制作数が未記録です：${o.id}（残り${o.lines.reduce((sum, l) => sum + Math.max(0, l.quantity - l.made), 0)}個）`);
  // 作った数を記録しないまま出荷した注文（名入れを選ばなかった商品など）。名入れ材料は制作の記録でしか減らないので、棚の数が実際より多いまま残る。
  const shippedUnrecorded = () => productions().filter((o) => !o.pressed).flatMap((o) => {
    const out = counts(o.id, 'ship');
    const n = o.lines.reduce((sum, l) => sum + Math.max(0, (out[l.code] || 0) - l.made), 0);
    return n ? [`作った数が未記録のまま出荷しています：${o.id}（${n}個）。材料の棚の数が、実際より多く出ています。「制作の記録」で保存してください`] : [];
  });

  // 仕入れ先への発注の状態を明細ごとに記録する。発注済みからは戻せない。
  function purchase(id, code, status) {
    const key = text(id, 64, '注文番号');
    if (!PURCHASE[status]) fail('発注の状態が正しくありません');
    return tx(() => {
      const row = orderRow(key);
      if (!row || !JSON.parse(row.lines)[code] || !isFood(code)) fail('この注文の食品の明細ではありません');
      const before = statusOf(key, code) || 'none';
      if (before === status) return false;
      // 発注済みは発注ボタンで付く。手で選べるのは、取り消した注文のスタッフ確認だけ。
      if (status === 'ordered' && row.state !== 'cancelled') fail('「発注済み」は材料の「発注した」ボタンで付きます');
      if (before === 'ordered') fail('発注済みの食品は、状態を戻せません');
      if (row.state === 'cancelled' && before === 'none') fail('取り消した明細は発注できません');
      setStatus(key, code, status);
      recompute(key);
      return true;
    });
  }
  // 食品の明細の一覧（発注の状態つき）。
  function foodLines() {
    return db.prepare("SELECT * FROM orders WHERE lines <> '{}' ORDER BY id").all().flatMap((row) => activeLines(row).filter(([code]) => isFood(code))
      .map(([code, quantity]) => ({ id: row.id, code, name: product(code).name, quantity, status: statusOf(row.id, code) || 'none', cancelled: row.state === 'cancelled' })));
  }
  // キャンセルは、まだ出していない分の取り置きを外す。出した分も使った分も戻さない。
  // 食品は明細ごと：仕入れ先へ未発注なら外す。発注済みは残す。発注中・失敗・分からないは残してスタッフ確認。
  function cancel(id) {
    return tx(() => {
      const row = orderRow(id);
      if (!row || row.state === 'cancelled') return false;
      for (const [code] of Object.entries(JSON.parse(row.lines))) {
        if (!isFood(code) || statusOf(row.id, code)) continue;
        setStatus(row.id, code, 'none'); // 発注ボタンの前
      }
      db.prepare("UPDATE orders SET state = 'cancelled' WHERE id = ?").run(row.id);
      recompute(row.id);
      return true;
    });
  }
  // 取り消した注文で、取り消せなかった物と人が確かめる物。
  function cancelNotices() {
    const food = foodLines().filter((l) => l.cancelled).map((l) => (l.status === 'ordered'
      ? `取り消せない明細（仕入れ先へ発注済み）：${l.id} ${l.name}`
      : `スタッフ確認：${l.id} ${l.name}の取り消し（仕入れ先への発注：${PURCHASE[l.status]}）`));
    const unknown = db.prepare("SELECT id, unknown FROM orders WHERE state = 'cancelled' AND unknown <> '[]'").all()
      .map((r) => `スタッフ確認：${r.id} の取り消しに、商品が分からない明細があります（${JSON.parse(r.unknown).join('、')}）`);
    return [...food, ...unknown];
  }

  // --- 打ち間違いの訂正：誰でも申請でき、確定はスーパーユーザー（OMSの管理者）だけ ---
  // 誰が何をできるかはログイン名で決める（permissions.cjs）。
  const permissions = createPermissions(db, { at, fail, tx });
  // 訂正は、申請した本人では確定できない（取り下げはできる）。
  const original = (owner, run) => db.prepare("SELECT * FROM uses WHERE order_id = ? AND run = ? AND kind IN ('made','fail','order')").get(owner, run);
  // value は直した後の数。made は { 商品番号: 数 }、fail と order は数。0 は「なかった」。
  function requestCorrection({ owner, run, value, reason, by } = {}) {
    const who = text(by, 40, '申請する人');
    if (!permissions.can(who, 'correction.request')) fail('訂正を申請する権限がありません');
    const why = text(reason, 100, '訂正の理由');
    return tx(() => {
      const record = original(String(owner), String(run)) || fail('訂正できる記録がありません');
      const before = effective(record);
      let after;
      if (record.kind === 'made') {
        const products = {};
        for (const code of Object.keys(before.products)) products[code] = value?.[code] === undefined || value[code] === '' ? before.products[code] : int(value[code], '直した後の数');
        after = { products };
      } else {
        if (value === undefined || value === '') fail('直した後の数を入れてください');
        after = { material: before.material, quantity: int(value, '直した後の数') };
      }
      if (JSON.stringify(after) === JSON.stringify(before)) fail('数が変わっていません');
      if (db.prepare("SELECT 1 FROM corrections WHERE owner = ? AND run = ? AND status = 'pending'").get(record.order_id, record.run)) fail('この記録には、確定待ちの申請があります');
      return Number(db.prepare('INSERT INTO corrections(owner, run, kind, before, after, reason, requested_by, requested_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(record.order_id, record.run, record.kind, JSON.stringify(before), JSON.stringify(after), why, who, at()).lastInsertRowid);
    });
  }
  // 棚の数を直す。記録の後に棚卸しで数えた材料は、数えた数が正しいので棚は動かさない。
  function adjustShelf(materialId, change, since, reason) {
    if (!change) return '';
    if (db.prepare('SELECT 1 FROM counted WHERE material_id = ? AND at >= ?').get(materialId, since)) return `${material(materialId).name}は記録の後に棚卸し済みのため、棚の数は変えていません`;
    move(materialId, change, reason);
    return '';
  }
  function applyMade(record, before, after, label) {
    const row = orderRow(record.order_id);
    const ordered = JSON.parse(row.lines);
    const total = counts(record.order_id, 'made'); // 直した後の数を含む
    const notes = [];
    for (const [code, n] of Object.entries(after.products)) {
      if (total[code] > ordered[code]) fail('直すと、注文の数より多くなります');
      for (const { material: m, per } of partsOf(code)) if (!m.atShip) notes.push(adjustShelf(m.id, -per * (n - before.products[code]), record.at, label));
    }
    recompute(record.order_id);
    return notes.filter(Boolean).join('／');
  }
  // 発注ボタンの訂正。画面の記録を直すだけで、仕入れ先への発注は取り消されない。
  function applyOrder(record, before, after) {
    const m = byCode(before.material) || fail('材料がありません');
    const change = after.quantity - before.quantity;
    db.prepare('UPDATE materials SET on_order = MAX(0, on_order + ?) WHERE id = ?').run(change, m.id);
    if (!(m.food && m.mode === 'order')) return '';
    if (change > 0) { markOrdered(m, change, record.run); return ''; }
    // 明細に割り当てていない分から減らし、足りなければ新しい注文の明細から外す。
    const rows = db.prepare('SELECT a.rowid AS key, a.order_id, a.code, a.qty FROM food_alloc a JOIN orders o ON o.id = a.order_id WHERE a.run = ? AND a.material = ? ORDER BY o.rowid DESC').all(record.run, m.id);
    let remove = -change - Math.max(0, before.quantity - rows.reduce((s, r) => s + r.qty, 0));
    const touched = [];
    for (const r of rows) {
      if (remove <= 0) break;
      const take = Math.min(remove, r.qty);
      db.prepare('UPDATE food_alloc SET qty = qty - ? WHERE rowid = ?').run(take, r.key);
      remove -= take;
      touched.push(r);
    }
    for (const r of touched) {
      const row = orderRow(r.order_id);
      const quantity = JSON.parse(row.lines)[r.code];
      const parts = partsOf(r.code).filter((p) => p.material.food && p.material.mode === 'order');
      const status = parts.some((p) => lacking(row, r.code, quantity, p) <= 0) ? 'ordered'
        : parts.some((p) => allocated(row.id, r.code, p.material.id) > 0) || row.state === 'cancelled' ? 'unknown' : 'none'; // 取り消し済みの注文は、人が確かめる
      setStatus(row.id, r.code, status);
      recompute(row.id);
    }
    return '';
  }
  // by と role は OMS のログインから渡す。
  function decideCorrection(id, { by, role, approve } = {}) {
    return tx(() => {
      const c = db.prepare('SELECT * FROM corrections WHERE id = ?').get(Number(id)) || fail('申請がありません');
      if (!by || role !== 'admin') fail('訂正を確定できるのは、スーパーユーザー（OMSの管理者）だけです');
      if (c.status !== 'pending') return false;
      let note = '';
      const done = (status) => db.prepare('UPDATE corrections SET status = ?, decided_by = ?, decided_at = ?, note = ? WHERE id = ?').run(status, by, at(), note, c.id);
      if (!approve) { done('rejected'); return true; } // 却下（取り下げ）は本人でもできる
      if (c.requested_by === by) fail('自分が申請した訂正は確定できません。別のスーパーユーザーが確定するまで保留です');
      const record = original(c.owner, c.run);
      if (JSON.stringify(effective(record)) !== c.before) fail('申請の後に記録が変わっています。却下して、申請し直してください');
      const before = JSON.parse(c.before);
      const after = JSON.parse(c.after);
      done('approved'); // ここから後の数え直しは、直した後の数を使う
      const label = `訂正 ${c.owner}（${by}）：${c.reason}`;
      if (c.kind === 'made') note = applyMade(record, before, after, label);
      else if (c.kind === 'fail') {
        note = adjustShelf(byCode(before.material).id, -(after.quantity - before.quantity), record.at, label);
        recompute(c.owner);
      } else note = applyOrder(record, before, after);
      db.prepare('UPDATE corrections SET note = ? WHERE id = ?').run(note, c.id);
      return true;
    });
  }
  // 訂正の画面に出す、元の記録と今の数。
  function correctable() {
    return db.prepare("SELECT * FROM uses WHERE kind IN ('made','fail','order') ORDER BY at DESC, rowid DESC").all()
      .map((r) => ({ owner: r.order_id, run: r.run, kind: r.kind, original: JSON.parse(r.detail), current: effective(r), by: r.by, at: r.at }));
  }
  const corrections = () => db.prepare('SELECT * FROM corrections ORDER BY id DESC').all().map((c) => ({
    id: c.id, owner: c.owner, run: c.run, kind: c.kind, before: JSON.parse(c.before), after: JSON.parse(c.after), reason: c.reason,
    requestedBy: c.requested_by, requestedAt: c.requested_at, status: c.status, decidedBy: c.decided_by, decidedAt: c.decided_at, note: c.note,
  }));

  // OMSの作業サーバーの記録を読む。印刷・彫刻・製造が押されたことだけ覚えて、材料は減らさない。
  const MADE = /^(print|laser|make)$/;
  function applyWorkState(state) {
    for (const [id, entry] of Object.entries(state)) {
      if (Object.keys(entry?.steps || {}).some((s) => MADE.test(s))) db.prepare('UPDATE orders SET pressed = 1 WHERE id = ?').run(id);
    }
  }

  // --- 全店の数 ---
  function sellable(code, reserved = reservedMap()) {
    const p = product(code);
    if (!p?.parts.length) return null; // 材料の表がない商品は、数を送らない
    let best = Infinity;
    for (const [id, n] of Object.entries(needOf(code))) {
      const m = material(Number(id));
      if (m.mode === 'order') continue; // 取り寄せは、残りで止めない
      best = Math.min(best, Math.floor(Math.max(0, m.stock - (reserved[id] || 0)) / n));
    }
    if (best === Infinity) return config.orderOnlyQuantity;
    return Math.floor(best * (100 - config.safetyPercent) / 100);
  }
  function quantities(code, reserved) {
    const total = sellable(code, reserved);
    if (total === null) return null;
    const { ratios } = product(code);
    if (!ratios) return Object.fromEntries(Object.keys(CHANNELS).map((c) => [c, total]));
    const out = Object.fromEntries(Object.entries(ratios).map(([c, r]) => [c, Math.floor(total * r / 100)]));
    // 切り捨てた端数は、割合の大きいお店から1つずつ配る。
    let rest = Math.floor(total * Object.values(ratios).reduce((a, b) => a + b, 0) / 100) - Object.values(out).reduce((a, b) => a + b, 0);
    for (const [c] of Object.entries(ratios).sort((a, b) => b[1] - a[1])) if (rest > 0 && ratios[c]) { out[c]++; rest--; }
    return out;
  }

  // 注文の取り込みが成功したら呼ぶ。取り込みが止まっている間は、数を増やして送らない（売れた分を戻さないため）。
  const markImported = (channel) => {
    if (!CHANNELS[channel]) fail('お店が分かりません');
    db.prepare('INSERT INTO imported VALUES (?, ?) ON CONFLICT(channel) DO UPDATE SET at = excluded.at').run(channel, at());
  };
  const importFresh = () => {
    const limit = new Date(now().getTime() - 2 * config.syncMinutes * 60_000).toISOString();
    const rows = Object.fromEntries(db.prepare('SELECT channel, at FROM imported').all().map((r) => [r.channel, r.at]));
    return db.prepare('SELECT DISTINCT channel FROM codes').all().every(({ channel }) => rows[channel] >= limit);
  };

  // adapters = { rakuten: { setStock(sku, qty) }, ... }。渡していないお店には何も送らない。
  let syncing = false;
  async function sync(adapters = {}) {
    if (syncing) return [];
    syncing = true;
    try {
      const fresh = importFresh();
      const reserved = reservedMap();
      const cache = new Map();
      const results = [];
      for (const { channel, sku, product: code } of codes()) {
        if (!cache.has(code)) cache.set(code, quantities(code, reserved));
        const qty = cache.get(code)?.[channel];
        if (qty === undefined) continue;
        const last = db.prepare('SELECT * FROM sent WHERE channel = ? AND sku = ?').get(channel, sku);
        const due = !last || last.error || last.qty !== qty || last.at <= new Date(now().getTime() - config.resendMinutes * 60_000).toISOString();
        if (!due) continue;
        const result = { channel, sku, qty };
        results.push(result);
        if (!adapters[channel]) { result.state = 'unconnected'; continue; }
        // 前より増やす・初めて送る（0以外）は、取り込みが新しいときだけ。
        if (!fresh && qty > 0 && (!last || qty > last.qty)) { result.state = 'held'; continue; }
        try {
          await adapters[channel].setStock(sku, qty);
          db.prepare("INSERT INTO sent VALUES (?,?,?,?,'') ON CONFLICT(channel, sku) DO UPDATE SET qty=excluded.qty, at=excluded.at, error=''").run(channel, sku, qty, at());
          result.state = 'sent';
        } catch (error) {
          result.state = 'failed';
          db.prepare('INSERT INTO sent VALUES (?,?,?,?,?) ON CONFLICT(channel, sku) DO UPDATE SET error = excluded.error').run(channel, sku, last?.qty ?? -1, at(), String(error.message).slice(0, 200));
        }
      }
      return results;
    } finally {
      syncing = false;
    }
  }

  // --- 一覧と知らせ ---
  function materials() {
    const reserved = reservedMap();
    return db.prepare('SELECT * FROM materials ORDER BY code').all().map(toMaterial).map((m) => {
      const held = reserved[m.id] || 0;
      return { ...m, reserved: held, available: m.stock - held };
    });
  }
  function reorderList() {
    return materials().flatMap((m) => {
      if (m.mode === 'order') {
        const short = m.reserved - m.stock - m.onOrder; // 注文の分でまだ発注していない数
        return short > 0 ? [{ ...m, qty: short }] : [];
      }
      const left = m.available + m.onOrder;
      return left < m.reorderPoint || left <= 0 ? [{ ...m, qty: m.reorderQty }] : [];
    });
  }
  const soldOut = () => { const r = reservedMap(); return products().filter((p) => sellable(p.code, r) === 0); };
  function problems() {
    const unknown = db.prepare("SELECT id, unknown FROM orders WHERE state = 'reserved' AND unknown <> '[]'").all()
      .map((r) => `対応表か材料の表がない商品（在庫を引いていません）：${r.id} ${JSON.parse(r.unknown).join('、')}`);
    const failed = db.prepare("SELECT channel, sku, error FROM sent WHERE error <> ''").all().map((r) => `在庫を送れていません：${CHANNELS[r.channel]} ${r.sku}（${r.error}）`);
    const waiting = db.prepare("SELECT COUNT(*) AS n FROM corrections WHERE status = 'pending'").get().n;
    const counting = db.prepare("SELECT COUNT(*) AS n FROM stock_counts WHERE status = 'pending'").get().n;
    const arriving = db.prepare("SELECT COUNT(*) AS n FROM receipts WHERE status = 'pending'").get().n;
    const extraOrders = db.prepare("SELECT COUNT(*) AS n FROM order_extras WHERE status = 'pending'").get().n;
    const failures = db.prepare("SELECT COUNT(*) AS n FROM spoils WHERE status = 'pending'").get().n;
    return [...(failures ? [`失敗の記録が${failures}件、承認待ちです`] : []), ...(extraOrders ? [`いつもより多い発注が${extraOrders}件、承認待ちです`] : []), ...(arriving ? [`発注外の入荷が${arriving}件、承認待ちです`] : []), ...(waiting ? [`訂正の申請が${waiting}件、確定待ちです`] : []), ...(counting ? [`棚卸しが${counting}件、承認待ちです`] : []), ...cancelNotices(), ...unrecorded(), ...shippedUnrecorded(), ...unknown, ...failed, ...db.prepare('SELECT text FROM notes').all().map((r) => r.text)];
  }
  function digestLines() {
    const list = reorderList().map((m) => `・発注：${m.name} ${m.qty || '（数は未設定）'}（${m.supplier || '仕入れ先未設定'}、届くまで${m.leadDays}日、使える数${m.available}）`);
    return [...(list.length ? ['【発注するもの】', ...list] : []), ...soldOut().map((p) => `・売り切れ：${p.name}（${p.code}）`), ...problems().map((t) => `・${t}`)];
  }

  return { requestCodeChange, decideCodeChange, codeChanges, needsReimport, shipStop, connectUndos, can: permissions.can, changePermission: permissions.change, permissionHistory: permissions.history, submitCount, decideCount, countRequests, requestCorrection, decideCorrection, correctable, corrections, purchase, foodLines, use, shipped, checkUnshipped, unshipped, spoil, productions, saveMaterial, materials, ordered, receive, decideReceipt, receipts, decideOrder, orderExtras, decideSpoil, spoils, saveProduct, product, products, mapCode, codes, setRatios,
    order, cancel, applyWorkState, sellable, quantities, markImported, importFresh, sync, reorderList, soldOut, problems, digestLines, close: () => db.close() };
}

module.exports = { createStock, UserError, CHANNELS };

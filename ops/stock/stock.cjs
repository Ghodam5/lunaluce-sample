'use strict';
// 在庫管理：材料で数える／全店の数を計算して差し替え口に渡す／発注リスト／棚卸し。
// stock は棚にある数（注文の取り置き分を含む）。使える数 = stock - 取り置き。
const { DatabaseSync } = require('node:sqlite');

class UserError extends Error {}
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
      stock INTEGER NOT NULL, reorder_point INTEGER NOT NULL, reorder_qty INTEGER NOT NULL, supplier TEXT NOT NULL, lead_days INTEGER NOT NULL, on_order INTEGER NOT NULL DEFAULT 0) STRICT;
    CREATE TABLE IF NOT EXISTS products (code TEXT PRIMARY KEY, name TEXT NOT NULL, parts TEXT NOT NULL, ratios TEXT NOT NULL DEFAULT '') STRICT;
    CREATE TABLE IF NOT EXISTS codes (channel TEXT NOT NULL, sku TEXT NOT NULL, product TEXT NOT NULL, PRIMARY KEY(channel, sku)) STRICT;
    CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, state TEXT NOT NULL, need TEXT NOT NULL, unknown TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS uses (order_id TEXT NOT NULL, run TEXT NOT NULL, used TEXT NOT NULL, PRIMARY KEY(order_id, run)) STRICT;
    CREATE TABLE IF NOT EXISTS moves (at TEXT NOT NULL, material_id INTEGER NOT NULL, change INTEGER NOT NULL, stock INTEGER NOT NULL, reason TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS sent (channel TEXT NOT NULL, sku TEXT NOT NULL, qty INTEGER NOT NULL, at TEXT NOT NULL, error TEXT NOT NULL DEFAULT '', PRIMARY KEY(channel, sku)) STRICT;
    CREATE TABLE IF NOT EXISTS imported (channel TEXT PRIMARY KEY, at TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS notes (key TEXT PRIMARY KEY, text TEXT NOT NULL) STRICT;`);
  const at = () => now().toISOString();
  const tx = (work) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = work(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  // --- 材料 ---
  const toMaterial = (r) => ({ id: r.id, code: r.code, name: r.name, food: Boolean(r.food), mode: r.mode, stock: r.stock, reorderPoint: r.reorder_point, reorderQty: r.reorder_qty, supplier: r.supplier, leadDays: r.lead_days, onOrder: r.on_order });
  const material = (id) => toMaterial(db.prepare('SELECT * FROM materials WHERE id = ?').get(id) || fail('材料が見つかりません'));
  const byCode = (code) => { const r = db.prepare('SELECT * FROM materials WHERE code = ?').get(code); return r ? toMaterial(r) : null; };

  function saveMaterial(input) {
    const code = text(input.code, 64, '材料の番号');
    const before = byCode(code);
    const mode = input.mode === 'order' ? 'order' : 'keep'; // order＝取り寄せ（注文が来てから発注）
    const values = [text(input.name, 60, '材料の名前'), input.food ? 1 : 0, mode, int(input.reorderPoint, '発注する数の線'), int(input.reorderQty, 'いつもの発注量'), text(input.supplier, 60, '仕入れ先', true), int(input.leadDays, '届くまでの日数')];
    if (before) db.prepare('UPDATE materials SET name=?, food=?, mode=?, reorder_point=?, reorder_qty=?, supplier=?, lead_days=? WHERE id=?').run(...values, before.id);
    else db.prepare('INSERT INTO materials(name, food, mode, reorder_point, reorder_qty, supplier, lead_days, code, stock) VALUES (?,?,?,?,?,?,?,?,?)').run(...values, code, int(input.stock, '今の数'));
    return byCode(code).id;
  }
  function move(id, change, reason) {
    db.prepare('UPDATE materials SET stock = stock + ? WHERE id = ?').run(change, id);
    db.prepare('INSERT INTO moves VALUES (?,?,?,?,?)').run(at(), id, change, material(id).stock, reason);
  }
  const ordered = (id, qty) => { const n = int(qty, '発注した数', 1); material(id); db.prepare('UPDATE materials SET on_order = on_order + ? WHERE id = ?').run(n, id); };
  const receive = (id, qty) => tx(() => {
    const n = int(qty, '届いた数', 1);
    material(id);
    move(id, n, '入荷');
    db.prepare('UPDATE materials SET on_order = MAX(0, on_order - ?) WHERE id = ?').run(n, id);
  });
  // 棚卸し：数えた数に合わせる。理由は必ず残す。
  function stocktake(counts, { reason, by }) {
    const why = `棚卸し（${text(by, 40, '担当者')}）：${text(reason, 100, '理由')}`;
    return tx(() => {
      let changed = 0;
      for (const [id, actual] of Object.entries(counts)) {
        if (actual === '' || actual == null) continue; // 数えていない物は触らない
        const diff = int(actual, '数えた数') - material(Number(id)).stock;
        if (diff) { move(Number(id), diff, why); changed++; }
      }
      return changed;
    });
  }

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
  function mapCode(channel, sku, code) {
    if (!CHANNELS[channel]) fail('お店を選んでください');
    if (!product(code)) fail('商品番号がありません');
    db.prepare('INSERT INTO codes VALUES (?,?,?) ON CONFLICT(channel, sku) DO UPDATE SET product = excluded.product').run(channel, text(sku, 100, 'お店の商品コード'), code);
  }
  const codes = () => db.prepare('SELECT channel, sku, product FROM codes ORDER BY product, channel, sku').all();
  // 全部空欄なら分けない（全店が同じ数）。入れるときは合計100%まで。
  function setRatios(code, ratios) {
    if (!product(code)) fail('商品番号がありません');
    const filled = Object.entries(ratios).filter(([k, v]) => CHANNELS[k] && String(v).trim() !== '');
    const value = filled.length ? Object.fromEntries(Object.keys(CHANNELS).map((k) => [k, int(ratios[k], '割合')])) : null;
    if (value && Object.values(value).reduce((a, b) => a + b, 0) > 100) fail('割合の合計は100までです');
    db.prepare('UPDATE products SET ratios = ? WHERE code = ?').run(value ? JSON.stringify(value) : '', code);
  }

  // --- 注文：取り置き → 作った（使った） ／ キャンセル ---
  const orderRow = (id) => db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  const reservedMap = () => {
    const out = {};
    for (const row of db.prepare("SELECT need FROM orders WHERE state = 'reserved'").all()) {
      for (const [id, n] of Object.entries(JSON.parse(row.need))) out[id] = (out[id] || 0) + n;
    }
    return out;
  };
  const note = (key, value) => db.prepare('INSERT INTO notes VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET text = excluded.text').run(key, value);
  // 戻さないときに減らす数。取り寄せの食品は、手元にある分まで（まだ発注していない物は減らさない）。
  const writeOff = (m, n) => (!m.food || config.restoreFoodBeforeProduction ? 0 : m.mode === 'order' ? Math.min(n, Math.max(0, m.stock)) : n);

  // その注文で、制作の記録が済んだ材料の合計
  const usedMap = (orderId) => {
    const out = {};
    for (const row of db.prepare('SELECT used FROM uses WHERE order_id = ?').all(orderId)) {
      for (const [id, n] of Object.entries(JSON.parse(row.used))) out[id] = (out[id] || 0) + n;
    }
    return out;
  };
  function order({ id, channel, lines }) {
    const key = text(id, 64, '注文番号');
    if (!CHANNELS[channel]) fail('お店が分かりません');
    const need = {};
    const unknown = [];
    for (const line of lines || []) {
      const qty = int(line.quantity, '数', 1);
      const code = db.prepare('SELECT product FROM codes WHERE channel = ? AND sku = ?').get(channel, String(line.sku))?.product;
      if (!code || !product(code).parts.length) unknown.push(`${CHANNELS[channel]}の「${line.sku}」`);
      else needOf(code, qty, [], need);
    }
    return tx(() => {
      const before = orderRow(key);
      // 使った分は取り置きに戻さない。
      const done = usedMap(key);
      const left = Object.fromEntries(Object.entries(need).map(([m, n]) => [m, Math.max(0, n - (done[m] || 0))]).filter(([, n]) => n > 0));
      if (before && before.state !== 'reserved') {
        if (before.state === 'used' && (Object.keys(done).length ? Object.keys(left).length : before.need !== JSON.stringify(need))) note(`changed:${key}`, `作った後に注文が変わっています：${key}（在庫は自動では直しません）`);
        return { state: before.state, unknown };
      }
      // 食品は、数が減る変更も戻さない（減った分は使ったことにする）。
      if (before) {
        for (const [materialId, n] of Object.entries(JSON.parse(before.need))) {
          const less = n - (left[materialId] || 0);
          const loss = less > 0 ? writeOff(material(Number(materialId)), less) : 0;
          if (loss) move(Number(materialId), -loss, `食品は戻さない（注文変更 ${key}）`);
        }
      }
      db.prepare("INSERT INTO orders VALUES (?, 'reserved', ?, ?) ON CONFLICT(id) DO UPDATE SET need=excluded.need, unknown=excluded.unknown").run(key, JSON.stringify(left), JSON.stringify(unknown));
      return { state: 'reserved', unknown };
    });
  }

  // 制作で実際に使った分だけ減らす。run は制作1回ごとの番号で、同じ番号の押し直しは数えない。
  // lines は今回作った商品と数 [{ sku, quantity }]。取り置きより多いときは、作り直し（extra）を指定する。
  function use(id, { run, channel, lines, extra = false }) {
    const key = text(id, 64, '注文番号');
    const runId = text(run, 64, '制作の番号');
    const used = {};
    for (const line of lines || []) {
      const code = db.prepare('SELECT product FROM codes WHERE channel = ? AND sku = ?').get(channel, String(line.sku))?.product || fail(`対応表にない商品です：${line.sku}`);
      needOf(code, int(line.quantity, '作った数', 1), [], used);
    }
    if (!Object.keys(used).length) fail('作った物がありません');
    return tx(() => {
      if (db.prepare('SELECT 1 FROM uses WHERE order_id = ? AND run = ?').get(key, runId)) return false;
      const row = orderRow(key);
      if (!row || row.state === 'cancelled') fail('取り置きのある注文ではありません');
      const left = JSON.parse(row.need);
      for (const [materialId, n] of Object.entries(used)) {
        if (!extra && n > (left[materialId] || 0)) fail('注文の数より多くなっています。作り直しなら extra を指定してください');
        move(Number(materialId), -n, `使った ${key}（制作 ${runId}）`);
        if (left[materialId] > n) left[materialId] -= n; else delete left[materialId];
      }
      db.prepare('INSERT INTO uses VALUES (?,?,?)').run(key, runId, JSON.stringify(used));
      db.prepare('UPDATE orders SET need = ?, state = ? WHERE id = ?').run(JSON.stringify(left), Object.keys(left).length ? 'reserved' : 'used', key);
      return true;
    });
  }

  // 残りを全部作った：取り置きの残りを本当に減らす（1回だけ）。出荷では呼ばない。
  function made(id) {
    return tx(() => {
      const row = orderRow(id);
      if (row?.state !== 'reserved') return false;
      for (const [materialId, n] of Object.entries(JSON.parse(row.need))) move(Number(materialId), -n, `使った ${id}`);
      db.prepare("UPDATE orders SET state = 'used' WHERE id = ?").run(id);
      return true;
    });
  }
  // 作る前のキャンセルは取り置きを外すだけ。作った後・出荷後は戻さない。食品は作る前でも戻さない。
  function cancel(id) {
    return tx(() => {
      const row = orderRow(id);
      if (!row || row.state === 'cancelled') return false;
      if (row.state === 'reserved') {
        for (const [materialId, n] of Object.entries(JSON.parse(row.need))) {
          const loss = writeOff(material(Number(materialId)), n);
          if (loss) move(Number(materialId), -loss, `食品は戻さない（キャンセル ${id}）`);
        }
      }
      db.prepare("UPDATE orders SET state = 'cancelled' WHERE id = ?").run(id);
      return true;
    });
  }
  // OMSの作業サーバーの記録を読む。印刷・彫刻・製造が押されたら「作った」（検品・梱包だけでは減らさない）。
  // 出荷では減らさない。分けて作っている注文（use の記録がある）は、工程を押しただけでは残りを減らさない。
  const MADE = /^(print|laser|make)$/;
  function applyWorkState(state) {
    for (const [id, entry] of Object.entries(state)) if (Object.keys(entry?.steps || {}).some((s) => MADE.test(s)) && !Object.keys(usedMap(id)).length) made(id);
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
    return [...unknown, ...failed, ...db.prepare('SELECT text FROM notes').all().map((r) => r.text)];
  }
  function digestLines() {
    const list = reorderList().map((m) => `・発注：${m.name} ${m.qty || '（数は未設定）'}（${m.supplier || '仕入れ先未設定'}、届くまで${m.leadDays}日、使える数${m.available}）`);
    return [...(list.length ? ['【発注するもの】', ...list] : []), ...soldOut().map((p) => `・売り切れ：${p.name}（${p.code}）`), ...problems().map((t) => `・${t}`)];
  }

  return { use, saveMaterial, materials, ordered, receive, stocktake, saveProduct, product, products, mapCode, codes, setRatios,
    order, made, cancel, applyWorkState, sellable, quantities, markImported, importFresh, sync, reorderList, soldOut, problems, digestLines, close: () => db.close() };
}

module.exports = { createStock, UserError, CHANNELS };

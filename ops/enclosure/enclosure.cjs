'use strict';
// 封入物管理：条件で自動に決める／注文ごとに手で変える／残りを数える／作業画面のチェック欄を作る。
const { DatabaseSync } = require('node:sqlite');

class UserError extends Error {}
const fail = (message) => { throw new UserError(message); };
const CHANNELS = { shop: '本店', rakuten: '楽天', yahoo: 'Yahoo!', amazon: 'Amazon' };

const text = (value, max, label) => {
  const v = String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (!v) fail(`${label}を入力してください`);
  if (v.length > max) fail(`${label}は${max}文字までです`);
  return v;
};
const count = (value, label, min = 0) => {
  const n = Number(value === '' || value == null ? min : value);
  if (!Number.isInteger(n) || n < min || n > 1e7) fail(`${label}は${min}以上の整数にしてください`);
  return n;
};
const channelList = (list) => {
  const out = [...new Set(list || [])];
  if (!out.length || !out.every((c) => CHANNELS[c])) fail('販路を選んでください');
  return out;
};

function createEnclosures({ file, config, now = () => new Date() }) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, channels TEXT NOT NULL, shop_only INTEGER NOT NULL,
      coupon INTEGER NOT NULL, expires TEXT NOT NULL DEFAULT '', terms TEXT NOT NULL DEFAULT '', stock INTEGER NOT NULL, low INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1) STRICT;
    CREATE TABLE IF NOT EXISTS rules (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, priority INTEGER NOT NULL, extra INTEGER NOT NULL, channels TEXT NOT NULL,
      min_count INTEGER NOT NULL, max_count INTEGER NOT NULL, products TEXT NOT NULL, min_total INTEGER NOT NULL, items TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1) STRICT;
    CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, info TEXT NOT NULL, items TEXT NOT NULL, rules TEXT NOT NULL, manual TEXT NOT NULL DEFAULT '', shipped_at TEXT NOT NULL DEFAULT '') STRICT;
    CREATE TABLE IF NOT EXISTS missed (order_id TEXT PRIMARY KEY, items TEXT NOT NULL, at TEXT NOT NULL, cleared_by TEXT NOT NULL DEFAULT '') STRICT;
    CREATE TABLE IF NOT EXISTS stock_log (at TEXT NOT NULL, item_id INTEGER NOT NULL, change INTEGER NOT NULL, stock INTEGER NOT NULL, reason TEXT NOT NULL) STRICT;`);
  const at = () => now().toISOString();
  const today = () => new Date(now().getTime() + 9 * 3600e3).toISOString().slice(0, 10);
  const tx = (work) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = work(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  const toItem = (r) => r && { id: r.id, name: r.name, channels: JSON.parse(r.channels), shopOnly: Boolean(r.shop_only), coupon: Boolean(r.coupon), expires: r.expires, terms: r.terms, stock: r.stock, low: r.low, active: Boolean(r.active) };
  const item = (id) => toItem(db.prepare('SELECT * FROM items WHERE id = ?').get(id)) || fail('封入物が見つかりません');
  const items = () => db.prepare('SELECT * FROM items ORDER BY id').all().map(toItem);
  const rules = () => db.prepare('SELECT * FROM rules ORDER BY extra, priority, id').all().map((r) => ({
    id: r.id, name: r.name, priority: r.priority, extra: Boolean(r.extra), channels: JSON.parse(r.channels), minCount: r.min_count, maxCount: r.max_count,
    products: JSON.parse(r.products), minTotal: r.min_total, items: JSON.parse(r.items), active: Boolean(r.active),
  }));

  function saveItem(input) {
    const before = input.id ? item(Number(input.id)) : null;
    const name = text(input.name, 24, '名前');
    if (/\d{2,}-\d{2,}|@/.test(name)) fail('名前に電話番号やメールアドレスは使えません'); // 作業画面で消されるため
    // 「本店への案内」は一度付けたら外せない（楽天などに入ると規約違反になるおそれ）。
    const shopOnly = Boolean(before?.shopOnly || input.shopOnly);
    const channels = shopOnly ? ['shop'] : channelList(input.channels);
    const expires = String(input.expires ?? '').trim();
    if (expires && !/^\d{4}-\d\d-\d\d$/.test(expires)) fail('期限は 2027-03-31 の形で入れてください');
    const values = [name, JSON.stringify(channels), shopOnly ? 1 : 0, input.coupon ? 1 : 0, expires, String(input.terms ?? '').trim().slice(0, 500), count(input.low, '知らせる数'), input.active === false ? 0 : 1];
    if (db.prepare('SELECT 1 FROM items WHERE name = ? AND id <> ?').get(name, before?.id ?? 0)) fail('同じ名前があります');
    if (before) {
      db.prepare('UPDATE items SET name=?, channels=?, shop_only=?, coupon=?, expires=?, terms=?, low=?, active=? WHERE id=?').run(...values, before.id);
      return before.id;
    }
    return Number(db.prepare('INSERT INTO items(name, channels, shop_only, coupon, expires, terms, low, active, stock) VALUES (?,?,?,?,?,?,?,?,?)').run(...values, count(input.stock, '残りの数')).lastInsertRowid);
  }

  function setStock(id, stock, reason) {
    const value = count(stock, '残りの数');
    tx(() => {
      const before = item(id);
      db.prepare('UPDATE items SET stock = ? WHERE id = ?').run(value, id);
      db.prepare('INSERT INTO stock_log VALUES (?,?,?,?,?)').run(at(), id, value - before.stock, value, text(reason || '手で直した', 100, '理由'));
    });
  }

  const blocked = (it, channel) => !it.channels.includes(channel);
  function saveRule(input) {
    const channels = channelList(input.channels);
    const chosen = [...new Set((input.items || []).map(Number))].map(item);
    if (!chosen.length) fail('入れるものを選んでください');
    for (const it of chosen) {
      const bad = channels.filter((c) => blocked(it, c));
      if (bad.length) fail(`「${it.name}」は${bad.map((c) => CHANNELS[c]).join('・')}の注文に入れられません`);
    }
    const min = count(input.minCount, '購入回数（以上）');
    const max = count(input.maxCount, '購入回数（以下）');
    if (max && max < min) fail('購入回数の範囲が逆です');
    const values = [text(input.name, 40, '条件の名前'), count(input.priority, '優先'), input.extra ? 1 : 0, JSON.stringify(channels), min, max,
      JSON.stringify((input.products || []).map((p) => p.trim()).filter(Boolean)), count(input.minTotal, '合計金額'), JSON.stringify(chosen.map((i) => i.id)), input.active === false ? 0 : 1];
    if (input.id) {
      if (db.prepare('UPDATE rules SET name=?, priority=?, extra=?, channels=?, min_count=?, max_count=?, products=?, min_total=?, items=?, active=? WHERE id=?').run(...values, Number(input.id)).changes !== 1) fail('条件が見つかりません');
      return Number(input.id);
    }
    return Number(db.prepare('INSERT INTO rules(name, priority, extra, channels, min_count, max_count, products, min_total, items, active) VALUES (?,?,?,?,?,?,?,?,?,?)').run(...values).lastInsertRowid);
  }
  const toggleRule = (id, on) => { if (db.prepare('UPDATE rules SET active = ? WHERE id = ?').run(on ? 1 : 0, id).changes !== 1) fail('条件が見つかりません'); };

  // 条件を当てはめる。普通の条件は一番上の1つだけ、「追加」の条件は当てはまるものを全部。
  function decide(info) {
    const matches = (r) => r.active && r.channels.includes(info.channel)
      && (!r.minCount || info.purchaseCount >= r.minCount) && (!r.maxCount || (info.purchaseCount >= 1 && info.purchaseCount <= r.maxCount))
      && info.total >= r.minTotal
      && (!r.products.length || r.products.some((p) => info.lines.some((l) => l.sku === p || l.name.includes(p))));
    const all = rules().filter(matches);
    const used = [...all.filter((r) => !r.extra).slice(0, 1), ...all.filter((r) => r.extra)];
    return { itemIds: [...new Set(used.flatMap((r) => r.items))], rules: used.map((r) => r.name) };
  }

  const orderRow = (id) => db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  // 注文を受け取る（何度でも）。手で変えた分と、発送済みは変えない。
  function assign(order) {
    const id = String(order.id ?? '');
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) fail('注文番号が正しくありません');
    const info = {
      channel: config.channelMap[order.channel] || (CHANNELS[order.channel] ? order.channel : ''),
      purchaseCount: Number.isInteger(order.purchaseCount) ? order.purchaseCount : 0,
      total: Number(order.total) || 0,
      lines: (order.lines || []).map((l) => ({ sku: String(l.sku || ''), name: String(l.name || '') })),
    };
    tx(() => {
      const before = orderRow(id);
      if (before?.shipped_at) return;
      const got = decide(info);
      const picked = before?.manual ? before.items : JSON.stringify(got.itemIds);
      db.prepare('INSERT INTO orders(id, info, items, rules) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET info=excluded.info, items=excluded.items, rules=excluded.rules')
        .run(id, JSON.stringify(info), picked, JSON.stringify(got.rules));
    });
    return view(id);
  }

  function view(id) {
    const row = orderRow(id) || fail('注文がまだ取り込まれていません');
    const info = JSON.parse(row.info);
    const warnings = [];
    const picked = [];
    if (!info.channel) warnings.push('販路が分からないので自動で決めていません。手で選んでください');
    for (const itemId of JSON.parse(row.items)) {
      const it = item(itemId);
      // 発送のあとは記録をそのまま見せる。
      if (!row.shipped_at) {
        if (info.channel && blocked(it, info.channel)) { warnings.push(`「${it.name}」は${CHANNELS[info.channel]}に入れられないので外しました`); continue; }
        if (!it.active) { warnings.push(`「${it.name}」は使わない設定なので外しました`); continue; }
        if (it.coupon && it.expires && it.expires < today()) { warnings.push(`「${it.name}」は期限（${it.expires}）が過ぎているので外しました`); continue; }
        if (it.coupon && (!it.expires || !it.terms)) warnings.push(`「${it.name}」の期限と条件が未登録です`);
      }
      picked.push(it);
    }
    return { id, channel: info.channel, items: picked, manual: row.manual, rules: JSON.parse(row.rules), shipped: row.shipped_at, warnings };
  }

  function setManual(id, itemIds, by) {
    const row = orderRow(id) || fail('注文がまだ取り込まれていません');
    if (row.shipped_at) fail('発送済みの注文は変えられません');
    const { channel } = JSON.parse(row.info);
    const chosen = [...new Set(itemIds.map(Number))].map(item);
    for (const it of chosen) if (channel ? blocked(it, channel) : it.shopOnly) fail(`「${it.name}」はこの販路の注文に入れられません`);
    db.prepare('UPDATE orders SET items = ?, manual = ? WHERE id = ?').run(JSON.stringify(chosen.map((i) => i.id)), text(by, 40, '担当者'), id);
  }
  function resetManual(id) {
    const row = orderRow(id) || fail('注文がまだ取り込まれていません');
    if (row.shipped_at) fail('発送済みの注文は変えられません');
    db.prepare("UPDATE orders SET manual = '', items = ? WHERE id = ?").run(JSON.stringify(decide(JSON.parse(row.info)).itemIds), id);
  }

  // スマホの作業画面の工程に足す分。OMSの作業サーバーの決まり（id は英小文字と数字、名前30字・説明60字）に合わせる。
  function cardSteps(id) {
    const v = view(id);
    return v.items.map((it) => ({ id: `enc-${it.id}`, label: `同梱：${it.name}`.slice(0, 30), note: (it.coupon && it.expires ? `入れた（期限 ${it.expires}）` : '箱に入れた').slice(0, 60) }));
  }
  // 「出荷」の直前に差し込む。作業カードの工程は20個まで。
  function addToSteps(id, steps) {
    const own = steps.filter((s) => !s.id.startsWith('enc-'));
    const extra = cardSteps(id);
    if (own.length + extra.length > 20) fail('工程が20個を超えるので、作業画面に出せません');
    const ship = own.findIndex((s) => s.id === 'ship');
    const where = ship < 0 ? own.length : ship;
    return [...own.slice(0, where), ...extra, ...own.slice(where)];
  }

  // 発送したら残りを減らす（1回だけ）。取り消したら戻す。
  function ship(id) {
    return tx(() => {
      const v = view(id);
      if (v.shipped) return false;
      for (const it of v.items) move(it.id, -1, `発送 ${id}`);
      db.prepare('UPDATE orders SET shipped_at = ?, items = ? WHERE id = ?').run(at(), JSON.stringify(v.items.map((i) => i.id)), id);
      return true;
    });
  }
  function unship(id) {
    return tx(() => {
      const v = view(id);
      if (!v.shipped) return false;
      for (const it of v.items) move(it.id, 1, `発送の取り消し ${id}`);
      db.prepare("UPDATE orders SET shipped_at = '' WHERE id = ?").run(id);
      return true;
    });
  }
  function move(itemId, change, reason) {
    db.prepare('UPDATE items SET stock = stock + ? WHERE id = ?').run(change, itemId);
    db.prepare('INSERT INTO stock_log VALUES (?,?,?,?,?)').run(at(), itemId, change, item(itemId).stock, reason);
  }

  // 作業サーバーの記録（state.json と cards.json の中身）を読むだけ。出荷が押された注文は残りを減らし、
  // 封入物のチェックが無いまま出荷された注文を覚えておく。
  function applyWorkState(state, cards = {}) {
    for (const [id, entry] of Object.entries(state)) {
      if (!entry?.steps?.ship || !orderRow(id) || orderRow(id).shipped_at) continue;
      const wanted = cards[id] ? cards[id].steps.filter((s) => s.id.startsWith('enc-')) : cardSteps(id);
      const unchecked = wanted.filter((s) => !entry.steps[s.id]);
      if (unchecked.length) db.prepare('INSERT OR IGNORE INTO missed(order_id, items, at) VALUES (?,?,?)').run(id, JSON.stringify(unchecked.map((s) => s.label.replace(/^同梱：/, ''))), at());
      ship(id);
    }
    return missed();
  }
  // まだ誰も確認していない「チェックなしで出荷」。
  const missed = () => db.prepare("SELECT order_id, items FROM missed WHERE cleared_by = '' ORDER BY at").all().map((r) => ({ id: r.order_id, items: JSON.parse(r.items) }));
  const clearMissed = (id, by) => { db.prepare('UPDATE missed SET cleared_by = ? WHERE order_id = ?').run(text(by, 40, '担当者'), id); };

  const reserved = (itemId) => db.prepare("SELECT items FROM orders WHERE shipped_at = ''").all().filter((r) => JSON.parse(r.items).includes(itemId)).length;
  const stockList = () => items().map((it) => ({ ...it, reserved: reserved(it.id), lowNow: it.active && it.stock - reserved(it.id) <= it.low }));
  // 朝の知らせに足す行。
  function digestLines() {
    const low = stockList().filter((i) => i.lowNow).map((i) => `・封入物が少ない：${i.name} 残り${i.stock}（発送前の注文で使う分 ${i.reserved}）`);
    const expiring = items().filter((i) => i.active && i.coupon && i.expires && i.expires <= new Date(now().getTime() + 14 * 86400e3).toISOString().slice(0, 10))
      .map((i) => `・クーポンの期限：${i.name} ${i.expires}`);
    return [...low, ...expiring, ...missed().map((m) => `・チェックなしで出荷：${m.id}（${m.items.join('、')}）`)];
  }

  function seed() {
    if (db.prepare('SELECT 1 FROM items').get()) return;
    const ids = Object.fromEntries(config.seedItems.map((i) => [i.key, saveItem(i)]));
    for (const r of config.seedRules) saveRule({ ...r, items: r.items.map((k) => ids[k]) });
  }
  seed();

  return { items: stockList, item, saveItem, setStock, rules, saveRule, toggleRule, assign, view, setManual, resetManual,
    cardSteps, addToSteps, ship, unship, applyWorkState, missed, clearMissed, digestLines, close: () => db.close() };
}

module.exports = { createEnclosures, UserError, CHANNELS };

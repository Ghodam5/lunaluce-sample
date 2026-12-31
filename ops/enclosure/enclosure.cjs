'use strict';
// 封入物管理：条件で自動に決める／注文ごとに手で変える／残りを数える／作業画面のチェック欄を作る。
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

class UserError extends Error {
  constructor(message, more = {}) { super(message); Object.assign(this, more); }
}
// チェックが足りないので出荷できない。
class Blocked extends UserError {
  constructor(missing, why = 'チェックがない') {
    super(`${why}ので出荷できません：${missing.map((m) => m.label).join('、')}`);
    this.missing = missing;
  }
}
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
// 注文した人と届け先が違う（直接届けるギフト）かどうか。1つでも違えばギフト。
// 名前・郵便番号・住所のどれかが足りなければ、同じとは言い切れないので分からない（null）。電話だけは無くてもよい。
const same = (v) => String(v ?? '').normalize('NFKC').replace(/[\s\-‐ー―−]/g, '').toLowerCase();
function isGift(buyer, recipient) {
  if (!same(buyer?.name) || !same(recipient?.name)) return null;
  if (['name', 'postal', 'address', 'phone'].some((k) => same(buyer[k]) && same(recipient[k]) && same(buyer[k]) !== same(recipient[k]))) return true;
  return ['postal', 'address'].every((k) => same(buyer[k]) && same(recipient[k])) ? false : null;
}
const yen = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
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
    CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, info TEXT NOT NULL, items TEXT NOT NULL, rules TEXT NOT NULL, manual TEXT NOT NULL DEFAULT '', shipped TEXT NOT NULL DEFAULT '[]') STRICT;
    CREATE TABLE IF NOT EXISTS stale (order_id TEXT PRIMARY KEY, reason TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS held (order_id TEXT PRIMARY KEY, items TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS unship_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT NOT NULL, boxes TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', decided_by TEXT NOT NULL DEFAULT '', decided_at TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '') STRICT;
    CREATE TABLE IF NOT EXISTS shipments (order_id TEXT NOT NULL, box INTEGER NOT NULL, seq INTEGER NOT NULL, confirmed INTEGER NOT NULL, at TEXT NOT NULL, undone_by INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(order_id, box, seq)) STRICT;
    CREATE TABLE IF NOT EXISTS item_counts (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL, recorded INTEGER NOT NULL, counted INTEGER NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', decided_by TEXT NOT NULL DEFAULT '', decided_at TEXT NOT NULL DEFAULT '') STRICT;
    CREATE TABLE IF NOT EXISTS stock_log (at TEXT NOT NULL, item_id INTEGER NOT NULL, change INTEGER NOT NULL, stock INTEGER NOT NULL, reason TEXT NOT NULL) STRICT;`);
  const at = () => now().toISOString();
  const today = () => new Date(now().getTime() + 9 * 3600e3).toISOString().slice(0, 10);
  const tx = (work) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = work(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  // 前の版のファイルに、足りない欄と出荷の記録を足す。前の版で出した箱は、出荷確定を通ったものとして扱う。
  tx(() => {
    const has = new Set(db.prepare('PRAGMA table_info(unship_requests)').all().map((c) => c.name));
    for (const [name, value] of [['reason', "''"], ['place', "''"], ['seqs', "'{}'"], ['box_counted', "''"]]) if (!has.has(name)) db.exec(`ALTER TABLE unship_requests ADD COLUMN ${name} TEXT NOT NULL DEFAULT ${value}`);
    for (const r of db.prepare("SELECT id, shipped FROM orders WHERE shipped <> '[]'").all()) {
      for (const no of JSON.parse(r.shipped)) if (!db.prepare('SELECT 1 FROM shipments WHERE order_id = ? AND box = ? AND undone_by = 0').get(r.id, no)) db.prepare('INSERT INTO shipments(order_id, box, seq, confirmed, at) VALUES (?,?,?,1,?)').run(r.id, no, seqOf(r.id, no), at());
    }
  });
  // 同じ箱の何回目の出荷か。取り消すと次の番号になる。
  function seqOf(orderId, no) {
    return 1 + db.prepare('SELECT COUNT(*) AS n FROM shipments WHERE order_id = ? AND box = ? AND undone_by > 0').get(orderId, no).n;
  }

  const toItem = (r) => r && { id: r.id, name: r.name, channels: JSON.parse(r.channels), shopOnly: Boolean(r.shop_only), coupon: Boolean(r.coupon), expires: r.expires, terms: r.terms, stock: r.stock, low: r.low, active: Boolean(r.active) };
  const item = (id) => toItem(db.prepare('SELECT * FROM items WHERE id = ?').get(id)) || fail('封入物が見つかりません');
  const items = () => db.prepare('SELECT * FROM items ORDER BY id').all().map(toItem);
  const rules = () => db.prepare('SELECT * FROM rules ORDER BY extra, priority, id').all().map((r) => ({
    id: r.id, name: r.name, priority: r.priority, extra: Boolean(r.extra), channels: JSON.parse(r.channels), minCount: r.min_count, maxCount: r.max_count,
    products: JSON.parse(r.products), minTotal: r.min_total, items: JSON.parse(r.items), active: Boolean(r.active),
  }));

  // 新しい封入物の最初の数は承認待ちにする。opening は導入時の一括登録だけ（画面と入口からは渡さない）。
  function saveItem(input, { by, opening } = {}) {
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
    const first = count(input.stock, '残りの数');
    const who = first && !opening ? text(by, 40, '担当者') : '';
    return tx(() => {
      const id = Number(db.prepare('INSERT INTO items(name, channels, shop_only, coupon, expires, terms, low, active, stock) VALUES (?,?,?,?,?,?,?,?,?)').run(...values, opening ? first : 0).lastInsertRowid);
      if (who) db.prepare('INSERT INTO item_counts(item_id, recorded, counted, by, at) VALUES (?,0,?,?,?)').run(id, first, who, at());
      return id;
    });
  }

  // 承認の決まり：OMSの管理者で、申請した本人でない人。取り下げは本人もできる。by と role は OMS のログインから渡す。
  function approver(row, { by, role, approve }, what) {
    if (!by) fail('ログインが必要です');
    if (!(!approve && row.by === by) && role !== 'admin') fail(`${what}を承認できるのは、スーパーユーザー（OMSの管理者）だけです`);
    if (row.status !== 'pending') return false;
    if (approve && row.by === by) fail(`自分が申請した${what}は承認できません。別のスーパーユーザーの承認まで保留です`);
    return true;
  }
  // 数え直し：出しただけでは残りは変わらない。
  function submitItemCount(id, counted, { by } = {}) {
    const who = text(by, 40, '担当者');
    const value = count(counted, '数えた数');
    return tx(() => {
      const it = item(Number(id));
      countable(it);
      if (db.prepare("SELECT 1 FROM item_counts WHERE item_id = ? AND status = 'pending'").get(it.id)) fail(`「${it.name}」は、承認待ちの数があります`);
      return Number(db.prepare('INSERT INTO item_counts(item_id, recorded, counted, by, at) VALUES (?,?,?,?,?)').run(it.id, it.stock, value, who, at()).lastInsertRowid);
    });
  }
  // 承認では、数えた時の差だけを足し引きする（数えた後の発送は残る）。
  function decideItemCount(requestId, how = {}) {
    return tx(() => {
      const r = db.prepare('SELECT * FROM item_counts WHERE id = ?').get(Number(requestId)) || fail('数え直しの申請がありません');
      if (!approver(r, how, '数え直し')) return false;
      if (how.approve) countable(item(r.item_id));
      if (how.approve && r.counted !== r.recorded) {
        const it = item(r.item_id);
        if (it.stock + r.counted - r.recorded < 0) fail(`「${it.name}」の残りがマイナスになります。却下して数え直してください`);
        move(it.id, r.counted - r.recorded, `数え直し（数えた人 ${r.by}・承認 ${how.by}）`);
      }
      db.prepare('UPDATE item_counts SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?').run(how.approve ? 'approved' : 'rejected', how.by, at(), r.id);
      return true;
    });
  }
  const itemCounts = () => db.prepare('SELECT c.*, i.name FROM item_counts c JOIN items i ON i.id = c.item_id ORDER BY c.id DESC').all().map((r) => ({
    id: r.id, itemId: r.item_id, name: r.name, recorded: r.recorded, counted: r.counted, by: r.by, at: r.at, status: r.status, decidedBy: r.decided_by, decidedAt: r.decided_at,
  }));

  // 導入時の一括登録と試験だけ。画面と入口は submitItemCount を使う。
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
  const known = (id) => orderRow(id) || fail('注文がまだ取り込まれていません');
  const shippedBoxes = (row) => JSON.parse(row.shipped);

  // 箱ごとの商品。分けていなければ1箱。parcels は注文の分割の便（{ no, lines: [{ lineId, quantity }] }）。
  function boxesOf(lines, parcels) {
    if (!parcels?.length) return [{ no: 1, lines: lines.map((l) => ({ name: l.name, quantity: l.quantity, price: l.price })), skus: lines.map((l) => ({ sku: l.sku, quantity: l.quantity })) }];
    const total = new Map();
    const boxes = parcels.map((p) => {
      if (!Number.isInteger(p.no) || p.no < 1 || p.no > 9 || !p.lines?.length) fail('箱の指定が正しくありません');
      const skus = [];
      return { no: p.no, skus, lines: p.lines.map((x) => {
        const line = lines.find((l) => l.id === String(x.lineId)) || fail('箱に、注文にない商品があります');
        if (!Number.isInteger(x.quantity) || x.quantity < 1) fail('箱の中の数が正しくありません');
        total.set(line.id, (total.get(line.id) || 0) + x.quantity);
        skus.push({ sku: line.sku, quantity: x.quantity });
        return { name: line.name, quantity: x.quantity, price: line.price };
      }) };
    }).sort((a, b) => a.no - b.no);
    if (new Set(boxes.map((b) => b.no)).size !== boxes.length || lines.some((l) => total.get(l.id) !== l.quantity)) fail('箱の中身の合計が注文と合いません');
    return boxes;
  }

  const staleReason = (id) => db.prepare('SELECT reason FROM stale WHERE order_id = ?').get(id)?.reason || '';
  const contents = (box) => JSON.stringify(box.lines.map((l) => [l.name, l.quantity]).sort());

  // 注文を受け取る（何度でも）。受けられない内容が来たら、古い中身のまま出さないように出荷を止める。
  function assign(order) {
    const id = String(order.id ?? '');
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) fail('注文番号が正しくありません');
    try {
      accept(id, order);
    } catch (error) {
      const row = orderRow(id);
      if (error instanceof UserError && row && !view(id).shipped) {
        db.prepare('INSERT INTO stale VALUES (?, ?) ON CONFLICT(order_id) DO UPDATE SET reason = excluded.reason').run(id, error.message);
      }
      throw error;
    }
    return view(id);
  }

  // 手で変えた封入物は変えない。1箱でも出した後は、出していない箱の中身だけ入れ替える。
  function accept(id, order) {
    const lines = (order.lines || []).map((l, i) => ({ id: String(l.id ?? i + 1), sku: String(l.sku || ''), name: String(l.name || ''), quantity: Number.isInteger(l.quantity) && l.quantity > 0 ? l.quantity : 1, price: yen(l.price) }));
    const info = {
      channel: config.channelMap[order.channel] || (CHANNELS[order.channel] ? order.channel : ''),
      purchaseCount: Number.isInteger(order.purchaseCount) ? order.purchaseCount : 0,
      total: Number(order.total) || 0,
      lines,
      boxes: boxesOf(lines, order.parcels),
      gift: isGift(order.buyer, order.recipient), // 名前や住所そのものは保存しない
      fees: { shippingFee: yen(order.shippingFee) ?? 0, codFee: yen(order.codFee) ?? 0, discount: yen(order.discount) ?? 0 },
    };
    tx(() => {
      const before = orderRow(id);
      const shipped = before ? shippedBoxes(before) : [];
      if (shipped.length) {
        const old = JSON.parse(before.info);
        for (const no of shipped) {
          const now = info.boxes.find((b) => b.no === no);
          if (!now || contents(now) !== contents(old.boxes.find((b) => b.no === no))) fail(`出荷済みの箱${no}の中身は変えられません`);
        }
        if (old.boxes.every((b) => shipped.includes(b.no)) && info.boxes.length !== shipped.length) fail('出荷済みの箱だけの注文に、箱は足せません');
        db.prepare('UPDATE orders SET info = ? WHERE id = ?').run(JSON.stringify({ ...info, channel: old.channel }), id);
      } else {
        const got = decide(info);
        const picked = before?.manual ? before.items : JSON.stringify(got.itemIds);
        db.prepare('INSERT INTO orders(id, info, items, rules) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET info=excluded.info, items=excluded.items, rules=excluded.rules')
          .run(id, JSON.stringify(info), picked, JSON.stringify(got.rules));
      }
      db.prepare('DELETE FROM stale WHERE order_id = ?').run(id);
    });
  }

  function view(id) {
    const row = known(id);
    const info = JSON.parse(row.info);
    const shipped = shippedBoxes(row);
    const boxes = info.boxes.map((b) => ({ ...b, shipped: shipped.includes(b.no), seq: seqOf(id, b.no) }));
    const sent = boxes[0].shipped; // 封入物は最初の箱に入れる
    const warnings = [];
    const picked = [];
    if (!info.channel) warnings.push('販路が分からないので自動で決めていません。手で選んでください');
    for (const itemId of JSON.parse(row.items)) {
      const it = item(itemId);
      // 発送のあとは記録をそのまま見せる。
      if (!sent) {
        if (info.channel && blocked(it, info.channel)) { warnings.push(`「${it.name}」は${CHANNELS[info.channel]}に入れられないので外しました`); continue; }
        if (!it.active) { warnings.push(`「${it.name}」は使わない設定なので外しました`); continue; }
        if (it.coupon && it.expires && it.expires < today()) { warnings.push(`「${it.name}」は期限（${it.expires}）が過ぎているので外しました`); continue; }
        if (it.coupon && (!it.expires || !it.terms)) warnings.push(`「${it.name}」の期限と条件が未登録です`);
      }
      picked.push(it);
    }
    // 金額は、ギフトでないと分かっていて、値段がそろっているときだけ載せる。
    const priced = info.gift === false && info.lines.length > 0 && info.lines.every((l) => l.price !== null);
    if (info.gift === null) warnings.push('注文した人か届け先の情報（名前・郵便番号・住所）が足りないので、納品書に金額を載せません');
    else if (!info.gift && !priced) warnings.push('値段が届いていないので、納品書に金額を載せられません');
    const total = priced ? info.lines.reduce((sum, l) => sum + l.price * l.quantity, info.fees.shippingFee + info.fees.codFee - info.fees.discount) : null;
    return { id, channel: info.channel, gift: info.gift, priced, fees: info.fees, total, items: picked, boxes, manual: row.manual, rules: JSON.parse(row.rules), shipped: boxes.every((b) => b.shipped), started: shipped.length > 0, stale: staleReason(id), warnings };
  }

  function editable(id) {
    const row = known(id);
    if (shippedBoxes(row).length) fail('発送を始めた注文は変えられません');
    return row;
  }
  function setManual(id, itemIds, by) {
    const { channel } = JSON.parse(editable(id).info);
    const chosen = [...new Set(itemIds.map(Number))].map(item);
    for (const it of chosen) if (channel ? blocked(it, channel) : it.shopOnly) fail(`「${it.name}」はこの販路の注文に入れられません`);
    db.prepare('UPDATE orders SET items = ?, manual = ? WHERE id = ?').run(JSON.stringify(chosen.map((i) => i.id)), text(by, 40, '担当者'), id);
  }
  function resetManual(id) {
    const row = editable(id);
    db.prepare("UPDATE orders SET manual = '', items = ? WHERE id = ?").run(JSON.stringify(decide(JSON.parse(row.info)).itemIds), id);
  }

  // 出荷の前に必ずチェックする物。最初の箱に封入物、どの箱にもその箱の納品書。
  // id に箱の番号と中身の印を入れる。詰め直した箱と、出荷を取り消した箱は id が変わるので、チェックし直しになる。
  const stamp = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 6);
  function required(v, box) {
    const many = v.boxes.length > 1;
    const head = many ? `箱${box.no} ` : '';
    const first = box.no === v.boxes[0].no;
    const mark = (value) => stamp(box.seq > 1 ? [value, box.seq] : value);
    const packed = mark(box.lines.map((l) => [l.name, l.quantity]));
    // 納品書は紙に出る内容で印を作る。料金と合計は最初の箱の紙にだけ出る。
    const printed = mark(v.priced ? [box.lines, first ? [v.fees, v.total] : null] : box.lines.map((l) => [l.name, l.quantity]));
    const enclosures = first
      ? v.items.map((it) => ({ id: `enc-b${box.no}-i${it.id}-${packed}`, label: `${head}同梱：${it.name}`.slice(0, 30), note: (it.coupon && it.expires ? `入れた（期限 ${it.expires}）` : '箱に入れた').slice(0, 60) }))
      : [];
    return [...enclosures, { id: `enc-b${box.no}-slip-${printed}`, label: `${head}同梱：納品書`, note: (many ? `箱${box.no}の商品の納品書を入れた` : '納品書を入れた') }];
  }

  // スマホの作業画面の工程に足す分。OMSの作業サーバーの決まり（id は英小文字と数字、名前30字・説明60字）に合わせる。
  function cardSteps(id) {
    const v = view(id);
    return v.boxes.flatMap((box) => required(v, box));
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

  // box を省くと、まだ出していない箱すべて。checked はチェック済みの工程 id。
  const staleStep = (v) => ({ id: 'stale', label: `注文の内容を送り直してください（${v.stale}）` });
  function missingFor(v, boxes, checked) {
    if (v.stale && boxes.length) return [staleStep(v)];
    const done = new Set(checked);
    return boxes.flatMap((b) => required(v, b)).filter((s) => !done.has(s.id));
  }
  function targets(v, box) {
    const list = box == null ? v.boxes.filter((b) => !b.shipped) : v.boxes.filter((b) => b.no === box);
    if (box != null && !list.length) fail('その箱はありません');
    return list;
  }
  function check(id, { box, checked = [] } = {}) {
    const v = view(id);
    const missing = missingFor(v, targets(v, box), checked);
    return { ok: !missing.length, missing };
  }

  // チェックが全部そろっていれば発送にする。残りは最初の箱を出したときに1回だけ減る。
  const ship = (id, how) => tx(() => shipNow(id, how));
  // 出荷確定（../shipconfirm）から。その箱の何回目の出荷かを返す。取り消しでは、確定と在庫も一緒に戻す印を付ける。
  const shipConfirmed = (id, { box, checked }) => tx(() => {
    shipNow(id, { box, checked });
    const { seq } = view(id).boxes.find((b) => b.no === box);
    db.prepare('UPDATE shipments SET confirmed = 1 WHERE order_id = ? AND box = ? AND seq = ?').run(id, box, seq);
    return { seq };
  });
  function shipNow(id, { box, checked = [] } = {}) {
    const v = view(id);
    const wanted = targets(v, box);
    const undoing = openRequests(id).filter((r) => r.status === 'correcting').flatMap((r) => JSON.parse(r.boxes));
    if (wanted.some((b) => undoing.includes(b.no))) fail('出荷の取り消しの訂正の途中なので、この箱は出荷できません');
    const list = wanted.filter((b) => !b.shipped);
    if (!list.length) return false;
    const missing = missingFor(v, list, checked);
    if (missing.length) throw new Blocked(missing, v.stale ? '注文の変更を反映できていない' : 'チェックがない');
    const first = list.some((b) => b.no === v.boxes[0].no);
    if (first) {
      for (const it of v.items) move(it.id, -1, `発送 ${id}`);
      db.prepare('UPDATE orders SET items = ? WHERE id = ?').run(JSON.stringify(v.items.map((i) => i.id)), id);
    }
    db.prepare('UPDATE orders SET shipped = ? WHERE id = ?').run(JSON.stringify([...shippedBoxes(known(id)), ...list.map((b) => b.no)]), id);
    for (const b of list) db.prepare('INSERT INTO shipments(order_id, box, seq, confirmed, at) VALUES (?,?,?,0,?)').run(id, b.no, b.seq, at());
    db.prepare('DELETE FROM held WHERE order_id = ?').run(id);
    return true;
  }
  // 発送の取り消しは申請するだけ。別のスーパーユーザー（OMSの管理者）が承認するまで、発送済みのまま、残りも戻さない。
  // 出荷確定を通った箱は、理由と、箱が今どこにあるか（place）を入れる。戻せるのは店内にある箱だけで、ほかは保留。
  // seq は何回目の出荷か（view の boxes にある）。出し直した箱では必ず要る。古い申請が遅れて届いても、新しい出荷に付けない。
  const PLACES = { store: '店内にある', handed: 'ヤマトに引き渡した', unknown: '分からない' };
  const openRequests = (id) => db.prepare("SELECT * FROM unship_requests WHERE order_id = ? AND status IN ('pending', 'correcting')").all(id);
  const isConfirmed = (id, b) => Boolean(db.prepare('SELECT 1 FROM shipments WHERE order_id = ? AND box = ? AND seq = ? AND confirmed = 1').get(id, b.no, b.seq));
  function unship(id, { box, by, reason, place, seq } = {}) {
    const who = text(by, 40, '担当者');
    const where = place || 'unknown';
    if (!Object.hasOwn(PLACES, where)) fail('箱の場所の指定が正しくありません');
    return tx(() => {
      const waiting = openRequests(id).flatMap((r) => JSON.parse(r.boxes));
      const list = view(id).boxes.filter((b) => b.shipped && (box == null || b.no === box) && !waiting.includes(b.no));
      if (!list.length) return false;
      if (list.some((b) => (seq == null || box == null ? b.seq > 1 : b.seq !== seq))) fail('前の出荷への取り消しかもしれません。今の出荷の回数（seq）と箱を指定してください');
      const why = list.some((b) => isConfirmed(id, b)) ? text(reason, 100, '取り消しの理由') : String(reason ?? '').trim().slice(0, 100);
      db.prepare('INSERT INTO unship_requests(order_id, boxes, by, at, reason, place, seqs) VALUES (?,?,?,?,?,?,?)')
        .run(id, JSON.stringify(list.map((b) => b.no)), who, at(), why, where, JSON.stringify(Object.fromEntries(list.map((b) => [b.no, b.seq]))));
      return true;
    });
  }

  // 承認で戻す見込みのある、終わっていない取り消し。この間は、箱の中身の棚卸しを止める（../stock と submitItemCount）。
  // 引き渡した箱と場所が分からない箱の申請は、そのままでは承認できず長く残ることがあるので、棚卸しは止めない。
  function openUndos() {
    return db.prepare("SELECT * FROM unship_requests WHERE status IN ('pending', 'correcting') ORDER BY id").all().flatMap((r) => {
      const boxes = requestBoxes(r);
      if (!boxes.length || (r.status === 'pending' && r.place !== 'store' && boxes.some((b) => isConfirmed(r.order_id, b)))) return [];
      return [{ request: r.id, orderId: r.order_id, boxes: boxes.map((b) => ({ no: b.no, seq: b.seq })) }];
    });
  }
  // 封入物は最初の箱に入っている。
  function countable(it) {
    for (const u of openUndos()) {
      const v = view(u.orderId);
      if (u.boxes.some((b) => b.no === v.boxes[0].no) && v.items.some((i) => i.id === it.id)) fail(`「${it.name}」は、出荷の取り消しを待っている箱（${u.orderId}）に入っています。取り消しが承認か却下されてから、数え直してください`);
    }
  }

  // 出荷確定と在庫を一緒に戻す口。createShipConfirm がつなぐ。外す関数を返す。
  let shipping = null;
  function connectShipping(link) {
    shipping = link;
    // 承認の後に止まっていた取り消しの続き。戻せなければ途中のまま残り、朝の知らせに出る。
    for (const { id } of db.prepare("SELECT id FROM unship_requests WHERE status = 'correcting' ORDER BY id").all()) {
      try { finishUnship(id); } catch (e) { process.emitWarning(`出荷の取り消し ${id} の続きができません：${e.message}`); }
    }
    return () => { if (shipping === link) shipping = null; };
  }

  const requestRow = (id) => db.prepare('SELECT * FROM unship_requests WHERE id = ?').get(Number(id)) || fail('取り消しの申請がありません');
  // 申請した時の出荷のままの箱。
  function requestBoxes(r) {
    const seqs = JSON.parse(r.seqs);
    return view(r.order_id).boxes.filter((b) => b.shipped && JSON.parse(r.boxes).includes(b.no) && (seqs[b.no] ?? b.seq) === b.seq);
  }
  // 最初の箱なら、戻す封入物。出荷の後に数え直した物は、数に箱の中身が入っていれば足さない（recounted）。
  // 中身を数えたかどうかは、承認する人が答える（box_counted）。ask の時に答えがなければ止める。
  function itemsBack(r, list, ask = false) {
    const v = view(r.order_id);
    if (!list.some((b) => b.no === v.boxes[0].no)) return [];
    const sentAt = db.prepare('SELECT at FROM shipments WHERE order_id = ? AND box = ? AND seq = ?').get(r.order_id, v.boxes[0].no, v.boxes[0].seq)?.at ?? r.at;
    return v.items.map((it) => {
      const recount = db.prepare("SELECT status, at FROM item_counts WHERE item_id = ? AND at >= ? AND status <> 'rejected' ORDER BY status = 'pending' DESC, at DESC").get(it.id, sentAt);
      if (recount?.status === 'pending') fail(`「${it.name}」は、承認待ちの数え直しがあります。先に数え直しを却下して、取り消しが終わってから数えてください`);
      if (ask && recount && !r.box_counted) throw new UserError(`「${it.name}」は、出荷の後に数え直しています。最後に数えた時に、この箱の中身も数えたかを選んでください`, { need: 'boxCounted' });
      const late = recount && r.decided_at && recount.at > r.decided_at; // 承認の後（訂正の途中）に数えた物
      return { ...it, recounted: Boolean(recount && (late || (r.box_counted ? r.box_counted === 'yes' : recount.at >= r.at))) };
    });
  }
  function undoShipment(r, by, notes = []) {
    const id = r.order_id;
    const list = requestBoxes(r);
    for (const it of itemsBack(r, list)) {
      if (it.recounted) notes.push(`${it.name}は、数え直した数に箱の中身が入っているので、残りは変えていません`);
      else move(it.id, 1, `発送の取り消し ${id}（申請 ${r.by}・承認 ${by}）`);
    }
    const left = shippedBoxes(known(id)).filter((no) => !list.some((b) => b.no === no));
    db.prepare('UPDATE orders SET shipped = ? WHERE id = ?').run(JSON.stringify(left), id);
    for (const b of list) db.prepare('UPDATE shipments SET undone_by = ? WHERE order_id = ? AND box = ? AND seq = ?').run(r.id, id, b.no, b.seq);
    return notes.join('／');
  }
  const forShipping = (r, list) => ({ request: r.id, orderId: r.order_id, boxes: list.map((b) => ({ no: b.no, seq: b.seq })), reason: r.reason, by: r.by, at: r.at, approvedBy: r.decided_by, approvedAt: r.decided_at,
    boxCounted: r.box_counted ? r.box_counted === 'yes' : undefined });

  // by と role は OMS のログインから渡す。inStore は、承認する人が箱の現物を店内で確かめた時だけ true。
  // 出荷確定を通った箱は、承認（correcting）→ 確定の取り消しを記録 → 在庫を戻す → 封入物を戻す（approved）の順。
  // 保存先が3つに分かれているので、途中で止まったら同じ申請をもう一度承認するか、起動し直すと続きをする。どの段も一度だけ効く。
  // boxCounted は、出荷の後に棚卸し（数え直し）をした物がある時だけ要る。最後に数えた時、この箱の中身も数えたなら true、数えていないなら false。
  function decideUnship(requestId, { by, role, approve, inStore, boxCounted } = {}) {
    const next = tx(() => {
      const r = requestRow(requestId);
      const open = approver(r, { by, role, approve }, '出荷の取り消し');
      if (r.status === 'correcting') {
        if (!approve) fail('承認の後の訂正の途中なので、却下できません。もう一度承認して終わらせてください');
        return 'finish';
      }
      if (!open) return 'none';
      const decided = (status, note = '') => db.prepare('UPDATE unship_requests SET status = ?, decided_by = ?, decided_at = ?, note = ? WHERE id = ?').run(status, by, at(), note, r.id);
      if (!approve) { decided('rejected'); return 'done'; }
      const list = requestBoxes(r);
      if (typeof boxCounted === 'boolean') {
        r.box_counted = boxCounted ? 'yes' : 'no';
        db.prepare('UPDATE unship_requests SET box_counted = ? WHERE id = ?').run(r.box_counted, r.id);
      }
      if (!list.some((b) => isConfirmed(r.order_id, b))) { itemsBack(r, list, true); decided('approved', undoShipment(r, by)); return 'done'; }
      if (r.place === 'handed') fail('ヤマトに引き渡した箱は、この取り消しでは戻せません。荷物が返り、現物を確かめるまで保留です');
      if (r.place !== 'store') fail('箱の場所が分からないので保留です。店内にあるのを確かめてから、申請し直してください');
      if (inStore !== true) fail('箱の現物が店内にあるのを確かめてから承認してください');
      if (!shipping) fail('出荷確定の部品とつながっていないので、出荷の取り消しは承認できません');
      itemsBack(r, list, true);
      shipping.check(forShipping(r, list));
      decided('correcting');
      return 'finish';
    });
    return next === 'finish' ? finishUnship(Number(requestId)) : next === 'done';
  }
  function finishUnship(id) {
    const r = requestRow(id);
    if (r.status !== 'correcting') return false; // 別の接続が先に終わらせた
    if (!shipping) fail('出荷確定の部品とつながっていないので、訂正の続きができません');
    const notes = shipping.undo(forShipping(r, requestBoxes(r)));
    return tx(() => {
      if (requestRow(id).status !== 'correcting') return false;
      db.prepare("UPDATE unship_requests SET status = 'approved', note = ? WHERE id = ?").run(undoShipment(r, r.decided_by, notes), id);
      return true;
    });
  }
  const unshipRequests = () => db.prepare('SELECT * FROM unship_requests ORDER BY id DESC').all().map((r) => ({
    id: r.id, orderId: r.order_id, boxes: JSON.parse(r.boxes), by: r.by, at: r.at, status: r.status, decidedBy: r.decided_by, decidedAt: r.decided_at, note: r.note, reason: r.reason, place: r.place, seqs: JSON.parse(r.seqs), boxCounted: r.box_counted ? r.box_counted === 'yes' : null,
  }));
  function move(itemId, change, reason) {
    db.prepare('UPDATE items SET stock = stock + ? WHERE id = ?').run(change, itemId);
    db.prepare('INSERT INTO stock_log VALUES (?,?,?,?,?)').run(at(), itemId, change, item(itemId).stock, reason);
  }

  // 作業サーバーの記録（state.json の中身）を読むだけ。作業画面の「出荷」（分けた注文は ship-2 など）では
  // 発送にしないし、残りも減らさない。発送にするのは、半券を確かめて押す出荷確定（../shipconfirm）だけ。
  // 押されたのにまだ確定していない箱は、足りないものを付けて一覧に入れる。
  function applyWorkState(state) {
    for (const [id, entry] of Object.entries(state)) {
      if (!orderRow(id)) continue;
      db.prepare('DELETE FROM held WHERE order_id = ?').run(id);
      const done = Object.keys(entry?.steps || {});
      const v = view(id);
      const missing = [];
      for (const box of v.boxes.filter((b) => !b.shipped && (done.includes('ship') || done.includes(`ship-${b.no}`)))) {
        const lack = missingFor(v, [box], done);
        if (lack.length) missing.push(...lack.map((s) => s.label.replace('同梱：', '')));
        else missing.push(`${v.boxes.length > 1 ? `箱${box.no} ` : ''}半券の確認と出荷確定`);
      }
      if (missing.length) db.prepare('INSERT INTO held VALUES (?, ?)').run(id, JSON.stringify(missing));
    }
    return held();
  }
  const held = () => db.prepare('SELECT order_id, items FROM held ORDER BY order_id').all().map((r) => ({ id: r.order_id, items: JSON.parse(r.items) }));

  const reserved = (itemId) => db.prepare('SELECT items, info, shipped FROM orders').all()
    .filter((r) => !shippedBoxes(r).includes(JSON.parse(r.info).boxes[0].no) && JSON.parse(r.items).includes(itemId)).length;
  // どの条件にも使わず、使う予定もない物は「少ない」と知らせない。
  const stockList = () => {
    const used = new Set(rules().filter((r) => r.active).flatMap((r) => r.items));
    return items().map((it) => {
      const n = reserved(it.id);
      return { ...it, reserved: n, lowNow: it.active && (used.has(it.id) || n > 0) && it.stock - n <= it.low };
    });
  };
  // 朝の知らせに足す行。
  function digestLines() {
    const low = stockList().filter((i) => i.lowNow).map((i) => `・封入物が少ない：${i.name} 残り${i.stock}（発送前の注文で使う分 ${i.reserved}）`);
    const expiring = items().filter((i) => i.active && i.coupon && i.expires && i.expires <= new Date(now().getTime() + 14 * 86400e3).toISOString().slice(0, 10))
      .map((i) => `・クーポンの期限：${i.name} ${i.expires}`);
    const waiting = unshipRequests().filter((r) => ['pending', 'correcting'].includes(r.status)).map((r) => (r.status === 'correcting' ? `・出荷の取り消しが途中で止まっています。もう一度承認してください：${r.orderId}`
      : r.place === 'handed' ? `・引き渡した箱の取り消しを保留しています：${r.orderId}（申請：${r.by}）` : `・出荷の取り消しが承認待ちです：${r.orderId}（申請：${r.by}）`));
    const counts = itemCounts().filter((r) => r.status === 'pending').map((r) => `・封入物の数が承認待ちです：${r.name}（申請：${r.by}）`);
    return [...counts, ...waiting, ...low, ...expiring, ...held().map((m) => `・出荷を止めています：${m.id}（まだ：${m.items.join('、')}）`)];
  }

  function seed() {
    if (db.prepare('SELECT 1 FROM items').get()) return;
    const ids = Object.fromEntries(config.seedItems.map((i) => [i.key, saveItem(i, { opening: true })]));
    for (const r of config.seedRules) saveRule({ ...r, items: r.items.map((k) => ids[k]) });
  }
  seed();

  return { items: stockList, item, saveItem, setStock, submitItemCount, decideItemCount, itemCounts, rules, saveRule, toggleRule, assign, view, setManual, resetManual,
    cardSteps, addToSteps, check, ship, shipConfirmed, connectShipping, PLACES, unship, decideUnship, unshipRequests, openUndos, applyWorkState, held, digestLines, close: () => db.close() };
}

module.exports = { createEnclosures, isGift, UserError, Blocked, CHANNELS };

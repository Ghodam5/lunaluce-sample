'use strict';
// 顧客管理：購入履歴と名寄せ（名前と電話番号が同じなら同じ人）。自動でまとめた分はスタッフが切り離せる。
const { transaction } = require('./db.cjs');

class UserError extends Error {}
const fail = (message) => { throw new UserError(message); };

const nameKey = (name) => String(name ?? '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
const phoneKey = (phone) => String(phone ?? '').normalize('NFKC').replace(/[^\d+]/g, '').replace(/^\+81/, '0').replace(/\+/g, '');
// どちらかが欠けていれば、まとめない。
const matchKey = (name, phone) => (nameKey(name) && phoneKey(phone).length >= 9 ? `${nameKey(name)}|${phoneKey(phone)}` : '');
const email = (value) => String(value ?? '').trim().toLowerCase();
const customerNo = (id) => `C-${String(id).padStart(6, '0')}`;

function createCustomers(db, { now = () => new Date() } = {}) {
  const get = (id) => db.prepare('SELECT * FROM customers WHERE id = ?').get(id) || fail('お客さんが見つかりません');
  const insert = (name, phone) => Number(db.prepare('INSERT INTO customers(name, phone) VALUES (?, ?)').run(name, phone).lastInsertRowid);

  // 同じ注文を何度取り込んでも増えない。一度決まった持ち主は変えない（切り離し・まとめを戻さない）。
  function ingest(order) {
    return transaction(db, () => {
      const key = `${order.channel}:${order.id}`;
      const name = String(order.buyer?.name ?? '').trim() || '（名前なし）';
      const phone = String(order.buyer?.phone ?? '').trim();
      const known = db.prepare('SELECT customer_id FROM orders WHERE key = ?').get(key);
      let id = known?.customer_id;
      if (!id) {
        const match = matchKey(order.buyer?.name, phone);
        id = match ? db.prepare('SELECT customer_id FROM match_keys WHERE key = ?').get(match)?.customer_id : undefined;
        if (!id) {
          id = insert(name, phone);
          if (match) db.prepare('INSERT INTO match_keys VALUES (?, ?)').run(match, id);
        }
      }
      db.prepare('INSERT INTO orders VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET total=excluded.total, cancelled=excluded.cancelled, email=excluded.email, items=excluded.items')
        .run(key, order.channel, String(order.number), id, order.placedAt, order.total ?? 0, order.cancelled ? 1 : 0,
          email(order.buyer?.email), JSON.stringify(order.lines || []));
      // 本店の会員登録の欄。モールのアドレスは中継用なので使わない。
      if (order.channel === 'shop' && order.member) saveProfile(id, order.member);
      return id;
    });
  }

  function saveProfile(id, member) {
    const before = get(id);
    const value = {
      wedding: member.weddingDate ?? before.wedding_date,
      groom: email(member.groomEmail ?? before.groom_email),
      bride: email(member.brideEmail ?? before.bride_email),
    };
    db.prepare('UPDATE customers SET wedding_date = ?, groom_email = ?, bride_email = ? WHERE id = ?').run(value.wedding, value.groom, value.bride, id);
    // 本人が「受け取る」にした分だけ同意あり。チェックがないことは、前の回答を消す理由にしない。
    if (member.consent && member.ownEmail) setConsent(id, member.ownEmail, 'yes');
  }

  function setConsent(id, address, state) {
    if (!['yes', 'no', 'asking'].includes(state)) fail('同意の状態が正しくありません');
    const at = now().toISOString();
    db.prepare('INSERT INTO consents VALUES (?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET customer_id=excluded.customer_id, state=excluded.state, answered_at=excluded.answered_at')
      .run(email(address), id, state, state === 'asking' ? at : null, state === 'asking' ? null : at);
  }

  // もう一人のアドレスへの確認は、同じアドレスに一度だけ。true のときだけ確認メールを作ってよい。
  function askOnce(id, address) {
    const to = email(address);
    const profile = get(id);
    if (![profile.groom_email, profile.bride_email].includes(to) || !to) fail('登録されていないアドレスです');
    return db.prepare("INSERT OR IGNORE INTO consents VALUES (?,?,'asking',?,NULL)").run(to, id, now().toISOString()).changes === 1;
  }

  const ordersOf = (id) => db.prepare('SELECT key, channel, number, placed_at, total, cancelled, items FROM orders WHERE customer_id = ? ORDER BY placed_at DESC').all(id)
    .map((o) => ({ ...o, cancelled: Boolean(o.cancelled), items: JSON.parse(o.items) }));

  function summary(row) {
    const orders = ordersOf(row.id);
    const live = orders.filter((o) => !o.cancelled);
    return {
      id: row.id, no: customerNo(row.id), name: row.name, phone: row.phone, weddingDate: row.wedding_date,
      count: live.length, total: live.reduce((sum, o) => sum + o.total, 0), last: live[0]?.placed_at || '',
      channels: [...new Set(orders.map((o) => o.channel))],
      merged: orders.length > 1, // 2件以上がまとまっている組は、切り離せる
      stage: row.stage || '（分析は後で）',
    };
  }

  function detail(id) {
    const row = get(id);
    return {
      ...summary(row), groomEmail: row.groom_email, brideEmail: row.bride_email,
      emails: db.prepare("SELECT DISTINCT email FROM orders WHERE customer_id = ? AND email <> ''").all(id).map((r) => r.email),
      consents: db.prepare('SELECT email, state, asked_at, answered_at FROM consents WHERE customer_id = ?').all(id),
      orders: ordersOf(id),
    };
  }

  function list(query = '') {
    const q = nameKey(query);
    return db.prepare('SELECT * FROM customers c WHERE EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.id) ORDER BY id DESC').all()
      .filter((c) => !q || nameKey(c.name).includes(q) || (phoneKey(query) && phoneKey(c.phone).includes(phoneKey(query)))
        || db.prepare('SELECT 1 FROM orders WHERE customer_id = ? AND (lower(number) = ? OR instr(email, ?) > 0)').get(c.id, q, q))
      .map(summary);
  }

  // 切り離す：選んだ注文を別の人にする。以後の新しい注文は元の人にまとまる。
  function detach(orderKey) {
    return transaction(db, () => {
      const order = db.prepare('SELECT customer_id FROM orders WHERE key = ?').get(orderKey) || fail('注文が見つかりません');
      if (ordersOf(order.customer_id).length < 2) fail('この人の注文は1件だけです');
      const from = get(order.customer_id);
      const id = insert(from.name, from.phone);
      db.prepare('UPDATE orders SET customer_id = ? WHERE key = ?').run(id, orderKey);
      return id;
    });
  }

  // まとめる：from の人の注文・対応記録・名寄せの手がかりを into に移す。
  function merge(into, from) {
    if (into === from) fail('同じお客さんです');
    return transaction(db, () => {
      const keep = get(into), gone = get(from);
      // 残す方が空の欄は、消える方の値を引き継ぐ。
      for (const column of ['wedding_date', 'groom_email', 'bride_email']) {
        if (!keep[column] && gone[column]) db.prepare(`UPDATE customers SET ${column} = ? WHERE id = ?`).run(gone[column], into);
      }
      for (const table of ['orders', 'cases', 'match_keys', 'consents']) db.prepare(`UPDATE ${table} SET customer_id = ? WHERE customer_id = ?`).run(into, from);
      db.prepare('DELETE FROM customers WHERE id = ?').run(from);
    });
  }

  const byEmail = (address) => {
    const ids = db.prepare('SELECT DISTINCT customer_id AS id FROM orders WHERE email = ?').all(email(address));
    return ids.length === 1 ? ids[0].id : null; // 同じアドレスが複数の人にあれば、人が選ぶ
  };

  return { ingest, setConsent, askOnce, saveProfile, detail, list, detach, merge, byEmail };
}

module.exports = { createCustomers, UserError, fail, matchKey, customerNo, email };

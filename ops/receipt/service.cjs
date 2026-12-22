'use strict';
// リンク・宛名・発行回数の台帳。注文そのものは持たず、getOrder で読むだけ。
const { DatabaseSync } = require('node:sqlite');
const { createHmac, createHash } = require('node:crypto');
const { breakdown, fail } = require('./money.cjs');
const { documentHtml } = require('./page.cjs');

const clean = (value, max, label) => {
  const text = String(value ?? '').normalize('NFC').trim();
  if (!text) fail(`${label}を入れてください`);
  if (/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(text)) fail(`${label}に使えない文字があります`);
  if ([...text].length > max) fail(`${label}は${max}文字までです`);
  return text;
};
// 代引きは運送会社の領収証があるので、店の領収書は出さない（納品書だけ）。
const noReceipt = (order, config) => config.noReceiptFor.some((word) => String(order.paymentMethod ?? '').includes(word));
const hash = (token) => createHash('sha256').update(token).digest('hex');

function createReceipts({ file, secret, config, getOrder, renderPdf, now = () => new Date() }) {
  if (!secret || secret.length < 32) throw new Error('リンク用の秘密の値が短すぎます（32文字以上）');
  if (!/^T\d{13}$/.test(config.registrationNumber)) throw new Error('登録番号は T と数字13桁');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS links (order_id TEXT PRIMARY KEY, generation INTEGER NOT NULL, '
    + 'token_hash TEXT NOT NULL UNIQUE, created TEXT NOT NULL, opened TEXT, addressee TEXT, honorific TEXT, note TEXT, total INTEGER) STRICT;'
    + 'CREATE TABLE IF NOT EXISTS issues (order_id TEXT NOT NULL, no INTEGER NOT NULL, at TEXT NOT NULL, addressee TEXT NOT NULL, honorific TEXT NOT NULL, note TEXT NOT NULL, PRIMARY KEY(order_id, no)) STRICT;'
    + 'CREATE TABLE IF NOT EXISTS changes (order_id TEXT NOT NULL, at TEXT NOT NULL, by TEXT NOT NULL, before TEXT, after TEXT NOT NULL) STRICT');
  const changed = db.prepare('INSERT INTO changes VALUES (?, ?, ?, ?, ?)');
  const row = db.prepare('SELECT * FROM links WHERE order_id = ?');
  const byHash = db.prepare('SELECT * FROM links WHERE token_hash = ?');
  const count = db.prepare('SELECT COUNT(*) AS n FROM issues WHERE order_id = ?');
  const issued = (orderId) => count.get(orderId).n;
  const honorificOf = (value) => (!value ? config.honorifics[0] : config.honorifics.includes(value) ? value : fail('敬称が正しくありません'));
  const named = (addressee, honorific) => (addressee === null ? null : `${addressee} ${honorific || config.honorifics[0]}`);
  // 番号そのものは保存しない。秘密の値があれば何度でも同じリンクを作れる。
  const tokenFor = (orderId, generation) => createHmac('sha256', secret).update(`receipt:v1:${generation}:${orderId}`).digest('base64url');
  const urlFor = (orderId, generation) => `${config.baseUrl}/r/${tokenFor(orderId, generation)}`;
  const allowed = (order) => order && config.channels.includes(order.channel) && !order.cancelled;

  async function link(orderId) {
    const order = await getOrder(orderId);
    if (!allowed(order)) return '';
    let saved = row.get(order.id);
    if (!saved) {
      db.prepare('INSERT OR IGNORE INTO links(order_id, generation, token_hash, created) VALUES (?, 1, ?, ?)')
        .run(order.id, hash(tokenFor(order.id, 1)), now().toISOString());
      saved = row.get(order.id);
    }
    return urlFor(order.id, saved.generation);
  }

  // リンクの番号から注文を引く。見つからない理由は外に出さない。
  async function open(token) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const saved = byHash.get(hash(token));
    if (!saved) return null;
    if (config.linkDays && now() - new Date(saved.created) > config.linkDays * 86_400_000) return null;
    const order = await getOrder(saved.order_id);
    if (!allowed(order)) return null;
    return { saved, order };
  }

  const paid = (order) => Boolean(order.paidAt) || config.paidAtOrder.includes(order.paymentMethod);

  async function view(token) {
    const found = await open(token);
    if (!found) return null;
    const { saved, order } = found;
    if (!saved.opened) db.prepare('UPDATE links SET opened = ? WHERE order_id = ?').run(now().toISOString(), order.id);
    return {
      order, sums: breakdown(order, config), paid: paid(order), issued: issued(order.id), noReceipt: noReceipt(order, config),
      addressee: saved.addressee, honorific: saved.honorific, note: saved.note,
    };
  }

  async function deliveryPdf(token) {
    const state = await view(token);
    if (!state) return null;
    return renderPdf(documentHtml({ kind: 'delivery', ...state, config, date: now() }));
  }

  // 発行は1件ずつ順番に行う（同時に押しても回数と宛名がずれない）。PDFが作れなければ数えない。
  let queue = Promise.resolve();
  function issue(token, input = {}) {
    const job = queue.then(async () => {
      const state = await view(token);
      if (!state) return null;
      const { order, sums } = state;
      if (state.noReceipt) fail('代金引換のご注文は、運送会社の領収証をご利用ください');
      if (!state.paid) fail('ご入金の確認後に領収書を出せます');
      const saved = row.get(order.id);
      if (saved.total !== null && saved.total !== sums.total) fail('最初の発行の後で金額が変わっています。お店にお問い合わせください');
      // 固定する設定なら最初の値のまま。固定しないなら、入力があれば入れ替える。
      const choose = (locked, before, typed, fallback, label) => (locked && before !== null ? before : clean(typed || before || fallback, 40, label));
      const addressee = choose(config.lockAddressee, saved.addressee, input.addressee, order.buyer?.name, '宛名');
      const honorific = honorificOf(config.lockAddressee && saved.honorific ? saved.honorific : input.honorific || saved.honorific);
      const note = choose(config.lockNote, saved.note, input.note, config.defaultNote, '但し書き');
      const no = issued(order.id) + 1;
      const pdf = await renderPdf(documentHtml({ kind: 'receipt', order, sums, addressee, honorific, note, reissue: no > 1, config, date: now() }));
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('UPDATE links SET addressee = ?, honorific = ?, note = ?, total = ? WHERE order_id = ?').run(addressee, honorific, note, sums.total, order.id);
        db.prepare('INSERT INTO issues VALUES (?, ?, ?, ?, ?, ?)').run(order.id, no, now().toISOString(), addressee, honorific, note);
        if (saved.addressee !== null && named(saved.addressee, saved.honorific) !== named(addressee, honorific)) changed.run(order.id, now().toISOString(), 'お客さん', named(saved.addressee, saved.honorific), named(addressee, honorific));
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      return { pdf, no };
    });
    queue = job.catch(() => {});
    return job;
  }

  // スタッフ用：お客さんに頼まれた宛名の直し。発行の回数は増えない（出し直しには再発行の印が付く）。
  function setAddressee(orderId, value, by, honorific) {
    const job = queue.then(async () => {
      const addressee = clean(value, 40, '宛名');
      if (!await link(orderId)) fail('この注文は領収書の対象ではありません');
      const saved = row.get(orderId);
      const title = honorificOf(honorific || saved.honorific);
      db.prepare('UPDATE links SET addressee = ?, honorific = ? WHERE order_id = ?').run(addressee, title, orderId);
      changed.run(orderId, now().toISOString(), clean(by, 40, '担当者'), named(saved.addressee, saved.honorific), named(addressee, title));
    });
    queue = job.catch(() => {});
    return job;
  }
  const history = (orderId) => ({
    issues: db.prepare('SELECT no, at, addressee, honorific, note FROM issues WHERE order_id = ? ORDER BY no').all(orderId),
    changes: db.prepare('SELECT at, by, before, after FROM changes WHERE order_id = ? ORDER BY rowid').all(orderId),
  });

  // スタッフ用：古いリンクを使えなくする。宛名と発行回数はそのまま。
  function renew(orderId) {
    const saved = row.get(orderId) || fail('まだリンクがありません');
    const generation = saved.generation + 1;
    db.prepare('UPDATE links SET generation = ?, token_hash = ?, created = ?, opened = NULL WHERE order_id = ?')
      .run(generation, hash(tokenFor(orderId, generation)), now().toISOString(), orderId);
    return urlFor(orderId, generation);
  }

  function status(orderId) {
    const saved = row.get(orderId);
    if (!saved) return null;
    return { url: urlFor(orderId, saved.generation), issued: issued(orderId), opened: saved.opened, addressee: saved.addressee, honorific: saved.honorific, note: saved.note };
  }

  const label = (order) => (noReceipt(order, config) ? '納品書' : '領収書');

  return { label, link, view, deliveryPdf, issue, setAddressee, history, renew, status, close: () => db.close() };
}

// 受注メールの差し込み「領収書のリンク」に渡す。
async function withReceiptUrls(orders, receipts) {
  return Promise.all(orders.map(async (o) => ({ ...o, receiptUrl: await receipts.link(o.id), receiptLabel: receipts.label(o) })));
}

module.exports = { createReceipts, withReceiptUrls };

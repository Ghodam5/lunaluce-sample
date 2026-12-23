'use strict';
// 受注メールと発送ボタンの画面（試作）。箱チェック完了 → ヤマトに渡して半券を確認 → 発送ボタン。
// メールは見本を表示するだけで、送る入口はない。
const http = require('node:http');
const { UserError } = require('../enclosure/enclosure.cjs');
const { shippingJobs, receivedJob } = require('../ordermail/shipments.cjs');
const { estimate } = require('../ordermail/estimate.cjs');
const split = require('../ordersplit/split.cjs');

const escape = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const hidden = (name, value) => `<input type="hidden" name="${name}" value="${escape(value)}">`;
const clock = (iso) => new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
const form = (action, order, box, inner, button) => `<form method="post" action="${action}">${hidden('order', order)}${hidden('box', box)}${inner}<button>${button}</button></form>`;
const tick = (name, value, label) => `<label><input type="checkbox" name="${name}" value="${escape(value)}" required> ${escape(label)}</label>`;
const show = (mail, title) => `<details><summary>${escape(title)}　宛先 ${escape(mail.to ?? mail.recipient)}</summary><p>件名：${escape(mail.subject)}</p><pre>${escape(mail.body)}</pre></details>`;

const layout = (title, body, message = '') => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><style>
body{font-family:system-ui,sans-serif;margin:0 auto;max-width:800px;padding:12px;line-height:1.6}section,details{border:1px solid #ccc;border-radius:4px;padding:6px 12px;margin:10px 0}pre{white-space:pre-wrap;font:inherit}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:4px 8px;text-align:left}label{display:block;margin:8px 0}input[type=checkbox]{width:20px;height:20px;vertical-align:middle}button{font:inherit;padding:8px 18px}.note{background:#fff0c2;padding:6px}</style></head><body>
<nav><a href="/">発送</a>　<a href="/mail">受注メール</a></nav><h1>${escape(title)}</h1>${message ? `<p class="note">${escape(message)}</p>` : ''}${body}</body></html>`;

// このヘッダーは Caddy の後ろでだけ信じられる。このサーバーを直接外に出さない。
function omsLogin(req) {
  const user = String(req.headers['x-oms-user'] || '').trim();
  const role = String(req.headers['x-oms-role'] || '').trim();
  return user && ['admin', 'staff', 'worker'].includes(role) ? { user, role } : null;
}

// orders は注文の一覧、plans は分けた注文の便、receipts() は伝票番号の一覧を返す。
function makeServer({ ship, enclosures, orders, plans = {}, receipts, outbox, config, estimateContext, identify = omsLogin, onError = () => {} }) {
  const orderOf = (id) => orders.find((o) => o.id === id) || (() => { throw new UserError('注文がありません'); })();
  const planOf = (order) => plans[order.id] || split.createPlan(order);
  const stopped = (order) => (order.cancelled ? 'キャンセルの注文' : order.hold ? '保留の注文' : '');

  // 出荷を確定した便で、伝票番号がある分だけ下書きを残す。何度呼んでも便ごとに1通。
  function makeDrafts() {
    const made = shippingJobs(orders, plans, receipts(), config, ship.list());
    const preview = outbox.preview(made.jobs);
    return { ...ship.saveDrafts(preview.ready), blocked: preview.blocked };
  }

  function boxStatus(order, box) {
    const confirmed = ship.list().find((c) => c.orderId === order.id && c.no === box.no);
    if (box.shipped && confirmed) return { key: 'shipped', label: `発送済み（${confirmed.by}・${clock(confirmed.shippedAt)}）` };
    if (box.shipped) return { key: 'check', label: '出荷の記録が合いません（人が確認）' };
    if (stopped(order)) return { key: 'stopped', label: `${stopped(order)}（出荷しない）` };
    const p = ship.packed(order.id, box.no);
    if (p?.valid) return { key: 'packed', label: `箱チェック完了（${p.by}・${clock(p.at)}）`, confirmed };
    return { key: 'open', label: p ? '中身が変わったので、箱チェックをやり直し' : '箱チェック前', confirmed };
  }

  function listPage() {
    const rows = orders.flatMap((o) => enclosures.view(o.id).boxes.map((b) => `<tr><td><a href="/order?id=${encodeURIComponent(o.id)}">${escape(o.number)}</a></td><td>${escape(o.buyer.name)}</td><td>箱${b.no}</td><td>${escape(boxStatus(o, b).label)}</td></tr>`));
    return layout('発送', `<p>箱チェック → ヤマトに渡して半券を確認 → 発送ボタン。</p><table><tr><th>注文番号</th><th>お客さん</th><th>箱</th><th>状態</th></tr>${rows.join('')}</table>`);
  }

  function orderPage(id, message) {
    const order = orderOf(id);
    const view = enclosures.view(id);
    const tracking = receipts().filter((r) => r.orderId === id);
    const boxes = view.boxes.map((b) => {
      const status = boxStatus(order, b);
      const numbers = tracking.filter((r) => r.no === b.no).map((r) => r.tracking);
      let act = '';
      if (status.key === 'open') {
        const steps = enclosures.cardSteps(id).filter((s) => s.id.startsWith(`enc-b${b.no}-`));
        act = form('/pack', id, b.no, steps.map((s) => tick('step', s.id, s.label)).join(''), '箱チェック完了');
      } else if (status.key === 'packed') {
        act = form('/ship', id, b.no, tick('yamato', '1', 'ヤマトが読み取り、半券を受け取った'), '発送ボタン');
      }
      const undone = status.confirmed ? '<p class="note">この箱は一度出荷確定したあと、取り消されています。前の確定の記録とメールの下書きは残っています。</p>' : '';
      return `<section><h2>箱${b.no}</h2><p><strong>${escape(status.label)}</strong></p><ul>${b.lines.map((l) => `<li>${escape(l.name)} × ${l.quantity}</li>`).join('')}</ul>
        <p>伝票番号：${numbers.length ? escape(numbers.join('、')) : 'まだ入っていません（入るまで発送メールは作りません）'}</p>${undone}${act}</section>`;
    });
    const drafts = ship.drafts().filter((d) => d.key.startsWith(`shipped:${id}:`));
    return layout(`注文 ${order.number}`, `<p>${escape(order.buyer.name)} 様</p>${boxes.join('')}
      <h2>発送メール（下書き。送っていません）</h2>${drafts.map((d) => show(d, d.key.split(':').pop() === 'all' ? '全部の箱' : `箱${d.key.split(':').pop()}`)).join('') || '<p>まだありません。</p>'}`, message);
  }

  function mailPage() {
    const { changed, blocked } = makeDrafts();
    const jobs = orders.map((o) => receivedJob(o, estimate(o, planOf(o), estimateContext)));
    const received = outbox.preview(jobs);
    const number = (key) => orders.find((o) => o.id === key.split(':')[1])?.number ?? key;
    const list = (items, text) => (items.length ? `<ul>${items.map((i) => `<li>${text(i)}</li>`).join('')}</ul>` : '');
    return layout('受注メール', `<p class="note">見本の表示だけで、送るボタンはありません。</p>
      <h2>受注メール（${received.count}通）</h2>${received.ready.map((r) => show(r.mail, number(r.key))).join('')}
      <h3>出せないもの</h3>${list(received.blocked, (b) => `${escape(number(b.key))}：${escape(b.blocked)}`) || '<p>ありません。</p>'}
      <h2>発送メールの下書き</h2>${ship.drafts().map((d) => show(d, number(d.key))).join('') || '<p>まだありません。</p>'}
      ${list(blocked, (b) => `${escape(number(b.key))}：${escape(b.blocked)}`)}
      ${list(changed, (key) => `${escape(number(key))}：下書きの後で宛先か伝票番号が変わりました（人が確認）`)}`);
  }

  const reply = (res, status, body, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', ...extra });
    res.end(body);
  };
  const read = (req) => new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 100000) { reject(new UserError('大きすぎます')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://local');
      const me = identify(req);
      if (!me) return reply(res, 401, 'OMSにログインしてください', { 'WWW-Authenticate': 'Basic realm="oms-ship", charset="UTF-8"' });
      if (req.method === 'GET') {
        if (url.pathname === '/') return reply(res, 200, listPage());
        if (url.pathname === '/order') return reply(res, 200, orderPage(url.searchParams.get('id') || '', url.searchParams.has('done') ? '保存しました' : ''));
        if (url.pathname === '/mail') return reply(res, 200, mailPage());
        return reply(res, 404, layout('見つかりません', ''));
      }
      if (req.headers.origin !== `http://${req.headers.host}` && req.headers.origin !== `https://${req.headers.host}`) return reply(res, 403, 'forbidden');
      const f = new URLSearchParams(await read(req));
      const order = orderOf(f.get('order') || '');
      const box = Number(f.get('box'));
      if (stopped(order)) throw new UserError(`${stopped(order)}は出荷できません`);
      if (url.pathname === '/pack') ship.pack(order.id, { box, checked: f.getAll('step'), by: me.user });
      else if (url.pathname === '/ship') {
        // チェックの内容は画面からは受け取らず、保存した記録を使う。
        const p = ship.packed(order.id, box);
        if (!p?.valid) throw new UserError('先に「箱チェック完了」をしてください');
        ship.confirm(order.id, { box, checked: p.checked, by: me.user, yamatoReceived: f.get('yamato') === '1' });
        makeDrafts();
      } else return reply(res, 404, layout('見つかりません', ''));
      res.writeHead(303, { Location: `/order?id=${encodeURIComponent(order.id)}&done=1` });
      return res.end();
    } catch (error) {
      onError(error);
      return reply(res, 400, layout('できませんでした', '<p><a href="/">発送の一覧へ</a></p>', error.message));
    }
  });
}

module.exports = { makeServer, omsLogin };

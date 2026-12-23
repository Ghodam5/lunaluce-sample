'use strict';
// 社内の人の画面と、OMSから呼ぶ入口。画面は Basic 認証、入口は Bearer の合言葉。
const http = require('node:http');
const crypto = require('node:crypto');
const { UserError, Blocked, CHANNELS } = require('./enclosure.cjs');

const escape = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const same = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());
const field = (label, name, value = '', extra = '') => `<label>${label} <input name="${name}" value="${escape(value)}" ${extra}></label>`;
const check = (label, name, value, on) => `<label class="c"><input type="checkbox" name="${name}" value="${escape(value)}"${on ? ' checked' : ''}> ${escape(label)}</label>`;
const form = (action, inner, button) => `<form method="post" action="${action}">${inner}<button>${button}</button></form>`;

const layout = (title, body, message = '') => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><style>
body{font-family:system-ui,sans-serif;margin:0 auto;max-width:900px;padding:12px;line-height:1.6}table{border-collapse:collapse;width:100%;display:block;overflow-x:auto}td,th{border:1px solid #ccc;padding:4px 8px;text-align:left}
.low{background:#fde2e2}label{display:block;margin:6px 0}label.c{display:inline-block;margin-right:12px}input,textarea{font:inherit;padding:4px}button{font:inherit;padding:4px 14px}.note{background:#fff0c2;padding:6px}details{margin:8px 0}</style></head><body>
<nav><a href="/">封入物と条件</a></nav><h1>${escape(title)}</h1>${message ? `<p class="note">${escape(message)}</p>` : ''}${body}</body></html>`;

function itemForm(it = {}) {
  return form('/item', `<input type="hidden" name="id" value="${it.id || ''}">${field('名前', 'name', it.name, 'required maxlength="24"')}
    <div>入れてよい販路：${Object.entries(CHANNELS).map(([k, v]) => check(v, 'channels', k, (it.channels || ['shop']).includes(k))).join('')}</div>
    ${it.shopOnly ? '<p class="note">本店への案内なので、本店の注文にしか入れられません。</p>' : check('本店への案内（LINE・本店クーポン・本店のURL）。本店の注文だけになり、あとで外せません', 'shopOnly', '1', false)}
    <div>${check('クーポン', 'coupon', '1', it.coupon)}</div>${field('期限', 'expires', it.expires, 'type="date"')}${field('条件', 'terms', it.terms, 'maxlength="500"')}
    ${it.id ? '' : field('残りの数', 'stock', 0, 'type="number" min="0"')}${field('この数以下で知らせる', 'low', it.low ?? 50, 'type="number" min="0"')}
    <div>${check('使う', 'active', '1', it.active ?? true)}</div>`, '保存');
}

function ruleForm(items, r = {}) {
  return form('/rule', `<input type="hidden" name="id" value="${r.id || ''}">${field('条件の名前', 'name', r.name, 'required maxlength="40"')}${field('優先（小さいほど上）', 'priority', r.priority ?? 50, 'type="number" min="0"')}
    <div>${check('追加の条件（上の条件に当てはまっても、これも足す）', 'extra', '1', r.extra)}</div>
    <div>販路：${Object.entries(CHANNELS).map(([k, v]) => check(v, 'channels', k, (r.channels || []).includes(k))).join('')}</div>
    ${field('購入回数（以上。0は指定なし）', 'minCount', r.minCount ?? 0, 'type="number" min="0"')}${field('購入回数（以下。0は指定なし）', 'maxCount', r.maxCount ?? 0, 'type="number" min="0"')}
    ${field('商品（商品コードか名前の一部。「、」で区切る）', 'products', (r.products || []).join('、'))}${field('合計金額（以上。円）', 'minTotal', r.minTotal ?? 0, 'type="number" min="0"')}
    <div>入れるもの：${items.map((i) => check(i.name, 'items', i.id, (r.items || []).includes(i.id))).join('')}</div>`, '保存');
}

function mainPage(store, message) {
  const items = store.items();
  const names = (ids) => ids.map((id) => items.find((i) => i.id === id)?.name).join('、');
  const alerts = store.held().map((m) => `<div class="note">チェックがなく出荷を止めています：<a href="/order?id=${encodeURIComponent(m.id)}">${escape(m.id)}</a>（${escape(m.items.join('、'))}）。スマホの作業画面でチェックすると解けます。</div>`).join('');
  const waiting = store.unshipRequests().filter((r) => r.status === 'pending').map((r) => `<div class="note">出荷の取り消しが承認待ちです：<a href="/order?id=${encodeURIComponent(r.orderId)}">${escape(r.orderId)}</a>（申請：${escape(r.by)}）。承認はOMSで別のスーパーユーザーがします。</div>`).join('');
  return layout('封入物と条件', `${waiting}${alerts}<h2>封入物</h2><table><tr><th>名前</th><th>残り</th><th>発送前に使う分</th><th>入れてよい販路</th><th>期限・条件</th></tr>${items.map((i) =>
    `<tr${i.lowNow ? ' class="low"' : ''}><td>${escape(i.name)}${i.active ? '' : '（使わない）'}</td><td>${i.stock}${form('/stock', `<input type="hidden" name="id" value="${i.id}"><input name="stock" type="number" min="0" value="${Math.max(i.stock, 0)}" aria-label="残りの数">`, '数え直した')}</td><td>${i.reserved}</td><td>${i.channels.map((c) => CHANNELS[c]).join('・')}</td><td>${escape(i.expires)} ${escape(i.terms)}</td></tr>`).join('')}</table>
    ${items.map((i) => `<details><summary>「${escape(i.name)}」を直す</summary>${itemForm(i)}</details>`).join('')}<details><summary>封入物を足す</summary>${itemForm()}</details>
    <h2>条件</h2><p>普通の条件は一番上の1つだけ使い、「追加」の条件は当てはまるものを全部足します。</p>
    ${store.rules().map((r) => `<details><summary>${r.priority}　${escape(r.name)}${r.extra ? '（追加）' : ''}${r.active ? '' : '（止めている）'}：${escape(names(r.items))}</summary>${ruleForm(items, r)}${form('/toggle', `<input type="hidden" name="id" value="${r.id}"><input type="hidden" name="on" value="${r.active ? 0 : 1}">`, r.active ? '止める' : 'また使う')}</details>`).join('')}
    <details><summary>条件を足す</summary>${ruleForm(items)}</details>`, message);
}

function orderPage(store, id, message) {
  const v = store.view(id);
  const all = store.items().filter((i) => i.active && (v.channel ? i.channels.includes(v.channel) : !i.shopOnly));
  return layout(`注文 ${id} に入れるもの`, `<p>販路：${escape(CHANNELS[v.channel] || '不明')}／${v.manual ? `手で変更（${escape(v.manual)}）` : `自動（${escape(v.rules.join('、') || '当てはまる条件なし')}）`}${v.shipped ? '／発送済み' : v.started ? '／一部の箱を発送' : ''}</p>
    ${v.warnings.map((w) => `<p class="note">${escape(w)}</p>`).join('')}<ul>${v.items.map((i) => `<li>${escape(i.name)}${i.coupon ? `（期限 ${escape(i.expires || '未定')}）` : ''}</li>`).join('') || '<li>なし</li>'}</ul>
    <h2>箱と納品書</h2><ul>${v.boxes.map((b) => `<li>箱${b.no}${b.shipped ? '（発送済み）' : ''}：${escape(b.lines.map((l) => `${l.name}×${l.quantity}`).join('、'))}</li>`).join('')}</ul><p><a href="/slips?id=${encodeURIComponent(id)}">箱ごとの納品書を開く（見本）</a></p>
    ${v.started ? '' : `<h2>この注文だけ変える</h2>${form('/order', `<input type="hidden" name="order" value="${escape(id)}">${all.map((i) => check(i.name, 'items', i.id, v.items.some((x) => x.id === i.id))).join('')}${field('担当者の名前', 'by', '', 'required maxlength="40"')}`, '変える')}
    ${v.manual ? form('/order-reset', `<input type="hidden" name="order" value="${escape(id)}">`, '自動に戻す') : ''}`}`, message);
}

// 箱ごとに1枚。その箱の商品だけ。お店のURLは載せない。金額は、直接届けるギフトのときは載せない。
const money = (n) => `${n.toLocaleString('ja-JP')}円`;
function slipsPage(store, id) {
  const v = store.view(id);
  const many = v.boxes.length > 1;
  const sheet = (b, first) => {
    const rows = b.lines.map((l) => `<tr><td>${escape(l.name)}</td><td>${l.quantity}</td>${v.priced ? `<td>${money(l.price)}</td><td>${money(l.price * l.quantity)}</td>` : ''}</tr>`).join('');
    let sums = '';
    if (v.priced) {
      if (many) sums += `<p>この箱の商品の計：${money(b.lines.reduce((s, l) => s + l.price * l.quantity, 0))}</p>`;
      if (first) {
        const fees = [['送料', v.fees.shippingFee], ['代引手数料', v.fees.codFee], ['値引き', -v.fees.discount]].filter(([, n]) => n).map(([k, n]) => `${k}：${money(n)}<br>`).join('');
        sums += `<p>${fees}<b>ご注文の合計（税込）：${money(v.total)}</b></p>`;
      }
    }
    return `<section><h1>納品書</h1><p>注文番号：${escape(id)}${many ? `　分けて送るうちの箱${b.no}` : ''}</p><table><tr><th>商品</th><th>数</th>${v.priced ? '<th>単価（税込）</th><th>金額</th>' : ''}</tr>${rows}</table>${sums}</section>`;
  };
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>納品書 ${escape(id)}</title><style>body{font-family:system-ui,sans-serif}section{page-break-after:always;max-width:600px;margin:24px auto}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:4px 8px;text-align:left}</style></head><body>${v.boxes.map((b, i) => sheet(b, i === 0)).join('')}</body></html>`;
}

function makeServer({ store, staffToken, apiToken, onError = () => {} }) {
  for (const t of [staffToken, apiToken]) if (!t || t.length < 32) throw new Error('32文字以上の合言葉が必要です');
  const read = (req) => new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 100000) { reject(new UserError('大きすぎます')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
  const reply = (res, status, body, type = 'text/html; charset=utf-8', extra = {}) => {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', ...extra });
    res.end(body);
  };
  const json = (res, body) => reply(res, 200, JSON.stringify(body), 'application/json');

  return http.createServer(async (req, res) => {
    const api = req.url.startsWith('/api/');
    try {
      const url = new URL(req.url, 'http://local');
      if (api) {
        if (!same((req.headers.authorization || '').replace(/^Bearer /, ''), apiToken)) return reply(res, 401, 'unauthorized', 'text/plain');
        let data = {};
        if (req.method === 'POST') {
          try { data = JSON.parse(await read(req)); } catch { throw new UserError('JSONが読めません'); }
        }
        if (req.method === 'POST' && url.pathname === '/api/orders') {
          const v = store.assign(data);
          return json(res, { ...v, steps: store.cardSteps(v.id) });
        }
        const id = url.searchParams.get('id') || '';
        if (req.method === 'GET' && url.pathname === '/api/card-steps') return json(res, { steps: store.cardSteps(id), warnings: store.view(id).warnings });
        const how = { box: data.box, checked: Array.isArray(data.checked) ? data.checked : [] };
        if (req.method === 'POST' && url.pathname === '/api/ship-check') return json(res, store.check(String(data.id), how));
        // 半券の確認なしで発送にする入口は閉じた。発送にするのは出荷確定（../shipconfirm）だけ。
        if (req.method === 'POST' && url.pathname === '/api/ship') return reply(res, 410, JSON.stringify({ error: 'この入口は使えません。半券を確かめて出荷確定してください' }), 'application/json');
        // 取り消しは申請と承認の2段。by と role は、呼ぶ側（OMS）がログインから入れる。
        if (req.method === 'POST' && url.pathname === '/api/unship') return json(res, { requested: store.unship(String(data.id), { box: data.box, by: data.by }) });
        if (req.method === 'POST' && url.pathname === '/api/unship/decide') return json(res, { decided: store.decideUnship(data.id, { by: data.by, role: data.role, approve: data.approve === true }) });
        if (req.method === 'GET' && url.pathname === '/api/unship/requests') return json(res, { requests: store.unshipRequests() });
        return reply(res, 404, 'not found', 'text/plain');
      }
      const password = Buffer.from((req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString('utf8').split(':').slice(1).join(':');
      if (!same(password, staffToken)) return reply(res, 401, 'パスワードが必要です', 'text/plain; charset=utf-8', { 'WWW-Authenticate': 'Basic realm="oms-enclosure", charset="UTF-8"' });
      if (req.method === 'GET') {
        const message = url.searchParams.has('done') ? '保存しました' : '';
        if (url.pathname === '/') return reply(res, 200, mainPage(store, message));
        if (url.pathname === '/slips') return reply(res, 200, slipsPage(store, url.searchParams.get('id') || ''));
        if (url.pathname === '/order') return reply(res, 200, orderPage(store, url.searchParams.get('id') || '', message));
        return reply(res, 404, layout('見つかりません', ''));
      }
      if (req.headers.origin !== `http://${req.headers.host}` && req.headers.origin !== `https://${req.headers.host}`) return reply(res, 403, 'forbidden', 'text/plain');
      const f = new URLSearchParams(await read(req));
      const g = (name) => f.get(name) ?? '';
      let back = '/?done=1';
      if (url.pathname === '/item') store.saveItem({ id: g('id'), name: g('name'), channels: f.getAll('channels'), shopOnly: f.has('shopOnly'), coupon: f.has('coupon'), expires: g('expires'), terms: g('terms'), stock: g('stock'), low: g('low'), active: f.has('active') });
      else if (url.pathname === '/stock') store.setStock(Number(g('id')), g('stock'), '数え直した');
      else if (url.pathname === '/rule') store.saveRule({ id: g('id'), name: g('name'), priority: g('priority'), extra: f.has('extra'), channels: f.getAll('channels'), minCount: g('minCount'), maxCount: g('maxCount'), products: g('products').split(/[、,]/), minTotal: g('minTotal'), items: f.getAll('items'), active: g('id') ? store.rules().find((r) => r.id === Number(g('id')))?.active : true });
      else if (url.pathname === '/toggle') store.toggleRule(Number(g('id')), g('on') === '1');
      else if (url.pathname === '/order' || url.pathname === '/order-reset') {
        if (url.pathname === '/order') store.setManual(g('order'), f.getAll('items'), g('by'));
        else store.resetManual(g('order'));
        back = `/order?id=${encodeURIComponent(g('order'))}&done=1`;
      } else return reply(res, 404, layout('見つかりません', ''));
      res.writeHead(303, { Location: back });
      return res.end();
    } catch (error) {
      const known = error instanceof UserError;
      if (!known) onError(error);
      const message = known ? error.message : 'エラーが起きました';
      const status = error instanceof Blocked ? 409 : known ? 400 : 500;
      return api ? reply(res, status, JSON.stringify({ error: message, missing: error.missing }), 'application/json') : reply(res, known ? 400 : 500, layout('できませんでした', '<p><a href="/">最初に戻る</a></p>', message));
    }
  });
}

module.exports = { makeServer };

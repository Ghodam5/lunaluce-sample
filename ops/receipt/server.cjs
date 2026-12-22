'use strict';
// お客さんの画面と、WelcartのマイページがリンクをもらうAPI。リンクの番号は記録に出さない。
const { createServer } = require('node:http');
const { timingSafeEqual, createHash } = require('node:crypto');
const { customerPage, staffPage } = require('./page.cjs');
const { ReceiptError } = require('./money.cjs');

const HEADERS = {
  'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};
const digest = (s) => createHash('sha256').update(String(s)).digest();

async function body(req, max = 4096) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw new ReceiptError('送られた内容が大きすぎます');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function makeServer({ receipts, config, apiToken, staffToken, findOrderId, onError = (e) => console.error('receipt error:', e.message) }) {
  if (!apiToken || apiToken.length < 32) throw new Error('APIの合言葉が短すぎます（32文字以上）');
  const send = (res, status, type, data, extra = {}) => { res.writeHead(status, { ...HEADERS, 'Content-Type': type, ...extra }); res.end(data); };
  const html = (res, status, data) => send(res, status, 'text/html; charset=utf-8', data);
  const json = (res, status, data) => send(res, status, 'application/json; charset=utf-8', JSON.stringify(data));
  const file = (res, name, pdf) => send(res, 200, 'application/pdf', pdf, { 'Content-Disposition': `attachment; filename="${name}.pdf"` });
  const gone = (res) => html(res, 404, '<!doctype html><meta charset="utf-8"><p>このページは開けません。</p>');

  // スタッフの画面（仮の入口。本番はOMSのログインにつなぐ）。合言葉を渡していないサーバーには存在しない。
  async function staff(req, res) {
    const [, encoded = ''] = /^Basic (.+)$/.exec(req.headers.authorization || '') || [];
    const [user, ...rest] = Buffer.from(encoded, 'base64').toString('utf8').split(':');
    if (!timingSafeEqual(digest(rest.join(':')), digest(staffToken))) return send(res, 401, 'text/plain; charset=utf-8', 'login', { 'WWW-Authenticate': 'Basic realm="staff", charset="UTF-8"' });
    // Origin を受け取れるように、この画面だけ同じサイト内には出どころを伝える。
    const reply = (status, message) => send(res, status, 'text/html; charset=utf-8', staffPage(config, message), { 'Referrer-Policy': 'same-origin' });
    if (req.method === 'GET') return reply(200);
    if (req.method !== 'POST' || req.headers.origin !== new URL(config.baseUrl).origin) return reply(403, 'この画面から送り直してください');
    try {
      const form = new URLSearchParams(await body(req));
      const id = await findOrderId(String(form.get('number') || '').trim());
      if (!id) return reply(400, 'その注文番号は見つかりません');
      await receipts.setAddressee(id, form.get('addressee'), user || 'staff', form.get('honorific'));
      return reply(200, '宛名を直しました');
    } catch (error) {
      if (!(error instanceof ReceiptError)) throw error;
      return reply(400, error.message);
    }
  }

  async function handle(req, res) {
    const { pathname } = new URL(req.url, 'http://local');
    if (pathname === '/staff' && staffToken && findOrderId) return staff(req, res);
    if (pathname === '/api/links' && req.method === 'POST') {
      if (!timingSafeEqual(digest(req.headers.authorization), digest(`Bearer ${apiToken}`))) return json(res, 403, { error: 'forbidden' });
      let ids;
      try { ids = JSON.parse(await body(req)).orderIds; } catch { ids = null; }
      if (!Array.isArray(ids) || ids.length > 100 || !ids.every((id) => typeof id === 'string' && /^\d{1,20}$/.test(id))) return json(res, 400, { error: 'bad request' });
      const links = {};
      for (const id of ids) {
        const url = await receipts.link(id);
        if (url) links[id] = url;
      }
      return json(res, 200, { links });
    }
    const match = /^\/r\/([A-Za-z0-9_-]{43})(\/delivery\.pdf|\/receipt)?$/.exec(pathname);
    if (!match) return gone(res);
    const [, token, action] = match;
    const page = async (status, message) => {
      const state = await receipts.view(token);
      return state ? html(res, status, customerPage({ token, state, config, message })) : gone(res);
    };
    try {
      if (!action && req.method === 'GET') return await page(200);
      if (action === '/delivery.pdf' && req.method === 'GET') {
        const pdf = await receipts.deliveryPdf(token);
        return pdf ? file(res, 'delivery-note', pdf) : gone(res);
      }
      if (action === '/receipt' && req.method === 'POST') {
        const form = new URLSearchParams(await body(req));
        const result = await receipts.issue(token, { addressee: form.get('addressee'), honorific: form.get('honorific'), note: form.get('note') });
        return result ? file(res, 'receipt', result.pdf) : gone(res);
      }
      return gone(res);
    } catch (error) {
      if (!(error instanceof ReceiptError)) throw error;
      // 金額が合わない注文は画面も出せない。
      try { return await page(400, error.message); } catch { return html(res, 409, '<!doctype html><meta charset="utf-8"><p>この注文の書類はまだ出せません。お店にお問い合わせください。</p>'); }
    }
  }

  return createServer((req, res) => handle(req, res).catch((error) => {
    onError(error);
    if (!res.headersSent) html(res, 500, '<!doctype html><meta charset="utf-8"><p>ただいま表示できません。</p>');
  }));
}

module.exports = { makeServer };

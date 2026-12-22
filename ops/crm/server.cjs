'use strict';
// 社内の人だけが使う画面。パスワードは Basic 認証。CSV は別のパスワード（顧客情報を見られる人）。
const http = require('node:http');
const crypto = require('node:crypto');
const page = require('./page.cjs');
const { fail, UserError } = require('./customers.cjs');

const same = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());
const basicPassword = (req) => Buffer.from((req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString('utf8').split(':').slice(1).join(':');
const cell = (value) => {
  const text = String(value ?? '');
  return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`; // 表計算の数式にさせない
};

function makeServer({ db, cases, customers, config, staffToken, adminToken, apiToken, onError = () => {} }) {
  for (const t of [staffToken, adminToken, apiToken]) if (!t || t.length < 32) throw new Error('32文字以上の合言葉が必要です');

  const read = (req) => new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 200000) { reject(new UserError('大きすぎます')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
  const reply = (res, status, body, type = 'text/html; charset=utf-8', extra = {}) => {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', ...extra });
    res.end(body);
  };
  const go = (res, to) => { res.writeHead(303, { Location: to }); res.end(); };

  return http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url, 'http://local');
      const path = url.pathname;
      // 取り込みの入口（注文・お問い合わせ）。画面とは別の合言葉。
      if (req.method === 'POST' && (path === '/api/orders' || path === '/api/messages')) {
        if (!same((req.headers.authorization || '').replace(/^Bearer /, ''), apiToken)) return reply(res, 401, 'unauthorized', 'text/plain');
        let data;
        try { data = JSON.parse(await read(req)); } catch { fail('JSONが読めません'); }
        const result = path === '/api/orders' ? { customerId: customers.ingest(data) } : await cases.intake(data);
        return reply(res, 200, JSON.stringify(result), 'application/json');
      }
      if (path === '/customers.csv') {
        if (!same(basicPassword(req), adminToken)) return reply(res, 401, '顧客情報を見られる人のパスワードが必要です', 'text/plain; charset=utf-8', { 'WWW-Authenticate': 'Basic realm="customer-data", charset="UTF-8"' });
        const rows = [['番号', '名前', '電話', '購入回数', '合計金額', '最後に買った日', '式の日'], ...customers.list().map((c) => [c.no, c.name, c.phone, c.count, c.total, c.last, c.weddingDate])];
        return reply(res, 200, `\ufeff${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`, 'text/csv; charset=utf-8', { 'Content-Disposition': 'attachment; filename="customers.csv"' });
      }
      const password = basicPassword(req);
      // 削除は顧客情報を扱える人だけ。
      if (path === '/retention' && !same(password, adminToken)) return reply(res, 401, '顧客情報を見られる人のパスワードが必要です', 'text/plain; charset=utf-8', { 'WWW-Authenticate': 'Basic realm="customer-data", charset="UTF-8"' });
      if (!same(password, staffToken) && !same(password, adminToken)) return reply(res, 401, 'パスワードが必要です', 'text/plain; charset=utf-8', { 'WWW-Authenticate': 'Basic realm="oms-crm", charset="UTF-8"' });
      if (req.method === 'GET') return await show(res, url);
      if (req.method !== 'POST') return reply(res, 405, 'method not allowed', 'text/plain');
      // ほかのサイトに置かれたボタンで操作されないようにする。
      if (req.headers.origin !== `http://${req.headers.host}` && req.headers.origin !== `https://${req.headers.host}`) return reply(res, 403, 'forbidden', 'text/plain');
      return await act(res, path, new URLSearchParams(await read(req)));
    } catch (error) {
      if (error instanceof UserError) {
        return reply(res, 400, page.layout('できませんでした', '<p><a href="javascript:history.back()">戻る</a></p>', error.message));
      }
      onError(error);
      return reply(res, 500, page.layout('エラー', '<p>時間をおいてもう一度お試しください。</p>'));
    }
  });

  function html(res, body) {
    reply(res, 200, body.replace('<!--alerts-->', () => page.banner(cases.alerts())));
  }

  async function show(res, url) {
    const path = url.pathname;
    const message = url.searchParams.get('done') ? '保存しました' : '';
    const lists = { statuses: cases.options('status'), categories: cases.options('category'), message };
    if (path === '/' || path === '/cases') {
      const all = cases.list();
      return html(res, page.casesPage({ ...lists, cases: all, late: all.filter((c) => c.overdue).length, warning: cases.calendar().warning, tab: url.searchParams.get('tab') || lists.statuses[0].name }));
    }
    if (path === '/cases/new') return html(res, page.newPage(lists));
    let m = /^\/cases\/(\d+)$/.exec(path);
    if (m) {
      const c = cases.detail(Number(m[1]));
      const template = cases.templates().find((t) => t.name === url.searchParams.get('template'));
      const faq = c.faq && String(c.faq.id) === url.searchParams.get('faq') ? c.faq : null;
      return html(res, page.casePage({ ...lists, c, templates: cases.templates(), chosen: faq?.answers.ja || template?.body || '', faqId: faq?.id || '' }));
    }
    if (path === '/customers') return html(res, page.customersPage({ customers: customers.list(url.searchParams.get('q') || ''), query: url.searchParams.get('q') || '', message }));
    m = /^\/customers\/(\d+)$/.exec(path);
    if (m) return html(res, page.customerPage({ c: customers.detail(Number(m[1])), cases: cases.list({ customerId: Number(m[1]) }), message }));
    if (path === '/order') {
      const key = url.searchParams.get('key') || '';
      const order = db.prepare('SELECT * FROM orders WHERE key = ?').get(key) || fail('注文が見つかりません');
      const translated = url.searchParams.get('translate') ? await cases.translateOrder(key) : null;
      return html(res, page.orderPage({ order, cases: cases.list({ orderKey: key }), translated, message }));
    }
    if (path === '/retention') return html(res, page.retentionPage({ ...cases.retention(), message: url.searchParams.get('deleted') !== null ? `${Number(url.searchParams.get('deleted'))}件の本文を消しました` : '' }));
    if (path === '/settings') return html(res, page.settingsPage({ ...lists, templates: cases.templates(), faqs: cases.faqs(), min: config.faqMinApprovals }));
    return reply(res, 404, page.layout('見つかりません', ''));
  }

  async function act(res, path, form) {
    const f = (name) => form.get(name) ?? '';
    if (path === '/cases/new') {
      const { id } = await cases.intake({ route: f('route'), name: f('name'), address: f('address'), orderKey: f('orderKey'), subject: f('subject'), body: f('body'), category: f('category'), byStaff: Boolean(f('category')), auto: true }); // 手で記録した分に自動返信はしない
      return go(res, `/cases/${id}`);
    }
    let m = /^\/cases\/(\d+)\/(update|draft|send|reply|memo|pasted|seen)$/.exec(path);
    if (m) {
      const id = Number(m[1]);
      if (m[2] === 'update') cases.update(id, { status: f('status'), category: f('category'), assignee: f('assignee'), customerId: Number(f('customerId')) || null });
      if (m[2] === 'draft') await cases.draft(id, { japanese: f('japanese'), by: f('by'), faqId: Number(f('faqId')) || null });
      if (m[2] === 'send') await cases.sendDraft(id, Number(f('messageId')));
      if (m[2] === 'reply') cases.recordReply(id, { text: f('text'), by: f('by') });
      if (m[2] === 'memo') cases.memo(id, { text: f('text'), by: f('by') });
      if (m[2] === 'seen') cases.seenAlert(id, f('by'));
      if (m[2] === 'pasted') cases.confirmPasted(id, Number(f('messageId')));
      return go(res, `/cases/${id}?done=1`);
    }
    m = /^\/customers\/(\d+)\/(detach|merge)$/.exec(path);
    if (m) {
      const id = Number(m[1]);
      if (m[2] === 'detach') customers.detach(f('orderKey'));
      else customers.merge(id, Number(f('from')));
      return go(res, `/customers/${id}?done=1`);
    }
    if (path === '/retention') return go(res, `/retention?deleted=${cases.purge(form.getAll('token'), f('by')).deleted}`);
    if (path === '/settings/option') cases.addOption(f('kind'), f('name'), f('meaning') || 'open');
    else if (path === '/settings/template') cases.saveTemplate(f('name'), f('body'));
    else if (path === '/settings/faq') cases.addFaq({ title: f('title'), keywords: f('keywords').split(/[、,]/), answers: { ja: f('ja'), en: f('en') } });
    else if (path === '/settings/faq-auto') cases.setFaqAuto(Number(f('id')), f('on') === '1');
    else return reply(res, 404, page.layout('見つかりません', ''));
    return go(res, '/settings?done=1');
  }
}

module.exports = { makeServer };

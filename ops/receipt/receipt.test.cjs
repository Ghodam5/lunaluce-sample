'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { breakdown } = require('./money.cjs');
const { createReceipts, withReceiptUrls } = require('./service.cjs');
const { makeServer } = require('./server.cjs');
const { documentHtml } = require('./page.cjs');
const base = require('./config.json');
const samples = require('./sample-orders.json');

const secret = 'test-only-secret-0123456789abcdef';
const apiToken = 'test-only-api-token-0123456789abcdef';
const setup = async (t, { orders = structuredClone(samples), config = base, renderPdf, file = ':memory:' } = {}) => {
  const printed = [];
  const receipts = createReceipts({
    file, secret, config, getOrder: async (id) => orders.find((o) => o.id === id),
    renderPdf: renderPdf || (async (html) => { printed.push(html); return Buffer.from('%PDF-fake'); }),
  });
  const server = makeServer({ receipts, config, apiToken, onError: () => {} });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.close(); receipts.close(); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const path = async (id) => new URL(await receipts.link(id)).pathname;
  const get = (p) => fetch(origin + p);
  const post = (p, form) => fetch(`${origin}${p}/receipt`, { method: 'POST', body: new URLSearchParams(form) });
  return { receipts, orders, printed, origin, path, get, post };
};

test('税率ごとの合計と消費税額。値引きは割合で分け、足すと注文の金額になる', () => {
  const sums = breakdown(samples[0], base);
  assert.equal(sums.total, 15580);
  assert.equal(sums.taxes.reduce((a, t) => a + t.total, 0), 15580);
  assert.deepEqual(sums.taxes.map((t) => t.rate), [10, 8]);
  for (const t of sums.taxes) assert.equal(t.tax, Math.floor((t.total * t.rate) / (100 + t.rate)));
  assert.throws(() => breakdown({ ...samples[0], total: 1 }, base), /合いません/);
  assert.throws(() => breakdown({ ...samples[1], lines: [{ ...samples[1].lines[0], taxRate: undefined }] }, base), /税率/);
});

test('リンク：注文ごとに長い番号。知らない番号・モール・キャンセルは開けない', async (t) => {
  const s = await setup(t);
  const a = await s.path('9001');
  assert.match(a, /^\/r\/[A-Za-z0-9_-]{43}$/);
  assert.equal(await s.path('9001'), a);
  assert.notEqual(await s.path('9002'), a);
  assert.equal((await s.get(a)).status, 200);
  assert.equal((await s.get(`/r/${'A'.repeat(43)}`)).status, 404);
  assert.equal((await s.get('/r/9001')).status, 404);
  s.orders[0].channel = 'rakuten';
  assert.equal((await s.get(a)).status, 404);
  s.orders[0].channel = 'shop';
  s.orders[0].cancelled = true;
  assert.equal((await s.get(a)).status, 404);
  assert.equal(await s.receipts.link('9001'), '');
});

test('画面を開くだけでは数えない。2回目の発行から再発行の印。宛名も但し書きも書き換えられる', async (t) => {
  const s = await setup(t);
  const p = await s.path('9001');
  await s.get(p); await s.get(p);
  assert.equal(s.receipts.status('9001').issued, 0);
  const first = await s.post(p, { addressee: '株式会社見本', note: 'お品代として' });
  assert.equal(first.status, 200);
  assert.match(first.headers.get('content-disposition'), /attachment/);
  assert.ok(!s.printed.at(-1).includes('class="hanko"'));
  await s.post(p, { addressee: '別の名前', note: '別の但し' });
  assert.ok(s.printed.at(-1).includes('class="hanko">再発行'));
  assert.ok(s.printed.at(-1).includes('別の名前') && s.printed.at(-1).includes('別の但し'));
  assert.deepEqual(s.receipts.history('9001').issues.map((i) => i.addressee), ['株式会社見本', '別の名前']);
  assert.equal(s.receipts.history('9001').changes[0].before, '株式会社見本 様');
  assert.equal(s.receipts.status('9001').issued, 2);
  await s.get(`${p}/delivery.pdf`);
  assert.ok(!s.printed.at(-1).includes('class="hanko"'));
  assert.equal(s.receipts.status('9001').issued, 2);
});

test('インボイスの項目が載る。仮の登録番号には見本の印', async (t) => {
  const s = await setup(t);
  await s.post(await s.path('9001'), { addressee: '見本' });
  for (const text of ['T0000000000000', '見本（登録番号は仮）', '8%対象', '10%対象', '軽減税率', 'うち消費税額', '発送日', '15,580円']) assert.ok(s.printed[0].includes(text), text);
});

test('振込は入金確認まで領収書を出せない。納品書は出せる', async (t) => {
  const s = await setup(t);
  const p = await s.path('9002');
  assert.ok((await (await s.get(p)).text()).includes('ご入金の確認後'));
  assert.equal((await s.post(p, { addressee: '見本' })).status, 400);
  assert.equal((await s.get(`${p}/delivery.pdf`)).status, 200);
  assert.equal(s.receipts.status('9002').issued, 0);
  s.orders[1].paidAt = '2026-12-22T00:00:00Z';
  assert.equal((await s.post(p, { addressee: '見本' })).status, 200);
});

test('お客さんの文字はそのまま文字として載る。宛名の不備は数えない', async (t) => {
  const s = await setup(t);
  const p = await s.path('9001');
  for (const addressee of ['  ', 'あ'.repeat(41), '改\n行']) assert.equal((await s.post(p, { addressee })).status, 400);
  assert.equal(s.receipts.status('9001').issued, 0);
  await s.post(p, { addressee: '<img src=x>' });
  assert.ok(!s.printed[0].includes('<img') && s.printed[0].includes('&#60;img'));
});

test('PDFが作れなければ数えず宛名も決まらない。同時に2回押しても番号は重ならない', async (t) => {
  let broken = true;
  const s = await setup(t, { renderPdf: async () => { if (broken) throw new Error('印刷の失敗'); return Buffer.from('%PDF'); } });
  const p = await s.path('9001');
  assert.equal((await s.post(p, { addressee: '一' })).status, 500);
  assert.equal(s.receipts.status('9001').addressee, null);
  broken = false;
  const token = p.slice(3);
  const both = await Promise.all([s.receipts.issue(token, { addressee: '二' }), s.receipts.issue(token, { addressee: '三' })]);
  assert.deepEqual(both.map((r) => r.no), [1, 2]);
  assert.equal(s.receipts.status('9001').addressee, '三');
  assert.deepEqual(s.receipts.history('9001').issues.map((i) => i.addressee), ['二', '三']);
});

test('発行の後で金額が変わったら出さない。リンクを作り直すと古いリンクは開けない', async (t) => {
  const s = await setup(t);
  const old = await s.path('9001');
  await s.post(old, { addressee: '見本' });
  s.orders[0].shippingFee += 100; s.orders[0].total += 100;
  assert.equal((await s.post(old, {})).status, 400);
  s.orders[0].shippingFee -= 100; s.orders[0].total -= 100;
  const next = new URL(s.receipts.renew('9001')).pathname;
  assert.equal((await s.get(old)).status, 404);
  assert.equal((await s.get(next)).status, 200);
  assert.equal(s.receipts.status('9001').issued, 1);
});

test('APIは合言葉がないと使えず、知らない注文には何も返さない', async (t) => {
  const s = await setup(t);
  const call = (auth, orderIds) => fetch(`${s.origin}/api/links`, { method: 'POST', headers: { authorization: auth }, body: JSON.stringify({ orderIds }) });
  assert.equal((await call('Bearer wrong', ['9001'])).status, 403);
  assert.equal((await call(`Bearer ${apiToken}`, ['x'])).status, 400);
  const { links } = await (await call(`Bearer ${apiToken}`, ['9001', '1'])).json();
  assert.deepEqual(Object.keys(links), ['9001']);
});

test('受注メールの「領収書はこちら」に入る', async (t) => {
  const s = await setup(t);
  const { render, context } = require('../ordermail/template.cjs');
  const [order] = await withReceiptUrls([{ ...samples[0], buyer: { name: '見本 花子' }, lines: [{ id: '1', name: '見本', quantity: 1, options: {} }] }], s.receipts);
  const mail = render(require('../ordermail/templates.json').shipped, context({ order, parcel: { lines: [{ lineId: '1', quantity: 1 }], tracking: ['000000000001'] } }, require('../ordermail/config.json')));
  assert.ok(mail.body.includes(`領収書はこちら：${await s.receipts.link('9001')}`));
});

test('実際のPDF（Edge）。外への通信はしない', async (t) => {
  let pdf;
  try { pdf = await require('./pdf.cjs').createPdf(); } catch { t.skip('Edgeがない'); return; }
  try {
    const sums = breakdown(samples[0], base);
    const data = await pdf.render(documentHtml({ kind: 'receipt', order: samples[0], sums, addressee: '見本', note: 'お品代として', config: base, date: new Date() }));
    assert.equal(data.subarray(0, 4).toString(), '%PDF');
  } finally { await pdf.close(); }
});

test('固定する設定に戻すと、宛名は変えられない', async (t) => {
  const s = await setup(t, { config: { ...base, lockAddressee: true } });
  const p = await s.path('9001');
  await s.post(p, { addressee: '一' });
  await s.post(p, { addressee: '二' });
  assert.equal(s.receipts.status('9001').addressee, '一');
});

test('スタッフが宛名を直せる。合言葉と同じ画面からの送信だけ受ける（Edgeで確認）', async (t) => {
  let browser;
  try { browser = await require('playwright-core').chromium.launch({ channel: 'msedge' }); } catch { t.skip('Edgeがない'); return; }
  const staffToken = 'test-only-staff-token-0123456789abcdef';
  const config = { ...base };
  const receipts = createReceipts({ file: ':memory:', secret, config, getOrder: async (id) => samples.find((o) => o.id === id), renderPdf: async () => Buffer.from('%PDF') });
  const server = makeServer({ receipts, config, apiToken, staffToken, findOrderId: async (n) => samples.find((o) => o.number === n)?.id, onError: () => {} });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  config.baseUrl = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await browser.close(); server.close(); receipts.close(); });
  const context = await browser.newContext({ httpCredentials: { username: 'staff01', password: staffToken } });
  const page = await context.newPage();
  await page.goto(`${config.baseUrl}/staff`);
  await page.fill('[name=number]', '00009001');
  await page.fill('[name=addressee]', '株式会社直し');
  await page.selectOption('[name=honorific]', '御中');
  await page.click('button');
  await page.getByText('宛名を直しました').waitFor();
  assert.equal(receipts.status('9001').addressee, '株式会社直し');
  assert.equal(receipts.status('9001').honorific, '御中');
  assert.equal(receipts.status('9001').issued, 0);
  assert.equal(receipts.history('9001').changes[0].by, 'staff01');
  const auth = 'Basic ' + Buffer.from('a:' + staffToken).toString('base64');
  const post = (headers) => fetch(`${config.baseUrl}/staff`, { method: 'POST', headers, body: new URLSearchParams({ number: '00009001', addressee: '他' }) });
  assert.equal((await post({})).status, 401);
  assert.equal((await post({ authorization: auth, origin: 'http://else.invalid' })).status, 403);
  assert.equal(receipts.status('9001').addressee, '株式会社直し');
});

test('宛名の初期値は注文した人の名前、但し書きは「お品代」。書き換えた後は前の内容が出る', async (t) => {
  const s = await setup(t);
  const p = await s.path('9001');
  const page = async () => (await s.get(p)).text();
  assert.match(await page(), /name="addressee"[^>]*value="見本 花子"/);
  assert.match(await page(), /name="note"[^>]*value="お品代"/);
  await s.post(p, {});
  assert.ok(s.printed.at(-1).includes('見本 花子 様') && s.printed.at(-1).includes('但し お品代<br>'));
  await s.post(p, { addressee: '株式会社見本', note: '記念品代' });
  assert.match(await page(), /value="株式会社見本"/);
  assert.match(await page(), /value="記念品代"/);
});

test('敬称は様と御中を選べる。ほかの値は受けない', async (t) => {
  const s = await setup(t);
  const p = await s.path('9001');
  await s.post(p, {});
  assert.ok(s.printed.at(-1).includes('見本 花子 様'));
  await s.post(p, { addressee: '株式会社見本', honorific: '御中' });
  assert.ok(s.printed.at(-1).includes('<p>株式会社見本 御中</p>'));
  assert.match(await (await s.get(p)).text(), /<option selected>御中/);
  assert.equal((await s.post(p, { honorific: '殿' })).status, 400);
  assert.equal(s.receipts.status('9001').issued, 2);
});

test('代引きは店の領収書を出さない。納品書は出せ、メールの言い方も納品書になる', async (t) => {
  const orders = structuredClone(samples);
  Object.assign(orders[1], { paymentMethod: '代金引換（練習）', paidAt: '2026-12-22T00:00:00Z' });
  const s = await setup(t, { orders });
  const p = await s.path('9002');
  const text = await (await s.get(p)).text();
  assert.ok(text.includes('運送会社の領収証') && !text.includes('name="addressee"'));
  assert.equal((await s.post(p, { addressee: '見本' })).status, 400);
  assert.equal((await s.get(`${p}/delivery.pdf`)).status, 200);
  assert.equal(s.receipts.status('9002').issued, 0);
  const { render, context } = require('../ordermail/template.cjs');
  const config = require('../ordermail/config.json');
  const template = require('../ordermail/templates.json').shipped;
  for (const [order, word] of [[orders[1], '納品書はこちら：'], [orders[0], '領収書はこちら：']]) {
    const [linked] = await withReceiptUrls([{ ...order, lines: [{ id: '1', name: '見本', quantity: 1, options: {} }] }], s.receipts);
    const mail = render(template, context({ order: linked, parcel: { lines: [{ lineId: '1', quantity: 1 }], tracking: ['000000000001'] } }, config));
    assert.ok(mail.body.includes(word), word);
  }
});

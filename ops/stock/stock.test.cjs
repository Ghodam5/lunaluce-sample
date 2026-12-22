'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStock } = require('./stock.cjs');
const { makeServer } = require('./server.cjs');
const config = require('./config.json');
const data = require('./sample-data.json');

function setup(t, { conf = {}, ledger } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-'));
  const clock = { at: new Date('2026-12-22T09:00:00+09:00') };
  const store = createStock({ file: path.join(dir, 's.db'), config: { ...config, ...conf }, now: () => clock.at, ledger });
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  if (!ledger) {
    for (const m of data.materials) store.saveMaterial({ ...m, stock: m.code === 'SEAL' ? 1000 : m.stock });
    for (const p of data.products) store.saveProduct(p);
    for (const c of data.codes) store.mapCode(...c);
  }
  const m = (code) => store.materials().find((x) => x.code === code);
  const sentTo = [];
  const adapters = Object.fromEntries(['shop', 'rakuten', 'yahoo'].map((c) => [c, { setStock: async (sku, qty) => sentTo.push(`${c}/${sku}=${qty}`) }]));
  const imported = () => ['shop', 'rakuten', 'yahoo'].forEach((c) => store.markImported(c));
  const order = (id, sku, quantity, channel = 'rakuten') => store.order({ id, channel, lines: [{ sku, quantity }] });
  return { store, clock, m, sentTo, adapters, imported, order };
}

test('名入れ品は材料で数える。お店ごとにコードが違っても同じ在庫。セットは中身まで開く', (t) => {
  const s = setup(t);
  assert.equal(s.store.sellable('DEMO-CLOCK'), 12);
  assert.equal(s.store.sellable('DEMO-SET'), 6);
  s.order('R1', 'r-set-01', 2);
  s.order('Y1', 'y-clock', 3, 'yahoo');
  assert.equal(s.store.sellable('DEMO-CLOCK'), 5);
  assert.deepEqual(s.store.quantities('DEMO-CLOCK'), { shop: 5, rakuten: 5, yahoo: 5, amazon: 5 });
  assert.equal(s.m('BODY-CLOCK').stock, 12); // 取り置きだけでは減らさない
});

test('作ったら1回だけ減る。同じ注文を二度入れても増えない', (t) => {
  const s = setup(t);
  s.order('R1', 'r-clock-01', 2);
  s.order('R1', 'r-clock-01', 2);
  assert.equal(s.m('BODY-CLOCK').reserved, 2);
  assert.equal(s.store.made('R1'), true);
  assert.equal(s.store.made('R1'), false);
  assert.deepEqual([s.m('BODY-CLOCK').stock, s.m('BODY-CLOCK').reserved], [10, 0]);
});

test('キャンセル：作る前は戻る。作った後・出荷後は戻さない', (t) => {
  const s = setup(t);
  s.order('A', 'r-clock-01', 2);
  s.order('B', 'r-clock-01', 3);
  s.store.cancel('A');
  s.store.made('B');
  s.store.cancel('B');
  assert.deepEqual([s.m('BODY-CLOCK').stock, s.m('BODY-CLOCK').reserved], [9, 0]);
  assert.equal(s.order('A', 'r-clock-01', 2).state, 'cancelled');
});

test('食品はキャンセルでも戻さない。取り寄せで手元にない分は減らさない', (t) => {
  const s = setup(t);
  s.order('A', 'r-gift-01', 10);
  s.store.cancel('A'); // まだ仕入れていない
  assert.equal(s.m('SWEETS').stock, 0);
  s.store.receive(s.m('SWEETS').id, 30);
  s.order('B', 'r-gift-01', 10);
  s.store.cancel('B');
  assert.equal(s.m('SWEETS').stock, 20);
  assert.equal(s.m('SEAL').stock, 1000); // 食品でない材料は戻る
});

test('作業の記録：印刷・製造・出荷で減らす。検品・梱包だけでは減らさない', (t) => {
  const s = setup(t);
  s.order('A', 'r-clock-01', 1);
  s.store.applyWorkState({ A: { steps: { pick: {}, check: {}, pack: {} } } });
  assert.equal(s.m('BODY-CLOCK').stock, 12);
  s.store.applyWorkState({ A: { steps: { print: {} } }, X: { steps: { ship: {} } } });
  assert.equal(s.m('BODY-CLOCK').stock, 11);
});

test('材料が0になったら全店に0を送る。前と同じ数は送り直さない', async (t) => {
  const s = setup(t);
  s.imported();
  await s.store.sync(s.adapters);
  assert.ok(s.sentTo.includes('yahoo/y-clock=12'));
  s.sentTo.length = 0;
  await s.store.sync(s.adapters);
  assert.deepEqual(s.sentTo, []);
  s.order('A', 'r-clock-01', 12);
  await s.store.sync(s.adapters);
  for (const want of ['shop/DEMO-CLOCK=0', 'rakuten/r-clock-01=0', 'yahoo/y-clock=0', 'rakuten/r-set-01=0']) assert.ok(s.sentTo.includes(want), want);
  assert.match(s.store.digestLines().join('\n'), /売り切れ：名入れ時計/);
});

test('注文の取り込みが止まっている間は、増やさない（減らすのは送る）', async (t) => {
  const s = setup(t);
  s.imported();
  await s.store.sync(s.adapters);
  s.clock.at = new Date(s.clock.at.getTime() + 30 * 60_000);
  s.order('A', 'r-clock-01', 2);
  s.sentTo.length = 0;
  await s.store.sync(s.adapters);
  assert.ok(s.sentTo.includes('rakuten/r-clock-01=10'));
  s.store.cancel('A');
  const results = await s.store.sync(s.adapters);
  assert.equal(results.find((r) => r.sku === 'r-clock-01').state, 'held');
});

test('送れなかったら知らせて、次の回にやり直す。つないでいないお店は何もしない', async (t) => {
  const s = setup(t);
  s.imported();
  let down = true;
  const adapters = { rakuten: { setStock: async () => { if (down) throw new Error('架空の失敗'); } } };
  const first = await s.store.sync(adapters);
  assert.equal(first.find((r) => r.sku === 'r-clock-01').state, 'failed');
  assert.equal(first.find((r) => r.sku === 'y-clock').state, 'unconnected');
  assert.match(s.store.problems().join(), /在庫を送れていません/);
  down = false;
  assert.equal((await s.store.sync(adapters)).find((r) => r.sku === 'r-clock-01').state, 'sent');
  assert.deepEqual(s.store.problems(), []);
});

test('割合を入れたときだけ分ける。合計は100まで', (t) => {
  const s = setup(t);
  s.store.setRatios('DEMO-CLOCK', { shop: 25, rakuten: 50, yahoo: 25 });
  assert.deepEqual(s.store.quantities('DEMO-CLOCK'), { shop: 3, rakuten: 6, yahoo: 3, amazon: 0 });
  assert.throws(() => s.store.setRatios('DEMO-CLOCK', { shop: 60, rakuten: 60 }), /100まで/);
  s.store.setRatios('DEMO-CLOCK', { shop: '', rakuten: '' });
  assert.equal(s.store.quantities('DEMO-CLOCK').amazon, 12);
});

test('発注リスト：線を切ったら出る。発注中の分があれば出ない。取り寄せは注文の分だけ', (t) => {
  const s = setup(t);
  assert.deepEqual(s.store.reorderList(), []);
  s.order('A', 'r-clock-01', 3);
  s.order('B', 'r-gift-01', 40);
  assert.deepEqual(s.store.reorderList().map((m) => [m.code, m.qty]), [['BODY-CLOCK', 30], ['SWEETS', 40]]);
  assert.match(s.store.digestLines().join('\n'), /発注：時計の本体.*30.*架空クロック商会.*14日/);
  s.store.ordered(s.m('BODY-CLOCK').id, 30);
  s.store.ordered(s.m('SWEETS').id, 40);
  assert.deepEqual(s.store.reorderList(), []);
  s.store.receive(s.m('SWEETS').id, 40);
  assert.deepEqual([s.m('SWEETS').stock, s.m('SWEETS').onOrder], [40, 0]);
});

test('棚卸し：数えた物だけ直す。理由と担当は必須', (t) => {
  const s = setup(t);
  const id = s.m('BOX-L').id;
  assert.throws(() => s.store.stocktake({ [id]: 70 }, { reason: '', by: '佐藤' }), /理由/);
  assert.equal(s.store.stocktake({ [id]: 70, [s.m('BOX-S').id]: '' }, { reason: '数え直し', by: '佐藤' }), 1);
  assert.deepEqual([s.m('BOX-L').stock, s.m('BOX-S').stock], [70, 300]);
});

test('対応表にない商品は知らせる。台帳にない番号・無い材料・回るセットは登録できない', (t) => {
  const s = setup(t);
  assert.deepEqual(s.order('A', 'unknown-sku', 1).unknown, ['楽天の「unknown-sku」']);
  assert.match(s.store.problems().join(), /unknown-sku/);
  assert.throws(() => s.store.saveProduct({ code: 'X', name: 'x', parts: [{ material: 'NONE', qty: 1 }] }), /材料 NONE/);
  assert.throws(() => s.store.saveProduct({ code: 'DEMO-CLOCK', name: 'x', parts: [{ product: 'DEMO-SET', qty: 1 }] }), /自分自身/);
  assert.equal(s.store.product('DEMO-CLOCK').parts[0].material, 'BODY-CLOCK');
  const l = setup(t, { ledger: (code) => (code === 'WB-1' ? '台帳の名前' : null) });
  l.store.saveProduct({ code: 'WB-1', name: '手で書いた名前', parts: [] });
  assert.equal(l.store.product('WB-1').name, '台帳の名前');
  assert.throws(() => l.store.saveProduct({ code: 'WB-2', name: 'x' }), /台帳にありません/);
});

test('画面と入口：合言葉が要る。よそのページからは送れない', async (t) => {
  const s = setup(t);
  const tokens = { staffToken: 's'.repeat(32), apiToken: 'p'.repeat(32) };
  const server = makeServer({ store: s.store, adapters: s.adapters, ...tokens });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const basic = { authorization: `Basic ${Buffer.from(`u:${tokens.staffToken}`).toString('base64')}` };
  const post = (p, body) => fetch(base + p, { method: 'POST', headers: { authorization: `Bearer ${tokens.apiToken}` }, body: JSON.stringify(body) });
  assert.equal((await fetch(base)).status, 401);
  for (const p of ['/', '/count', '/products']) assert.equal((await fetch(base + p, { headers: basic })).status, 200);
  assert.equal((await post('/api/orders', { id: 'A', channel: 'rakuten', lines: [{ sku: 'r-clock-01', quantity: 1 }] })).status, 200);
  assert.deepEqual(await (await post('/api/made', { id: 'A' })).json(), { changed: true });
  const send = (origin) => fetch(`${base}/material`, { method: 'POST', redirect: 'manual', headers: { ...basic, origin }, body: new URLSearchParams({ code: 'NEW', name: '新しい材料', stock: '5' }) });
  assert.equal((await send('http://example.invalid')).status, 403);
  assert.equal((await send(base)).status, 303);
  assert.equal(s.m('NEW').stock, 5);
});

test('作業カードの「出荷」だけでは減らさない（出荷確定から made を呼ぶ）', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, 'stock.cjs'), 'utf8');
  const MADE = new RegExp(/const MADE = \/(.+)\/;/.exec(src)[1]);
  assert.deepEqual(['print', 'laser', 'make', 'ship', 'ship-2', 'check', 'pack'].filter((s) => MADE.test(s)), ['print', 'laser', 'make']);
});

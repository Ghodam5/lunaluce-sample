'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createShipConfirm } = require('./confirm.cjs');
const { makeServer } = require('./server.cjs');
const { createEnclosures } = require('../enclosure/enclosure.cjs');
const { createOutbox } = require('../ordermail/outbox.cjs');
const sample = require('./sample.cjs');

async function setup(t) {
  const enclosures = createEnclosures({ file: ':memory:', config: require('../enclosure/config.json') });
  sample.assign(enclosures);
  const ship = createShipConfirm({ file: ':memory:', enclosures });
  const config = { ...require('../ordermail/config.json'), mode: 'preview' };
  const outbox = createOutbox({ file: ':memory:', config, templates: require('../ordermail/templates.json'), transport: () => assert.fail('送ってはいけない') });
  const receipts = [...sample.receipts];
  const server = makeServer({ ship, enclosures, orders: sample.orders, plans: sample.plans, receipts: () => receipts, outbox, config,
    estimateContext: { config: require('../shipdate/config.json'), calendar: require('../ordermail/sample-orders.json').calendar, now: '2027-04-01T00:00:00Z' } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(async () => { await new Promise((r) => server.close(r)); ship.close(); outbox.close(); enclosures.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = { 'x-oms-user': 'hanako', 'x-oms-role': 'staff' };
  const get = async (p) => (await fetch(base + p, { headers: login })).text();
  const post = async (p, body, headers = { ...login, origin: base }) => (await fetch(base + p, { method: 'POST', redirect: 'manual', headers, body: new URLSearchParams(body) })).status;
  const steps = (id, box) => enclosures.cardSteps(id).filter((s) => s.id.startsWith(`enc-b${box}-`)).map((s) => ['step', s.id]);
  const pack = (id, box, list = steps(id, box)) => post('/pack', [['order', id], ['box', box], ...list]);
  const press = (id, box, extra = [['yamato', '1']]) => post('/ship', [['order', id], ['box', box], ...extra]);
  return { base, login, get, post, pack, press, steps, ship, enclosures, receipts };
}

test('箱チェック完了をしていない箱は、発送ボタンを押しても出荷にならない', async (t) => {
  const s = await setup(t);
  const page = await s.get('/order?id=9001');
  assert.ok(page.includes('箱チェック完了</button>') && !page.includes('発送ボタン</button>'));
  // 画面を飛ばして直接送っても、チェックの内容を添えても通らない
  assert.equal(await s.press('9001', 1), 400);
  assert.equal(await s.press('9001', 1, [['yamato', '1'], ...s.steps('9001', 1)]), 400);
  assert.equal(await s.pack('9001', 1, []), 400);
  assert.deepEqual([s.ship.list(), s.ship.drafts(), s.enclosures.view('9001').started], [[], [], false]);
});

test('箱チェック → 半券の確認 → 発送ボタン。下書きは発送した箱の分だけ', async (t) => {
  const s = await setup(t);
  assert.equal(await s.pack('9001', 1), 303);
  assert.ok((await s.get('/order?id=9001')).includes('発送ボタン</button>'));
  assert.equal(await s.press('9001', 1, []), 400);
  assert.deepEqual(s.ship.list(), []);
  assert.equal(await s.press('9001', 1), 303);
  assert.equal(await s.press('9001', 1), 303); // 二度押しても1回
  assert.equal(s.ship.list().length, 1);
  assert.deepEqual(s.ship.drafts().map((d) => d.key), ['shipped:9001:1']);
  const page = await s.get('/order?id=9001');
  assert.ok(page.includes('発送済み（hanako') && page.includes('送っていません'));
});

test('チェックの後で中身が変わった箱は、やり直すまで出荷できない', async (t) => {
  const s = await setup(t);
  await s.pack('9002', 1);
  const changed = { ...sample.orders[1], lines: [{ ...sample.orders[1].lines[0], quantity: 60 }] };
  s.enclosures.assign({ ...changed, parcels: [{ no: 1, lines: [{ lineId: '1', quantity: 60 }] }], recipient: changed.buyer });
  assert.ok((await s.get('/order?id=9002')).includes('やり直し'));
  assert.equal(await s.press('9002', 1), 400);
  assert.deepEqual(s.ship.list(), []);
});

test('保留の注文、ログインなし、よそのページからの操作は受け付けない', async (t) => {
  const s = await setup(t);
  assert.equal(await s.pack('9003', 1), 400);
  assert.ok(!(await s.get('/order?id=9003')).includes('</button>'));
  assert.equal((await fetch(`${s.base}/`)).status, 401);
  assert.equal(await s.post('/pack', [['order', '9001'], ['box', 1]], { ...s.login, origin: 'http://evil.example' }), 403);
  assert.equal(await s.post('/send', [['order', '9001'], ['box', 1]]), 404);
});

test('伝票番号が後から入った便は、受注メールの画面を開くと下書きができる', async (t) => {
  const s = await setup(t);
  const [first] = s.receipts.splice(0, 1);
  await s.pack('9001', 1);
  await s.press('9001', 1);
  assert.deepEqual(s.ship.drafts(), []);
  s.receipts.push(first);
  const page = await s.get('/mail');
  assert.equal(s.ship.drafts().length, 1);
  assert.ok(page.includes('受注メール（') && page.includes('hanako@example.com') && !page.includes('<button'));
});

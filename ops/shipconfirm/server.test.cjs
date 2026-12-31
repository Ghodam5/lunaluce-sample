'use strict';
// 発送ボタンの画面。封入物・在庫・出荷確定を一緒に動かし、架空の注文で画面から確かめる。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { assemble } = require('./assemble.cjs');
const { makeServer } = require('./server.cjs');
const enclosureScreen = require('../enclosure/server.cjs');
const { createOutbox } = require('../ordermail/outbox.cjs');
const sample = require('./sample.cjs');

async function setup(t, mail = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-screen-'));
  const s = { orders: sample.orders(), receipts: sample.receipts(), errors: [] };
  s.plans = sample.plansOf(s.orders);
  s.order = (id) => s.orders.find((o) => o.id === id);
  s.canShip = (id, no) => sample.judge(s.order(id), s.plans, no);
  const build = () => assemble({ dir, canShip: (...a) => s.canShip(...a), slipNumbers: (id, no) => s.receipts.filter((r) => r.orderId === id && r.no === no).map((r) => r.tracking) });
  s.app = build();
  const { card } = sample.register(s.app, s.orders, s.plans);
  const config = { ...require('../ordermail/config.json'), mode: 'preview', ...mail };
  s.outbox = createOutbox({ file: ':memory:', config, templates: require('../ordermail/templates.json'), transport: () => assert.fail('送ってはいけない') });
  const listen = async (server) => { await new Promise((r) => server.listen(0, '127.0.0.1', r)); return server; };
  let servers = [];
  const start = async () => {
    servers = [
      await listen(makeServer({ ...s.app, orders: () => s.orders, plans: () => s.plans, receipts: () => s.receipts, outbox: s.outbox, config, onError: (e) => s.errors.push(e.message),
        estimateContext: { config: require('../shipdate/config.json'), calendar: require('../ordermail/sample-orders.json').calendar, now: '2027-04-01T00:00:00Z' } })),
      await listen(enclosureScreen.makeServer({ store: s.app.enclosures, apiToken: 'p'.repeat(32) })),
    ];
    [s.base, s.enclosureBase] = servers.map((x) => `http://127.0.0.1:${x.address().port}`);
  };
  const stop = async () => { for (const x of servers) { x.closeAllConnections(); await new Promise((r) => x.close(r)); } s.app.close(); };
  await start();
  s.restart = async () => { await stop(); s.app = build(); await start(); };
  t.after(async () => { await stop(); s.outbox.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  s.login = (user = 'hanako', role = 'staff') => ({ 'x-oms-user': user, 'x-oms-role': role });
  s.get = async (p) => (await fetch(s.base + p, { headers: s.login() })).text();
  s.send = async (p, body, { base = s.base, headers = { ...s.login(), origin: base } } = {}) => {
    const res = await fetch(base + p, { method: 'POST', redirect: 'manual', headers, body: new URLSearchParams(body) });
    return { status: res.status, to: res.headers.get('location'), text: await res.text() };
  };
  s.post = async (...a) => (await s.send(...a)).status;
  s.box = (id, no) => s.app.enclosures.view(id).boxes.find((b) => b.no === no);
  s.steps = (id, box) => s.app.enclosures.cardSteps(id).filter((x) => x.id.startsWith(`enc-b${box}-`)).map((x) => ['step', x.id]);
  const target = (id, box) => [['order', id], ['box', box], ['seq', s.box(id, box).seq]];
  s.pack = (id, box, list = s.steps(id, box)) => s.post('/pack', [...target(id, box), ...list]);
  s.press = (id, box, extra = [['yamato', '1']]) => s.post('/ship', [...target(id, box), ...extra]);
  const stock = (code) => s.app.stock.materials().find((m) => m.code === `M-${code}`).stock;
  // [見本の菓子, 見本の板, お礼カード, 有効な出荷確定, 下書き]
  s.state = () => [stock('SAMPLE-A'), stock('SAMPLE-B'), s.app.enclosures.item(card).stock, s.app.ship.list().length, s.app.ship.drafts().length];
  // 封入物の画面から、取り消しの申請と承認
  s.askUndo = (id, box, more = {}) => s.send('/unship', { order: id, box, seq: s.box(id, box).seq, reason: '集荷の前に押した', place: 'store', ...more }, { base: s.enclosureBase });
  s.approve = (user = 'yoshi', role = 'admin') => s.send('/unship/decide', { id: s.app.enclosures.unshipRequests()[0].id, decision: 'approve', inStore: '1' }, { base: s.enclosureBase, headers: { ...s.login(user, role), origin: s.enclosureBase } });
  return s;
}
const START = [200, 20, 10, 0, 0];

test('箱チェック完了をしていない箱は、発送ボタンを押しても出荷にならない', async (t) => {
  const s = await setup(t);
  const page = await s.get('/order?id=9001');
  assert.ok(page.includes('箱チェック完了</button>') && !page.includes('発送ボタン</button>'));
  // 画面を飛ばして直接送っても、チェックの内容を添えても通らない
  assert.equal(await s.press('9001', 1), 409);
  assert.equal(await s.press('9001', 1, [['yamato', '1'], ...s.steps('9001', 1)]), 409);
  assert.equal(await s.pack('9001', 1, []), 409);
  assert.deepEqual([s.state(), s.app.enclosures.view('9001').started], [START, false]);
});

test('箱チェック → 半券の確認 → 発送ボタン。在庫と封入物は1回だけ減り、下書きは発送した箱の分だけ', async (t) => {
  const s = await setup(t);
  assert.equal(await s.pack('9001', 1), 303);
  assert.ok((await s.get('/order?id=9001')).includes('発送ボタン</button>'));
  assert.equal(await s.press('9001', 1, []), 400);
  assert.deepEqual(s.state(), START);
  assert.equal(await s.press('9001', 1), 303);
  assert.equal(await s.press('9001', 1), 303); // 二度押しても1回
  assert.deepEqual(s.state(), [170, 20, 9, 1, 1]);
  assert.deepEqual(s.app.ship.drafts().map((d) => d.key), ['shipped:9001:1']);
  const page = await s.get('/order?id=9001');
  assert.ok(page.includes('発送済み（hanako') && page.includes('送っていません') && !page.includes('続きを記録する'));
  assert.equal(await s.pack('9001', 1), 400); // 出荷済みの箱は、箱チェックもしない
  assert.equal(await s.pack('9001', 2), 303);
  assert.equal(await s.press('9001', 2), 303);
  assert.deepEqual(s.state(), [170, 19, 9, 2, 2]);
});

test('チェックの後で中身が変わった箱は、やり直すまで出荷できない', async (t) => {
  const s = await setup(t);
  await s.pack('9002', 1);
  const o = s.order('9002');
  s.app.enclosures.assign({ ...o, lines: [{ ...o.lines[0], quantity: 60 }], recipient: o.buyer });
  assert.ok((await s.get('/order?id=9002')).includes('中身が変わったので'));
  assert.equal(await s.press('9002', 1), 409);
  assert.deepEqual(s.state(), START);
});

test('ログインなし、よそのページからの操作、送るための入口は受け付けない', async (t) => {
  const s = await setup(t);
  assert.equal((await fetch(`${s.base}/`)).status, 401);
  assert.equal(await s.post('/pack', [['order', '9001'], ['box', 1]], { headers: { ...s.login(), origin: 'http://evil.example' } }), 403);
  assert.equal(await s.post('/send', [['order', '9001'], ['box', 1]]), 404);
  assert.equal(await s.post('/ship', [['order', '9001'], ['box', 7], ['yamato', '1']]), 400);
});

test('伝票番号がまだない箱は、発送ボタンを出さない。番号が入れば発送でき、下書きもできる', async (t) => {
  const s = await setup(t);
  const [first] = s.receipts.splice(0, 1);
  await s.pack('9001', 1);
  let page = await s.get('/order?id=9001');
  assert.ok(page.includes('伝票番号がまだ入っていません') && !page.includes('発送ボタン</button>'));
  assert.equal(await s.press('9001', 1), 400);
  assert.deepEqual(s.state(), START);
  s.receipts.push(first);
  assert.equal(await s.press('9001', 1), 303);
  page = await s.get('/mail');
  assert.equal(s.app.ship.drafts().length, 1);
  assert.ok(page.includes('受注メール（') && page.includes('sample9001@example.com') && !page.includes('<button'));
});

test('出荷してよいか：保留・未入金・審査待ちは、理由が出てボタンがなく、直接送っても何も動かない', async (t) => {
  const s = await setup(t);
  for (const [id, reason] of [['9003', '保留の注文です'], ['9005', '後払いの審査がまだ終わっていません'], ['9006', '入金がまだ確認できていません']]) {
    const page = await s.get(`/order?id=${id}`);
    assert.ok(page.includes(reason) && !page.includes('</button>'), id);
    assert.ok((await s.get('/')).includes(reason));
    const res = await s.send('/pack', [['order', id], ['box', 1], ...s.steps(id, 1)]);
    assert.ok(res.status === 400 && res.text.includes(reason), id);
  }
  s.order('9005').review = 'ng';
  assert.ok((await s.get('/order?id=9005')).includes('審査が通っていません'));
  assert.deepEqual(s.state(), START);
});

test('後払いは、審査OKなら入金前でも出せる。審査が後からOKになった注文も、画面を開き直せば出せる', async (t) => {
  const s = await setup(t);
  assert.equal(s.order('9004').paid, undefined);
  assert.equal(await s.pack('9004', 1), 303);
  assert.equal(await s.press('9004', 1), 303);
  assert.deepEqual(s.state(), [198, 20, 9, 1, 1]);
  s.order('9005').review = 'ok';
  assert.equal(await s.pack('9005', 1), 303);
  assert.equal(await s.press('9005', 1), 303);
  assert.equal(s.state()[0], 195);
});

test('箱チェックの後で注文が取り消されたら、ボタンが消え、古い画面から押しても出荷にならない', async (t) => {
  const s = await setup(t);
  await s.pack('9001', 1);
  s.order('9001').cancelled = true;
  const page = await s.get('/order?id=9001');
  assert.ok(page.includes('キャンセルの注文です') && !page.includes('</button>'));
  assert.equal(await s.press('9001', 1), 400);
  assert.deepEqual(s.state(), START);
});

test('判定の側が答えられない時も画面は出る。その箱は止まり、内部のエラー文は出ない', async (t) => {
  const s = await setup(t);
  await s.pack('9001', 1);
  s.canShip = () => { throw new Error('secret-db-host に接続できません'); };
  for (const p of ['/', '/order?id=9001']) {
    const page = await s.get(p);
    assert.ok(page.includes('出荷してよいか確かめられません') && !page.includes('secret-db-host'));
  }
  const res = await s.send('/ship', [['order', '9001'], ['box', 1], ['yamato', '1']]);
  assert.ok(res.status === 500 && res.text.includes('エラーが起きました') && !res.text.includes('secret-db-host'));
  assert.ok(s.errors.some((e) => e.includes('secret-db-host'))); // 記録には残る
  assert.deepEqual(s.state(), START);
});

test('注文と便の一覧は毎回今の物を読む。まだ取り込まれていない注文があっても一覧は出る', async (t) => {
  const s = await setup(t);
  const late = { ...s.order('9004'), id: '9099', number: '00009099' };
  s.orders = [...s.orders, late];
  const before = await s.get('/');
  assert.ok(before.includes('00009099') && before.includes('まだ取り込まれていません') && before.includes('00009001'));
  s.app.stock.order({ id: '9099', channel: 'shop', lines: late.lines });
  s.app.enclosures.assign({ ...late, recipient: late.buyer });
  assert.ok((await s.get('/order?id=9099')).includes('箱チェック完了</button>'));
});

// 封入物 → 確定の記録 → 在庫 → 終わった印、の順。どこで止まっても、続きから1回だけ記録する。
for (const [where, stopAt, middle] of [
  ['封入物だけ減った所', (app) => { const f = app.enclosures.shipConfirmed; app.enclosures.shipConfirmed = (...a) => { f(...a); throw new Error('停電'); }; }, [200, 20, 9, 0, 0]],
  ['在庫を減らす前', (app) => { app.stock.shipped = () => { throw new Error('停電'); }; }, [200, 20, 9, 1, 0]],
  ['在庫を減らした直後', (app) => { const f = app.stock.shipped; app.stock.shipped = (...a) => { f(...a); throw new Error('停電'); }; }, [170, 20, 9, 1, 0]],
]) {
  test(`途中で止まった確定（${where}）：「続きを記録する」が出て、注文が取り消された後でも1回だけ記録する`, async (t) => {
    const s = await setup(t);
    await s.pack('9001', 1);
    stopAt(s.app);
    assert.equal(await s.press('9001', 1), 500);
    assert.deepEqual(s.state(), middle);
    await s.restart();
    s.order('9001').cancelled = true;
    const page = await s.get('/order?id=9001');
    assert.ok(page.includes('途中で止まっています') && page.includes('続きを記録する</button>') && !page.includes('発送済み'));
    assert.ok(page.includes('キャンセルの注文です')); // まだ出していない箱2は止まる
    assert.equal(await s.press('9001', 1, []), 400); // 半券の確認は続きでも要る
    assert.equal(await s.press('9001', 1), 303);
    assert.equal(await s.press('9001', 1), 303);
    assert.deepEqual(s.state().slice(0, 4), [170, 20, 9, 1]);
    assert.ok((await s.get('/order?id=9001')).includes('発送済み'));
  });
}

test('確定 → 申請 → 別の管理者の承認 → 箱チェックからやり直し → 再確定。1回ずつ戻り、1回ずつ減る', async (t) => {
  const s = await setup(t);
  await s.pack('9001', 1);
  await s.press('9001', 1);
  assert.deepEqual(s.state(), [170, 20, 9, 1, 1]);
  assert.equal((await s.askUndo('9001', 1)).status, 303);
  let page = await s.get('/order?id=9001');
  assert.ok(page.includes('取り消しの承認待ち（申請 hanako') && !page.includes('発送済み'));
  assert.equal((await s.approve('hanako', 'admin')).status, 400); // 申請した本人
  assert.equal((await s.approve('jiro', 'staff')).status, 400); // 管理者でない人
  assert.deepEqual(s.state(), [170, 20, 9, 1, 1]);
  assert.equal((await s.approve()).status, 303);
  assert.deepEqual(s.state(), START);
  page = await s.get('/order?id=9001');
  assert.ok(page.includes('この箱は出荷を取り消しました（理由：集荷の前に押した／承認 yoshi') && page.includes('旧伝票と、前のメールの下書きは使えません'));
  assert.ok(page.includes('旧伝票（履歴。使えません）：000000000001') && page.includes('退避した下書き（履歴。使えません）'));
  assert.ok(page.includes('出荷を取り消したので、箱チェックをやり直し') && !page.includes('中身が変わったので') && !page.includes('発送ボタン</button>'));
  assert.equal(await s.press('9001', 1), 409); // 前のチェックでは出せない
  assert.equal(await s.pack('9001', 1), 303);
  const old = await s.send('/ship', [['order', '9001'], ['box', 1], ['seq', 1], ['yamato', '1']]);
  assert.ok(old.status === 400 && old.text.includes('前の出荷の画面')); // 取り消す前に開いた画面
  assert.deepEqual(s.state(), START);
  page = await s.get('/order?id=9001');
  assert.ok(page.includes('新しい送り状の番号が入るまで') && !page.includes('発送ボタン</button>'));
  assert.equal(await s.press('9001', 1), 400); // 前の伝票番号のままでは出せない
  assert.deepEqual(s.state(), START);
  s.receipts.push({ ...s.receipts.find((r) => r.orderId === '9001' && r.no === 1), tracking: '000000000091' });
  s.receipts = s.receipts.filter((r) => r.tracking !== '000000000001');
  assert.equal(await s.press('9001', 1), 303);
  assert.deepEqual(s.state(), [170, 20, 9, 1, 1]);
  assert.deepEqual([s.app.ship.undoneDrafts(), s.app.ship.drafts()].map((list) => list.map((d) => d.tracking)), [['000000000001'], ['000000000091']]);
  page = await s.get('/order?id=9001');
  assert.ok(page.includes('発送済み') && !page.includes('この箱は出荷を取り消しました'));
  assert.deepEqual(s.app.ship.history('9001').map((h) => [h.no, h.seq, Boolean(h.undone)]), [[1, 1, true], [1, 2, false]]);
  assert.deepEqual([s.app.ship.undoneDrafts().length, s.app.ship.drafts().length], [1, 1]);
});

test('途中で止まった箱を取り消す時は、申請の間「続き」を出さない。取り消した後の数も合う', async (t) => {
  const s = await setup(t);
  await s.pack('9001', 1);
  const real = s.app.stock.shipped;
  s.app.stock.shipped = () => { throw new Error('停電'); };
  await s.press('9001', 1);
  s.app.stock.shipped = real;
  await s.askUndo('9001', 1);
  const page = await s.get('/order?id=9001');
  assert.ok(page.includes('取り消しの承認待ち') && !page.includes('続きを記録する'));
  await s.approve();
  assert.deepEqual(s.state(), START);
});

test('ヤマトに引き渡した箱の取り消しは保留のまま。画面にも承認待ちと出る', async (t) => {
  const s = await setup(t);
  await s.pack('9001', 1);
  await s.press('9001', 1);
  await s.askUndo('9001', 1, { place: 'handed' });
  assert.equal((await s.approve()).status, 400);
  assert.deepEqual(s.state(), [170, 20, 9, 1, 1]);
  assert.ok((await s.get('/order?id=9001')).includes('取り消しの承認待ち'));
});

test('下書き作りだけ失敗した時は、出荷は確定済みと出る。後で画面を開くと下書きができる', async (t) => {
  const s = await setup(t);
  await s.pack('9001', 1);
  const real = s.outbox.preview;
  s.outbox.preview = () => { throw new Error('ひな形が壊れています'); };
  const res = await s.send('/ship', [['order', '9001'], ['box', 1], ['yamato', '1']]);
  assert.equal(res.status, 303);
  const page = await s.get(res.to);
  assert.ok(page.includes('出荷は確定しました。メールの下書きは作れませんでした') && page.includes('発送済み') && !page.includes('ひな形が壊れています'));
  assert.deepEqual(s.state(), [170, 20, 9, 1, 0]);
  s.outbox.preview = real;
  await s.get('/mail');
  assert.deepEqual(s.state(), [170, 20, 9, 1, 1]);
});

test('取り消した後、旧伝票の番号も一緒に渡されても、新しい番号だけを使う', async (t) => {
  const s = await setup(t);
  const [old] = s.receipts.filter((r) => r.orderId === '9002');
  await s.pack('9002', 1); await s.press('9002', 1);
  await s.askUndo('9002', 1); await s.approve();
  s.receipts.push({ ...old, tracking: '000000000099' });
  await s.pack('9002', 1);
  const page = await s.get('/order?id=9002');
  assert.ok(page.includes('伝票番号：000000000099<') && page.includes(`旧伝票（履歴。使えません）：${old.tracking}`));
  assert.equal(await s.press('9002', 1), 303);
  assert.deepEqual(s.app.ship.drafts().map((d) => [d.key, d.tracking]), [['shipped:9002:1', '000000000099']]);
  s.receipts.push({ ...old, orderId: '7777', tracking: '000000000077', control: 'W7777P1' });
  assert.doesNotMatch(await s.get('/mail'), /7777/); // 画面にない注文の番号は並べない
});

test('今の番号が2つある箱は、どちらか決まるまで発送ボタンを出さない', async (t) => {
  const s = await setup(t);
  await s.pack('9002', 1);
  s.receipts.push({ ...s.receipts.find((r) => r.orderId === '9002'), tracking: '000000000099' });
  assert.ok((await s.get('/order?id=9002')).includes('伝票番号が2つ以上あります'));
  assert.equal(await s.press('9002', 1), 400);
  assert.deepEqual(s.state(), START);
});

for (const [what, before] of [
  ['途中で止まった箱', async (s) => { const real = s.app.stock.shipped; s.app.stock.shipped = () => { throw new Error('停電'); }; await s.press('9002', 1); s.app.stock.shipped = real; }],
  ['メールアドレスがない注文', async (s) => { s.order('9002').buyer.email = ''; await s.press('9002', 1); }],
]) {
  test(`旧伝票：下書きがない${what}を取り消しても、番号は履歴に残り、もう発送に使えない`, async (t) => {
    const s = await setup(t);
    await s.pack('9002', 1);
    await before(s);
    assert.deepEqual(s.app.ship.drafts(), []);
    await s.askUndo('9002', 1); await s.approve();
    assert.deepEqual(s.state(), START);
    await s.pack('9002', 1);
    const page = await s.get('/order?id=9002');
    assert.ok(page.includes('旧伝票（履歴。使えません）：000000000003') && !page.includes('発送ボタン</button>'));
    assert.equal(await s.press('9002', 1), 400);
    assert.deepEqual(s.state(), START);
  });
}

test('旧伝票：2箱で発送メールを1通にまとめる設定でも、取り消した箱の番号は使えない', async (t) => {
  const s = await setup(t, { partialShipment: 'wait_all' });
  for (const no of [1, 2]) { await s.pack('9001', no); assert.equal(await s.press('9001', no), 303); }
  assert.deepEqual(s.app.ship.drafts().map((d) => d.key), ['shipped:9001:all']);
  await s.askUndo('9001', 1); await s.approve();
  await s.pack('9001', 1);
  assert.equal(await s.press('9001', 1), 400);
  s.receipts.push({ ...s.receipts.find((r) => r.orderId === '9001' && r.no === 1), tracking: '000000000091' });
  assert.equal(await s.press('9001', 1), 303);
  assert.deepEqual([s.app.ship.undoneDrafts(), s.app.ship.drafts()].map((l) => l.map((d) => d.tracking)), [['000000000001,000000000002'], ['000000000002,000000000091']]);
});

test('旧伝票：番号は別の箱にも、別の注文にも使えない。画面を通さない確定も断る', async (t) => {
  const s = await setup(t);
  await s.pack('9002', 1); await s.press('9002', 1);
  await s.askUndo('9002', 1); await s.approve();
  for (const [id, no] of [['9001', 1], ['9001', 2], ['9004', 1]]) {
    s.receipts = s.receipts.filter((r) => !(r.orderId === id && r.no === no));
    s.receipts.push({ orderId: id, no, control: `W${id}P${no}`, tracking: '000000000003', recordedAt: '2027-04-01T00:00:00Z' });
    await s.pack(id, no);
    assert.ok(!(await s.get(`/order?id=${id}`)).includes('発送ボタン</button>'), id);
    assert.equal(await s.press(id, no), 400);
  }
  assert.throws(() => s.app.ship.confirm('9004', { box: 1, tracking: '000000000003', checked: s.steps('9004', 1).map(([, x]) => x), by: '試験', yamatoReceived: true }), /旧伝票/);
  assert.deepEqual(s.state(), START);
});

test('番号を渡さない確定は断る。封入物だけ出荷済みで止まった箱は、続きの時に番号を残し、取り消せば旧伝票になる', async (t) => {
  const s = await setup(t);
  const checked = s.steps('9002', 1).map(([, x]) => x);
  assert.throws(() => s.app.ship.confirm('9002', { box: 1, checked, by: '試験', yamatoReceived: true }), /伝票番号がまだ/);
  assert.deepEqual(s.state(), START);
  await s.pack('9002', 1);
  s.app.enclosures.shipConfirmed('9002', { box: 1, checked });
  assert.equal(await s.press('9002', 1), 303);
  assert.deepEqual(s.app.ship.slipsOf('9002', 1, 1), ['000000000003']);
  await s.askUndo('9002', 1); await s.approve();
  assert.deepEqual(s.app.ship.oldSlips().map((o) => o.tracking), ['000000000003']);
});

test('旧伝票：発送の後で番号が直された箱は、取り消すと両方の番号が使えなくなる。番号が数字で届いても同じ', async (t) => {
  const s = await setup(t);
  await s.pack('9002', 1); await s.press('9002', 1);
  const row = s.receipts.find((r) => r.orderId === '9002');
  row.tracking = 100000000093;
  await s.askUndo('9002', 1); await s.approve();
  assert.deepEqual(s.app.ship.oldSlips().map((o) => o.tracking).sort(), ['000000000003', '100000000093']);
  await s.pack('9002', 1);
  for (const n of [100000000093, '100000000093', '000000000003']) { row.tracking = n; assert.equal(await s.press('9002', 1), 400); }
  assert.match(await s.get('/mail'), /00009002：旧伝票の番号です/);
  row.tracking = '000000000094';
  assert.equal(await s.press('9002', 1), 303);
});

test('旧伝票：古い「出荷」の入口で出した箱は、番号の記録がないので、取り消した後は発送ボタンを出さない', async (t) => {
  const s = await setup(t);
  s.app.enclosures.ship('9002', { box: 1, checked: s.steps('9002', 1).map(([, x]) => x) });
  await s.askUndo('9002', 1); await s.approve();
  await s.pack('9002', 1);
  assert.ok((await s.get('/order?id=9002')).includes('旧伝票の番号の記録がありません'));
  assert.equal(await s.press('9002', 1), 400);
});

test('同じ伝票番号がほかの注文に付いている箱と、番号の形が違う箱には、発送ボタンを出さない', async (t) => {
  const s = await setup(t);
  await s.pack('9002', 1); await s.press('9002', 1);
  await s.pack('9004', 1);
  const row = s.receipts.find((r) => r.orderId === '9004');
  for (const [n, reason] of [['000000000003', '同じ伝票番号が'], ['0000-0000-0004', '伝票番号の形が違います']]) {
    row.tracking = n;
    const page = await s.get('/order?id=9004');
    assert.ok(page.includes(reason) && !page.includes('発送ボタン</button>'), n);
    assert.equal(await s.press('9004', 1), 400);
  }
  assert.throws(() => s.app.ship.confirm('9004', { box: 1, tracking: '000000000003', checked: s.steps('9004', 1).map(([, x]) => x), by: '試験', yamatoReceived: true }), /ほかの箱でもう使っています/);
  assert.ok((await s.get('/order?id=9002')).includes('伝票番号：000000000003'));
});

test('送り方・温度帯・商品の対応が分からない注文は、理由が出てボタンがなく、直接送っても何も動かない', async (t) => {
  const s = await setup(t);
  for (const [id, reason] of [['9007', 'SAMPLE-M: 入り数が登録されていない'], ['9008', 'SAMPLE-N: 温度帯（常温・冷蔵・冷凍）が登録されていない'], ['9009', '商品の対応が分からない明細があります']]) {
    const page = await s.get(`/order?id=${id}`);
    assert.ok(page.includes(reason) && !page.includes('</button>'), id);
    assert.equal(await s.pack(id, 1), 400);
    assert.equal(await s.press(id, 1), 409);
  }
  const plan = s.plans['9001']; // 2箱の片方だけ分からない時も、両方止める
  s.order('9001').lines.find((l) => l.id === plan.parcels[1].lines[0].lineId).sku = 'SAMPLE-N';
  for (const no of [1, 2]) assert.match(s.app.ship.stopReason('9001', no), /温度帯/);
  assert.deepEqual(s.state(), START);
});

test('在庫が古い取り込みのままでも、箱に入れる今の品の対応が分からなければ止まる', async (t) => {
  const s = await setup(t);
  const order = s.order('9002');
  s.app.enclosures.assign({ ...order, lines: [...order.lines, { id: '2', sku: 'ZZZ', name: '後から足した品', quantity: 1, options: {} }], recipient: order.buyer });
  assert.match(s.app.ship.stopReason('9002', 1), /商品の対応が分からない明細があります（.*ZZZ/);
  assert.equal(await s.pack('9002', 1), 400);
});

test('名入れの注文は、制作が終わった記録がなければどの箱も止まり、記録が入ると進む。名入れのない注文は止まらない', async (t) => {
  const s = await setup(t);
  const o = s.order('9010');
  const slip = { 1: '000000000010', 2: '000000000011' };
  const direct = (box) => s.app.ship.confirm('9010', { box, tracking: slip[box], checked: s.steps('9010', box).map(([, x]) => x), by: '試験', yamatoReceived: true });
  for (const answer of ['waiting', undefined, '']) { // 記録がない時も、分からない時も同じ
    o.nameWork = answer;
    for (const box of [1, 2]) {
      assert.throws(() => direct(box), /名入れの制作が終わった記録がありません/); // 画面を通さない確定も断る
      assert.equal(await s.pack('9010', box), 400);
      assert.equal(await s.press('9010', box), 409);
    }
    const page = await s.get('/order?id=9010');
    assert.ok(page.includes('名入れの制作が終わった記録がありません') && !page.includes('</button>'));
  }
  assert.deepEqual(s.state(), START);

  // 名入れのない注文は、この理由では止まらない
  assert.equal(await s.pack('9002', 1), 303);
  assert.equal(await s.press('9002', 1), 303);

  o.nameWork = 'done';
  assert.equal(await s.pack('9010', 1), 303);
  assert.equal(await s.pack('9010', 2), 303);
  assert.equal(await s.press('9010', 1), 303);
  o.nameWork = 'waiting'; // 箱のチェックの後で記録が取り消されたら、残りの箱は確定でも止まる
  assert.ok(!(await s.get('/order?id=9010')).includes('発送ボタン</button>'));
  assert.notEqual(await s.press('9010', 2), 303);
  assert.throws(() => direct(2), /名入れの制作が終わった記録がありません/);
  assert.deepEqual([s.box('9010', 1).shipped, s.box('9010', 2).shipped].map(Boolean), [true, false]);
  o.nameWork = 'done';
  assert.equal(await s.press('9010', 2), 303);
});

test('判定の側が答えなかったり、はっきり「出してよい」と返さなかったりしたら、確定も止まる', async (t) => {
  const s = await setup(t);
  const direct = () => s.app.ship.confirm('9002', { box: 1, tracking: '000000000003', checked: s.steps('9002', 1).map(([, x]) => x), by: '試験', yamatoReceived: true });
  for (const answer of [undefined, null, '', 0, 1, 'true', {}, Promise.resolve(true)]) {
    s.canShip = () => answer;
    assert.throws(direct, /この注文は出荷できません/);
  }
  s.canShip = () => { throw new Error('制作の記録を読めません'); };
  assert.throws(direct, /制作の記録を読めません/);
  assert.equal(await s.press('9002', 1), 409);
  assert.deepEqual(s.state(), START);
});

'use strict';
// 出荷の取り消し。封入物・完成品の在庫・出荷確定の記録が、一緒に、一度だけ戻ることを架空の注文で確かめる。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createShipConfirm } = require('./confirm.cjs');
const { createEnclosures, UserError } = require('../enclosure/enclosure.cjs');
const { makeServer } = require('../enclosure/server.cjs');
const { createStock } = require('../stock/stock.cjs');

// 注文10個を箱1に4個、箱2に6個。完成品20個、失敗1個を承認して19個。封入物は10枚。
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unship-'));
  const clock = { at: Date.parse('2026-12-23T01:00:00Z') };
  const now = () => new Date(clock.at += 1000);
  const s = { dir, clock };
  s.openEnclosures = () => createEnclosures({ file: path.join(dir, 'e.db'), config: require('../enclosure/config.json'), now });
  s.openStock = () => createStock({ file: path.join(dir, 's.db'), config: require('../stock/config.json'), now });
  s.openConfirm = (enclosures = s.enclosures, stock = s.stock) => createShipConfirm({ file: path.join(dir, 'c.db'), enclosures, stock, now, canShip: (id, box) => s.canShip(id, box), slipNumbers: () => [] });
  s.canShip = () => true; // 受注側の判定の代わり
  s.enclosures = s.openEnclosures();
  s.stock = s.openStock();
  s.confirm = s.openConfirm();
  s.restart = () => {
    s.confirm.close(); s.enclosures.close(); s.stock.close();
    s.enclosures = s.openEnclosures(); s.stock = s.openStock(); s.confirm = s.openConfirm();
  };
  s.stock.saveMaterial({ code: 'CUP', name: '見本の完成品', stock: 20, deduct: 'ship' }, { opening: true });
  s.stock.saveMaterial({ code: 'SEAL', name: '見本の名入れシール', stock: 50 }, { opening: true });
  s.stock.saveProduct({ code: 'CUPS', name: '見本の完成品', parts: [{ material: 'CUP', qty: 1 }, { material: 'SEAL', qty: 1 }] });
  s.stock.order({ id: 'T1', channel: 'shop', lines: [{ sku: 'CUPS', quantity: 10 }] });
  s.stock.use('T1', { run: 'make', lines: [{ code: 'CUPS', quantity: 10 }], by: 'hanako' });
  s.stock.spoil('T1', { run: 'bad', material: 'CUP', quantity: 1, reason: '割れた', by: 'hanako' });
  s.stock.decideSpoil(s.stock.spoils()[0].id, { by: 'yoshi', role: 'admin', approve: true });
  s.card = s.enclosures.saveItem({ name: '見本のカード', channels: ['shop'], stock: 10, low: 0 }, { opening: true });
  s.enclosures.assign({ id: 'T1', channel: 'shop', lines: [{ id: '1', sku: 'CUPS', name: '見本の完成品', quantity: 10 }],
    parcels: [{ no: 1, lines: [{ lineId: '1', quantity: 4 }] }, { no: 2, lines: [{ lineId: '1', quantity: 6 }] }] });
  s.enclosures.setManual('T1', [s.card], 'hanako');
  s.checked = (box) => s.enclosures.cardSteps('T1').filter((x) => x.id.startsWith(`enc-b${box}-`)).map((x) => x.id);
  // 出すたびに新しい伝票番号（12桁）
  const slip = (box) => String((s.enclosures.view('T1').boxes.find((b) => b.no === box)?.seq ?? 1) * 100 + (Number(box) || 0)).padStart(12, '0');
  s.press = (box, extra = {}) => s.confirm.confirm('T1', { box, tracking: slip(box), checked: s.checked(box), by: 'hanako', yamatoReceived: true, ...extra });
  s.ask = (extra = {}) => s.enclosures.unship('T1', { box: 1, by: 'hanako', reason: '集荷の前に押した', place: 'store', ...extra });
  s.boss = { by: 'yoshi', role: 'admin', approve: true, inStore: true };
  s.request = () => s.enclosures.unshipRequests()[0];
  s.approve = (extra = {}) => s.enclosures.decideUnship(s.request().id, { ...s.boss, ...extra });
  const cup = (key) => s.stock.materials().find((m) => m.code === 'CUP')[key];
  s.cup = cup;
  // [完成品, 封入物, 有効な出荷確定]
  s.state = () => [cup('stock'), s.enclosures.item(s.card).stock, s.confirm.list().length];
  t.after(() => { for (const x of [s.confirm, s.enclosures, s.stock]) { try { x.close(); } catch { /* 閉じてある */ } } fs.rmSync(dir, { recursive: true, force: true }); });
  return s;
}
async function api(t, s) {
  const server = makeServer({ store: s.enclosures, apiToken: 'p'.repeat(32) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  return async (p, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${p}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${'p'.repeat(32)}` }, body: body && JSON.stringify(body) });
    return { status: res.status, ...await res.json() };
  };
}

test('OMSの入口から：別の管理者が承認すると、完成品15→19、封入物9→10、有効な確定1→0', async (t) => {
  const s = setup(t);
  const call = await api(t, s);
  assert.deepEqual(s.state(), [19, 10, 0]);
  s.press(1);
  assert.deepEqual([s.state(), s.cup('reserved')], [[15, 9, 1], 6]);
  assert.equal((await call('/api/unship', { id: 'T1', box: 1, by: 'hanako', reason: '集荷の前に押した', place: 'store' })).requested, true);
  const { requests: [r] } = await call('/api/unship/requests');
  const seal = s.stock.materials().find((m) => m.code === 'SEAL').stock;
  assert.equal((await call('/api/unship/decide', { id: r.id, by: 'yoshi', role: 'admin', approve: true, inStore: true })).decided, true);
  assert.deepEqual([s.state(), s.cup('reserved')], [[19, 10, 0], 10]);
  assert.equal(s.stock.materials().find((m) => m.code === 'SEAL').stock, seal); // 使った材料は戻さない
  assert.deepEqual(s.enclosures.view('T1').boxes.map((b) => b.shipped), [false, false]);
});

test('申請だけ、本人の承認、スタッフの承認、却下では何も戻らない', (t) => {
  const s = setup(t);
  s.press(1);
  s.ask();
  assert.throws(() => s.approve({ by: 'hanako' }), /自分が申請/);
  assert.throws(() => s.approve({ role: 'staff' }), /スーパーユーザー/);
  assert.deepEqual(s.state(), [15, 9, 1]);
  assert.equal(s.approve({ approve: false }), true);
  assert.deepEqual([s.state(), s.request().status], [[15, 9, 1], 'rejected']);
  assert.equal(s.approve(), false); // 却下した申請は、後から承認できない
  assert.deepEqual(s.state(), [15, 9, 1]);
});

test('出荷した別の箱は変わらない', (t) => {
  const s = setup(t);
  s.press(1); s.press(2);
  assert.deepEqual(s.state(), [9, 9, 2]);
  s.ask(); s.approve();
  assert.deepEqual([s.state(), s.confirm.list()[0].no], [[13, 10, 1], 2]);
});

test('元の履歴を残し、対象・理由・申請者・承認者・時刻を足す', (t) => {
  const s = setup(t);
  s.press(1);
  const [before] = s.confirm.list();
  s.ask(); s.approve();
  const [h] = s.confirm.history('T1');
  assert.deepEqual([h.orderId, h.no, h.seq, h.shippedAt, h.by], ['T1', 1, 1, before.shippedAt, 'hanako']);
  assert.deepEqual([h.undone.request, h.undone.reason, h.undone.requestedBy, h.undone.approvedBy], [s.request().id, '集荷の前に押した', 'hanako', 'yoshi']);
  assert.ok(h.undone.requestedAt > h.shippedAt && h.undone.approvedAt > h.undone.requestedAt);
  assert.deepEqual([s.request().reason, s.request().place, s.request().status], ['集荷の前に押した', 'store', 'approved']);
});

test('理由がない、引き渡した、場所が分からない、承認者が現物を見ていない時は保留', (t) => {
  const s = setup(t);
  s.press(1);
  assert.throws(() => s.ask({ reason: '' }), /理由/);
  assert.throws(() => s.ask({ place: 'どこか' }), /箱の場所/);
  s.ask({ place: 'handed' });
  assert.throws(() => s.approve(), /引き渡した箱/);
  assert.match(s.enclosures.digestLines().join(), /引き渡した箱.*T1/);
  s.approve({ approve: false });
  s.ask({ place: undefined });
  assert.throws(() => s.approve(), /場所が分からない/);
  s.approve({ approve: false });
  s.ask();
  assert.throws(() => s.approve({ inStore: undefined }), /現物/);
  assert.deepEqual([s.state(), s.request().status], [[15, 9, 1], 'pending']);
});

test('引き渡した箱の保留中も、別の箱の取り消しは申請できる', (t) => {
  const s = setup(t);
  s.press(1); s.press(2);
  assert.equal(s.ask({ box: 2, place: 'handed' }), true);
  assert.equal(s.ask(), true);
  s.approve();
  assert.deepEqual(s.state(), [13, 10, 1]);
});

test('同じ承認を別々の接続から送っても、戻るのは一度', (t) => {
  const s = setup(t);
  s.press(1); s.ask();
  const enclosures = s.openEnclosures();
  const stock = s.openStock();
  const confirm = s.openConfirm(enclosures, stock);
  t.after(() => { confirm.close(); enclosures.close(); stock.close(); });
  const { id } = s.request();
  assert.deepEqual([s.enclosures.decideUnship(id, s.boss), enclosures.decideUnship(id, { ...s.boss, by: 'senmu' }), s.enclosures.decideUnship(id, s.boss)], [true, false, false]);
  assert.deepEqual(s.state(), [19, 10, 0]);
});

// 1 = 確定の取り消しを書いた後、2 = 在庫を戻した後
for (const [step, where] of [[1, '確定の取り消しを書いた後'], [2, '完成品を戻した後']]) {
  for (const how of ['承認の押し直し', '再起動']) {
    test(`途中で止まる（${where}）→ ${how}で続きから。戻るのは一度、途中は再出荷できない`, (t) => {
      const s = setup(t);
      s.press(1); s.ask();
      const real = s.stock.unshipped;
      s.stock.unshipped = (...a) => { if (step === 2) real(...a); throw new Error('止まった'); };
      assert.throws(() => s.approve(), /止まった/);
      s.stock.unshipped = real;
      assert.equal(s.request().status, 'correcting');
      assert.match(s.enclosures.digestLines().join(), /途中で止まっています.*T1/);
      assert.throws(() => s.press(1), /訂正の途中/);
      assert.throws(() => s.approve({ approve: false }), /却下できません/);
      assert.equal(s.ask(), false);
      if (how === '再起動') s.restart(); else assert.equal(s.approve(), true);
      assert.deepEqual([s.state(), s.request().status], [[19, 10, 0], 'approved']);
      s.restart();
      assert.equal(s.approve(), false);
      assert.deepEqual(s.state(), [19, 10, 0]);
    });
  }
}

test('再出荷：古いチェックは使えない。新しいチェックと集荷確認で19→15、10→9、有効な確定1件', (t) => {
  const s = setup(t);
  const old = s.checked(1);
  const box2 = s.checked(2);
  s.press(1); s.ask(); s.approve();
  assert.throws(() => s.press(1, { checked: old }), /出荷できません/); // 遅れて届いた、前の確定の再送
  assert.throws(() => s.press(1, { yamatoReceived: undefined }), /半券/);
  assert.deepEqual([s.state(), s.checked(2)], [[19, 10, 0], box2]);
  assert.ok(s.checked(1).every((id) => /^enc-b1-[a-z0-9-]+$/.test(id) && !old.includes(id)));
  assert.equal(s.press(1).added, true);
  assert.equal(s.press(1).added, false);
  assert.deepEqual([s.state(), s.confirm.list()[0].seq], [[15, 9, 1], 2]);
  assert.deepEqual(s.confirm.history('T1').map((h) => [h.seq, Boolean(h.undone)]), [[1, true], [2, false]]);
});

test('回数（seq）を渡した確定は、取り消す前の画面から届いたら断る。続きの記録は同じ回数で通る', (t) => {
  const s = setup(t);
  s.press(1, { seq: 1 });
  assert.deepEqual(s.press(1, { seq: 1 }), { added: false });
  s.ask(); s.approve();
  assert.throws(() => s.press(1, { seq: 1 }), (e) => e instanceof UserError && /前の出荷の画面/.test(e.message));
  assert.deepEqual(s.state(), [19, 10, 0]);
  s.press(1, { seq: 2 });
  assert.deepEqual(s.state(), [15, 9, 1]);
});

test('再出荷の後に届いた古い取り消し（申請・承認の再送）は、新しい確定に影響しない', (t) => {
  const s = setup(t);
  s.press(1); s.ask(); s.approve();
  const { id } = s.request();
  s.press(1);
  assert.equal(s.enclosures.decideUnship(id, s.boss), false);
  assert.throws(() => s.ask(), /前の出荷/);
  assert.throws(() => s.ask({ seq: 1 }), /前の出荷/);
  assert.throws(() => s.ask({ box: undefined }), /前の出荷/);
  assert.deepEqual([s.state(), s.enclosures.unshipRequests().length], [[15, 9, 1], 1]);
  assert.equal(s.ask({ seq: 2 }), true); // 新しい確定を指して取り消すことはできる
  s.approve();
  assert.deepEqual(s.state(), [19, 10, 0]);
});

test('出荷確定が途中で止まっていた箱も取り消せる。遅れて届いた続きで在庫は減らない', (t) => {
  const s = setup(t);
  const real = s.stock.shipped;
  let late;
  s.stock.shipped = (...a) => { late = a; throw new Error('止まった'); };
  assert.throws(() => s.press(1), /止まった/);
  s.stock.shipped = real;
  assert.deepEqual(s.state(), [19, 9, 1]); // 在庫だけまだ
  s.ask(); s.approve();
  assert.deepEqual(s.state(), [19, 10, 0]);
  assert.equal(s.stock.shipped(...late), false);
  assert.deepEqual(s.state(), [19, 10, 0]);
  s.press(1);
  assert.deepEqual(s.state(), [15, 9, 1]);
});

test('出荷確定の処理中に取り消しが終わったら、その確定は有効にせず、在庫も減らさない', (t) => {
  const s = setup(t);
  const real = s.enclosures.shipConfirmed;
  s.enclosures.shipConfirmed = (...a) => { const r = real(...a); s.ask(); s.approve(); return r; };
  assert.throws(() => s.press(1), /取り消されています/);
  s.enclosures.shipConfirmed = real;
  assert.deepEqual(s.state(), [19, 10, 0]);
  s.press(1);
  assert.deepEqual(s.state(), [15, 9, 1]);
});

test('箱を指定しない申請は、出した箱をまとめて戻す', (t) => {
  const s = setup(t);
  s.press(1); s.press(2);
  s.ask({ box: undefined });
  assert.deepEqual([s.request().boxes, s.request().seqs], [[1, 2], { 1: 1, 2: 1 }]);
  s.approve();
  assert.deepEqual([s.state(), s.cup('reserved')], [[19, 10, 0], 10]);
});

test('材料の表を変えても、戻すのは出した時に減らした数', (t) => {
  const s = setup(t);
  s.press(1);
  s.stock.saveProduct({ code: 'CUPS', name: '見本の完成品', parts: [{ material: 'CUP', qty: 3 }] });
  s.ask(); s.approve();
  assert.equal(s.cup('stock'), 19);
});

test('棚卸し：取り消しを待つ間は、数えた結果の確定を止める。終われば数えられ、その後の出荷には響かない', (t) => {
  const s = setup(t);
  const { id } = s.stock.materials().find((m) => m.code === 'CUP');
  const count = (n) => s.stock.submitCount({ [id]: n }, { reason: '見本', by: 'hanako' });
  s.press(1);
  s.stock.decideCount(count(15), { by: 'yoshi', role: 'admin', approve: true });
  const c = count(19);
  s.ask();
  assert.throws(() => s.approve(), /承認待ちの棚卸しがあります/);
  assert.deepEqual([s.state(), s.request().status], [[15, 9, 1], 'pending']); // 何も始めていない
  assert.throws(() => s.stock.decideCount(c, { by: 'yoshi', role: 'admin', approve: true }), /取り消しを待っている箱/);
  s.stock.decideCount(c, { by: 'yoshi', role: 'admin', approve: false });
  s.approve({ boxCounted: false }); // 最後に承認された15個は、箱の中身を数えていない
  s.stock.decideCount(count(19), { by: 'yoshi', role: 'admin', approve: true }); // 取り消しの後は数えられる
  assert.deepEqual(s.state(), [19, 10, 0]);
  s.press(1);
  s.ask({ seq: 2 }); s.approve();
  assert.deepEqual(s.state(), [19, 10, 0]);
});

test('取り消した注文の箱を戻すと、棚に戻って取り置きは増えない', (t) => {
  const s = setup(t);
  s.press(1); s.stock.cancel('T1');
  s.ask(); s.approve();
  assert.deepEqual([s.state(), s.cup('reserved')], [[19, 10, 0], 0]);
});

test('出荷確定や在庫の部品とつながっていない時は、承認できない（封入物だけ戻さない）', (t) => {
  const s = setup(t);
  s.press(1); s.ask();
  s.confirm.close();
  assert.throws(() => s.approve(), /つながっていない/);
  s.confirm = s.openConfirm(s.enclosures, null);
  assert.throws(() => s.approve(), /つながっていない/);
  assert.deepEqual([s.state(), s.request().status], [[15, 9, 1], 'pending']);
});

test('発送メールの下書き：取り消した便は使わず記録に残す。再出荷で新しい下書きが1通', (t) => {
  const s = setup(t);
  const ready = (tracking) => [{ key: 'shipped:T1:1', tracking, mail: { to: 'hanako@example.com', subject: '見本', body: `番号 ${tracking}` } }];
  s.press(1);
  assert.deepEqual(s.confirm.saveDrafts(ready('000000000001')).added, ['shipped:T1:1']);
  s.ask(); s.approve();
  assert.deepEqual([s.confirm.drafts(), s.confirm.undoneDrafts().map((d) => d.tracking)], [[], ['000000000001']]);
  assert.deepEqual(s.confirm.saveDrafts(ready('000000000001')), { added: [], changed: [], unconfirmed: ['shipped:T1:1'] }); // 取り消しの前に作った物が遅れて届いた
  s.press(1);
  assert.deepEqual(s.confirm.saveDrafts(ready('000000000001')), { added: [], changed: [], retired: ['shipped:T1:1'] }); // 出し直した後も、前の伝票番号では作らない
  assert.deepEqual(s.confirm.saveDrafts(ready('000000000002')).added, ['shipped:T1:1']);
  assert.deepEqual(s.confirm.undoneDrafts().map((d) => d.tracking), ['000000000001']); // 前の下書きは消えない
  assert.deepEqual(s.confirm.drafts().map((d) => d.tracking), ['000000000002']);
});

test('画面：理由と場所を入れて申請し、現物を確かめた印を付けて承認する', async (t) => {
  const s = setup(t);
  s.press(1);
  const server = makeServer({ store: s.enclosures, apiToken: 'p'.repeat(32) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const go = (p, user, role, body) => fetch(base + p, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { 'x-oms-user': user, 'x-oms-role': role, origin: base }, body: body && new URLSearchParams(body) });
  assert.match(await (await go('/order?id=T1', 'hanako', 'staff')).text(), /name="reason"[\s\S]*店内にある/);
  assert.equal((await go('/unship', 'hanako', 'staff', { order: 'T1', box: '1', seq: '1', reason: '集荷の前', place: 'store' })).status, 303);
  const page = await (await go('/', 'yoshi', 'admin')).text();
  assert.match(page, /集荷の前[\s\S]*name="inStore"/);
  const { id } = s.request();
  assert.equal((await go('/unship/decide', 'yoshi', 'admin', { id, decision: 'approve' })).status, 400);
  assert.equal((await go('/unship/decide', 'yoshi', 'admin', { id, decision: 'approve', inStore: '1' })).status, 303);
  assert.deepEqual(s.state(), [19, 10, 0]);
});

test('前の版のファイルを開いても、確定済みの箱を取り消せる。減らした数の記録がなければ保留', (t) => {
  const s = setup(t);
  const { DatabaseSync } = require('node:sqlite');
  s.press(1);
  for (const x of [s.confirm, s.enclosures, s.stock]) x.close();
  // 前の版にはなかった表と欄を消して、前の版の形に戻す。
  const old = (name, sql) => { const db = new DatabaseSync(path.join(s.dir, name)); db.exec(sql); db.close(); };
  old('c.db', "CREATE TABLE IF NOT EXISTS confirmed (order_id TEXT NOT NULL, parcel INTEGER NOT NULL, shipped_at TEXT NOT NULL, by TEXT NOT NULL, PRIMARY KEY(order_id, parcel)) STRICT; INSERT INTO confirmed SELECT order_id, parcel, shipped_at, by FROM confirmations; DROP TABLE confirmations; DROP TABLE undone;");
  old('e.db', 'DROP TABLE shipments; ALTER TABLE unship_requests DROP COLUMN reason; ALTER TABLE unship_requests DROP COLUMN place; ALTER TABLE unship_requests DROP COLUMN seqs;');
  old('s.db', 'DROP TABLE ship_parts; DROP TABLE ship_undos;');
  s.enclosures = s.openEnclosures(); s.stock = s.openStock(); s.confirm = s.openConfirm();
  assert.deepEqual(s.state(), [15, 9, 1]);
  s.ask();
  assert.throws(() => s.approve(), /減らした数の記録がない/);
  assert.deepEqual([s.state(), s.request().status], [[15, 9, 1], 'pending']);
  s.press(2); // 新しい版で出した箱は戻せる
  s.ask({ box: 2 }); s.approve();
  assert.deepEqual(s.state(), [15, 9, 1]);
});

// 出荷の前は19個、箱1は4個。取り消した後の正しい数は、いつ、どう数えても19個。
for (const when of ['申請の前', '申請の後']) for (const boxCounted of [false, true]) {
  test(`棚卸し：${when}に、箱の中身を${boxCounted ? '入れて' : '入れずに'}数えても、取り消した後は19個`, (t) => {
    const s = setup(t);
    const { id } = s.stock.materials().find((m) => m.code === 'CUP');
    const count = () => s.stock.decideCount(s.stock.submitCount({ [id]: boxCounted ? 19 : 15 }, { reason: '見本', by: 'hanako' }), { by: 'yoshi', role: 'admin', approve: true });
    s.press(1);
    if (when === '申請の前') count();
    s.ask();
    if (when === '申請の後') { // 取り消しの部品とつながっていない別の在庫画面から数えた時も、数は合う
      const other = s.openStock();
      const c = other.submitCount({ [id]: boxCounted ? 19 : 15 }, { reason: '見本', by: 'hanako' });
      other.decideCount(c, { by: 'yoshi', role: 'admin', approve: true });
      other.close();
    }
    assert.throws(() => s.approve(), (e) => e.need === 'boxCounted' && /この箱の中身も数えたか/.test(e.message));
    assert.throws(() => s.approve({ boxCounted: 'yes' }), /この箱の中身も数えたか/); // true か false だけ
    assert.deepEqual([s.request().status, s.request().boxCounted, s.confirm.list().length], ['pending', null, 1]); // 何も始めていない
    s.approve({ boxCounted });
    assert.deepEqual([s.state(), s.request().boxCounted], [[19, 10, 0], boxCounted]);
    s.approve({ boxCounted: !boxCounted }); // 承認の再送で答えを変えても動かない
    assert.deepEqual(s.state(), [19, 10, 0]);
  });
}

test('棚卸し：封入物の数え直しも、箱の中身を数えたかで戻す数が変わる', (t) => {
  for (const boxCounted of [false, true]) {
    const s = setup(t);
    s.press(1);
    s.enclosures.decideItemCount(s.enclosures.submitItemCount(s.card, boxCounted ? 10 : 9, { by: 'hanako' }), { by: 'yoshi', role: 'admin', approve: true });
    s.ask();
    assert.throws(() => s.approve(), (e) => e.need === 'boxCounted');
    s.approve({ boxCounted });
    assert.deepEqual(s.state(), [19, 10, 0]);
  }
});

test('棚卸し：出荷より前に数えた物や、別の材料の棚卸しでは聞かない', (t) => {
  const s = setup(t);
  const { id } = s.stock.materials().find((m) => m.code === 'CUP');
  const seal = s.stock.materials().find((m) => m.code === 'SEAL').id;
  const count = (counts) => s.stock.decideCount(s.stock.submitCount(counts, { reason: '見本', by: 'hanako' }), { by: 'yoshi', role: 'admin', approve: true });
  count({ [id]: 19 });
  s.press(1);
  count({ [seal]: 40 });
  s.ask(); s.approve();
  assert.deepEqual(s.state(), [19, 10, 0]);
});

test('棚卸しの答えは、途中で止まっても残り、再起動で続きに使う', (t) => {
  for (const boxCounted of [false, true]) {
    const s = setup(t);
    const { id } = s.stock.materials().find((m) => m.code === 'CUP');
    s.press(1);
    s.stock.decideCount(s.stock.submitCount({ [id]: boxCounted ? 19 : 15 }, { reason: '見本', by: 'hanako' }), { by: 'yoshi', role: 'admin', approve: true });
    s.ask();
    const real = s.stock.unshipped;
    s.stock.unshipped = () => { throw new Error('停電'); };
    assert.throws(() => s.approve({ boxCounted }), /停電/);
    assert.equal(s.request().status, 'correcting');
    s.stock.unshipped = real;
    s.restart();
    assert.deepEqual([s.request().status, s.state()], ['approved', [19, 10, 0]]);
  }
});

test('OMSの入口と画面から：棚卸しをした時だけ、箱の中身を数えたかを聞く', async (t) => {
  const s = setup(t);
  const call = await api(t, s);
  const { id } = s.stock.materials().find((m) => m.code === 'CUP');
  s.press(1);
  s.stock.decideCount(s.stock.submitCount({ [id]: 15 }, { reason: '見本', by: 'hanako' }), { by: 'yoshi', role: 'admin', approve: true });
  s.ask();
  const r = await call('/api/unship/decide', { id: s.request().id, ...s.boss });
  assert.deepEqual([r.status, r.need], [400, 'boxCounted']);
  assert.equal((await call('/api/unship/decide', { id: s.request().id, ...s.boss, boxCounted: false })).decided, true);
  assert.deepEqual(s.state(), [19, 10, 0]);
});

test('出荷してよいかの判定：true の時だけ確定する。だめな時は何も動かず、理由が出る', (t) => {
  const s = setup(t);
  const checked = s.checked(1);
  for (const [answer, message] of [['受注が取り消されています', /受注が取り消されています/], [false, /確かめられません/], [undefined, /確かめられません/], [Promise.resolve(true), /確かめられません/]]) {
    s.canShip = () => answer;
    assert.throws(() => s.press(1, { checked }), (e) => e instanceof UserError && message.test(e.message));
  }
  assert.deepEqual([s.state(), s.confirm.history('T1')], [[19, 10, 0], []]);
  const asked = [];
  s.canShip = (...a) => { asked.push(a); return true; };
  s.press(1);
  assert.deepEqual([asked, s.state()], [[['T1', 1]], [15, 9, 1]]);
  s.canShip = () => '受注が取り消されています';
  assert.deepEqual(s.press(1), { added: false }); // もう出した箱の押し直しは、何も変えない
  assert.throws(() => s.press(2), /受注が取り消されています/);
  assert.deepEqual(s.state(), [15, 9, 1]);
  const bare = createShipConfirm({ file: ':memory:', enclosures: s.enclosures, stock: s.stock });
  assert.throws(() => bare.confirm('T1', { box: 2, tracking: '000000000002', checked: s.checked(2), by: 'hanako', yamatoReceived: true }), /判定.*つながっていない/);
  bare.close();
});

test('途中で止まった確定の続きは、その後で注文が取り消されても最後まで記録する', (t) => {
  const s = setup(t);
  const real = s.stock.shipped;
  s.stock.shipped = () => { throw new Error('停電'); };
  assert.throws(() => s.press(1), /停電/);
  s.stock.shipped = real;
  s.canShip = () => '受注が取り消されています';
  s.press(1);
  assert.deepEqual(s.state(), [15, 9, 1]);
});

test('確定できない理由は、全部、画面に出せる形で返る', (t) => {
  const s = setup(t);
  for (const [how, message] of [[{ yamatoReceived: false }, /半券/], [{ by: '' }, /担当者/], [{ box: undefined }, /どの箱/], [{ box: 9 }, /その箱はありません/], [{ checked: [] }, /出荷できません/]]) {
    assert.throws(() => s.press(1, how), (e) => e instanceof UserError && message.test(e.message));
  }
  assert.deepEqual(s.state(), [19, 10, 0]);
});

test('商品の対応が分からない注文と、在庫に取り込んでいない注文は、確定できない。何も動かない', (t) => {
  const s = setup(t);
  const before = s.state();
  s.stock.order({ id: 'T1', channel: 'shop', lines: [{ sku: 'NO-SUCH-SKU', quantity: 1 }] });
  assert.match(s.confirm.stopReason('T1', 1), /商品の対応が分からない明細があります（.*NO-SUCH-SKU/);
  assert.throws(() => s.press(1), (e) => e instanceof UserError && /商品の対応が分からない/.test(e.message));
  assert.match(s.stock.shipStop('まだない注文'), /取り込まれていない/);
  assert.deepEqual(s.state(), before);
});

test('お店のコードを変えた注文は、取り込み直すまで確定できない', (t) => {
  const s = setup(t);
  s.stock.saveProduct({ code: 'NEW', name: '別の完成品', parts: [{ material: 'CUP', qty: 1 }] });
  s.stock.decideCodeChange(s.stock.requestCodeChange({ channel: 'shop', sku: 'CUPS', product: 'NEW', reason: 'つなぎ間違い', by: 'hanako' }), { by: 'yoshi', role: 'admin', approve: true });
  assert.throws(() => s.press(1), /取り込み直して/);
  assert.deepEqual(s.state(), [19, 10, 0]);
  s.stock.order({ id: 'T1', channel: 'shop', lines: [{ sku: 'CUPS', quantity: 10 }] });
  s.press(1);
  assert.deepEqual(s.state(), [15, 9, 1]);
});

test('棚卸し：取り消しの申請中と訂正の途中は、その箱に入っている物だけ数えられない', (t) => {
  const s = setup(t);
  const id = (code) => s.stock.materials().find((m) => m.code === code).id;
  const count = (code, n) => s.stock.submitCount({ [id(code)]: n }, { reason: '見本', by: 'hanako' });
  const other = s.enclosures.saveItem({ name: '別のカード', channels: ['shop'], stock: 5, low: 0 }, { opening: true });
  s.press(1);
  s.ask();
  const stopped = () => {
    assert.throws(() => count('CUP', 15), (e) => /見本の完成品は、出荷の取り消しを待っている箱（T1）/.test(e.message));
    assert.throws(() => s.enclosures.submitItemCount(s.card, 9, { by: 'hanako' }), /見本のカード.*取り消しを待っている箱/);
  };
  stopped();
  s.stock.decideCount(count('SEAL', 40), { by: 'yoshi', role: 'admin', approve: true });
  s.enclosures.decideItemCount(s.enclosures.submitItemCount(other, 4, { by: 'hanako' }), { by: 'yoshi', role: 'admin', approve: true });
  const real = s.stock.unshipped;
  s.stock.unshipped = () => { throw new Error('停電'); };
  assert.throws(() => s.approve(), /停電/);
  stopped(); // correcting
  s.stock.unshipped = real;
  s.approve();
  assert.deepEqual(s.state(), [19, 10, 0]);
  s.stock.decideCount(count('CUP', 19), { by: 'yoshi', role: 'admin', approve: true });
  s.enclosures.submitItemCount(s.card, 10, { by: 'hanako' });
  assert.deepEqual(s.state(), [19, 10, 0]);
});

test('棚卸し：却下した後と、引き渡した箱・場所が分からない箱の保留中は、数えられる', (t) => {
  const s = setup(t);
  const { id } = s.stock.materials().find((m) => m.code === 'CUP');
  const count = () => { const c = s.stock.submitCount({ [id]: 15 }, { reason: '見本', by: 'hanako' }); s.stock.decideCount(c, { by: 'yoshi', role: 'admin', approve: true }); };
  s.press(1);
  s.ask();
  assert.throws(count, /取り消しを待っている箱/);
  s.approve({ approve: false });
  count();
  for (const place of ['handed', 'unknown']) { s.ask({ place }); count(); s.approve({ approve: false }); }
  assert.deepEqual(s.state(), [15, 9, 1]);
});

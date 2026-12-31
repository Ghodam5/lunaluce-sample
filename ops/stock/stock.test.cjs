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

// 架空の管理者 admin が権限を付ける。
const grant = (store, account, permission, action = 'add') => store.changePermission({ by: 'admin', role: 'admin', account, permission, action });

function setup(t, { conf = {}, ledger } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-'));
  const clock = { at: new Date('2026-12-22T09:00:00+09:00') };
  const store = createStock({ file: path.join(dir, 's.db'), config: { ...config, ...conf }, now: () => clock.at, ledger });
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  if (!ledger) {
    for (const m of data.materials) store.saveMaterial({ ...m, stock: m.code === 'SEAL' ? 1000 : m.stock }, { role: 'admin', opening: true });
    for (const p of data.products) store.saveProduct(p);
    for (const c of data.codes) store.mapCode(...c);
  }
  const m = (code) => store.materials().find((x) => x.code === code);
  const sentTo = [];
  const adapters = Object.fromEntries(['shop', 'rakuten', 'yahoo'].map((c) => [c, { setStock: async (sku, qty) => sentTo.push(`${c}/${sku}=${qty}`) }]));
  const imported = () => ['shop', 'rakuten', 'yahoo'].forEach((c) => store.markImported(c));
  const order = (id, sku, quantity, channel = 'rakuten') => store.order({ id, channel, lines: [{ sku, quantity }] });
  return { store, clock, m, sentTo, adapters, imported, order, file: path.join(dir, 's.db') };
}

// 失敗は申請して、別の管理者が承認すると減る。
const approveSpoils = (s) => s.store.spoils().filter((r) => r.status === 'pending').reverse().forEach((r) => s.store.decideSpoil(r.id, { by: 'boss2', role: 'admin', approve: true }));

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

test('制作数を記録した分だけ1回減る。同じ注文を二度入れても増えない', (t) => {
  const s = setup(t);
  s.order('R1', 'r-clock-01', 2);
  s.order('R1', 'r-clock-01', 2);
  assert.equal(s.m('BODY-CLOCK').reserved, 2);
  const made = { run: 'a', lines: [{ code: 'DEMO-CLOCK', quantity: 2 }] };
  assert.equal(s.store.use('R1', made), true);
  assert.equal(s.store.use('R1', made), false);
  assert.deepEqual([s.m('BODY-CLOCK').stock, s.m('BODY-CLOCK').reserved], [10, 0]);
});

test('キャンセル：作る前は戻る。作った後・出荷後は戻さない', (t) => {
  const s = setup(t);
  s.order('A', 'r-clock-01', 2);
  s.order('B', 'r-clock-01', 3);
  s.store.cancel('A');
  s.store.use('B', { run: 'b', lines: [{ code: 'DEMO-CLOCK', quantity: 3 }] });
  s.store.cancel('B');
  assert.deepEqual([s.m('BODY-CLOCK').stock, s.m('BODY-CLOCK').reserved], [9, 0]);
  assert.equal(s.order('A', 'r-clock-01', 2).state, 'cancelled');
});

const held = (s) => ['SWEETS', 'SEAL', 'BOX-S'].map((c) => s.m(c).reserved);

test('食品：仕入れ先へ発注する前は取り消せる。発注済みは取り置きが残る', (t) => {
  const s = setup(t);
  s.order('BEFORE', 'r-gift-01', 10);
  s.store.cancel('BEFORE');
  assert.deepEqual(held(s), [0, 0, 0]);
  s.order('DONE', 'r-gift-01', 10);
  assert.throws(() => s.store.purchase('DONE', 'DEMO-GIFT', 'ordered'), /ボタン/);
  s.store.ordered(s.m('SWEETS').id, 10, 'press-1');
  assert.equal(s.store.foodLines().find((l) => l.id === 'DONE').status, 'ordered');
  s.store.cancel('DONE');
  assert.deepEqual(held(s), [10, 10, 10]);
  assert.match(s.store.problems().join(), /取り消せない明細（仕入れ先へ発注済み）：DONE/);
  assert.throws(() => s.store.purchase('DONE', 'DEMO-GIFT', 'none'), /戻せません/);
  assert.throws(() => s.store.purchase('BEFORE', 'DEMO-GIFT', 'failed'), /取り消した明細/);
});

test('食品：発注中・失敗・分からないは自動で取り消さず、スタッフ確認の後に決まる', (t) => {
  const s = setup(t);
  for (const [id, status] of [['ING', 'ordering'], ['NG', 'failed']]) {
    s.order(id, 'r-gift-01', 10);
    s.store.purchase(id, 'DEMO-GIFT', status);
    s.store.cancel(id);
  }
  assert.deepEqual(held(s), [20, 20, 20]);
  assert.match(s.store.problems().join(), /スタッフ確認：ING .*発注中/);
  assert.match(s.store.problems().join(), /スタッフ確認：NG .*発注失敗/);
  s.store.purchase('ING', 'DEMO-GIFT', 'ordered'); // 通っていた
  s.store.purchase('NG', 'DEMO-GIFT', 'none'); // 通っていなかった
  assert.deepEqual(held(s), [10, 10, 10]);
});

test('発注ボタン：足りない数なら残りはスタッフ確認。押した後の注文は未発注。押し直しは増えない', (t) => {
  const s = setup(t);
  const status = () => Object.fromEntries(s.store.foodLines().map((l) => [l.id, l.status]));
  s.order('OLD', 'r-gift-01', 10);
  s.order('NEW', 'r-gift-01', 10);
  assert.equal(s.store.ordered(s.m('SWEETS').id, 15, 'p1'), true);
  assert.equal(s.store.ordered(s.m('SWEETS').id, 15, 'p1'), false);
  assert.equal(s.m('SWEETS').onOrder, 15);
  assert.deepEqual(status(), { OLD: 'ordered', NEW: 'unknown' });
  s.store.ordered(s.m('SWEETS').id, 5, 'p2'); // 残りを頼み足す
  assert.equal(status().NEW, 'ordered'); // 2回に分けても足りれば発注済み
  s.order('LATE', 'r-gift-01', 3);
  assert.equal(status().LATE, 'none');
  s.store.cancel('LATE');
  assert.equal(s.m('SWEETS').reserved, 20);
  s.store.ordered(s.m('BODY-CLOCK').id, 5, 'p4'); // 食品でない材料は明細に触れない
  assert.deepEqual(status(), { NEW: 'ordered', OLD: 'ordered' });
});

test('混ざった注文：発注済みの食品の明細だけ残る。ほかは取り置きを外し、使った材料と出した分は戻さない', (t) => {
  const s = setup(t);
  s.store.saveMaterial({ code: 'CUP', name: '完成品のカップ', stock: 20, deduct: 'ship' }, { role: 'admin', opening: true });
  s.store.saveProduct({ code: 'DEMO-CUP', name: '完成品のカップ', parts: [{ material: 'CUP', qty: 1 }] });
  s.store.order({ id: 'MIX', channel: 'shop', lines: [{ sku: 'DEMO-GIFT', quantity: 10 }, { sku: 'DEMO-CUP', quantity: 10 }, { sku: 'DEMO-CLOCK', quantity: 2 }, { sku: 'NAZO', quantity: 1 }] });
  s.store.ordered(s.m('SWEETS').id, 10, 'mix');
  s.store.use('MIX', { run: 'm', lines: [{ code: 'DEMO-CLOCK', quantity: 1 }] });
  s.store.shipped('MIX', { run: 'box-1', channel: 'shop', lines: [{ sku: 'DEMO-CUP', quantity: 4 }] });
  s.store.cancel('MIX');
  assert.deepEqual(held(s), [10, 10, 10]);
  assert.deepEqual([s.m('CUP').stock, s.m('CUP').reserved, s.m('BODY-CLOCK').stock, s.m('BODY-CLOCK').reserved], [16, 0, 11, 0]);
  assert.match(s.store.problems().join(), /商品が分からない明細.*NAZO/);
  assert.throws(() => s.store.use('MIX', { run: 'n', lines: [{ code: 'DEMO-CLOCK', quantity: 1 }] }), /キャンセル/);
});

const finished = (s) => {
  s.store.saveMaterial({ code: 'CUP', name: '完成品のカップ', stock: 20, deduct: 'ship' }, { role: 'admin', opening: true });
  s.store.saveProduct({ code: 'DEMO-CUP', name: '完成品のカップ', parts: [{ material: 'CUP', qty: 1 }, { material: 'BOX-L', qty: 1 }] });
  const cup = () => [s.m('CUP').stock, s.m('CUP').reserved, s.m('BOX-L').stock, s.m('BOX-L').reserved];
  const ship = (id, box, quantity) => s.store.shipped(id, { run: 'box-' + box, channel: 'shop', lines: [{ sku: 'DEMO-CUP', quantity }] });
  s.store.order({ id: 'F', channel: 'shop', lines: [{ sku: 'DEMO-CUP', quantity: 10 }] });
  return { cup, ship };
};

test('完成品と梱包箱：受注で取り置き、出荷確定した分だけ減る。やり直しても二重に減らない', (t) => {
  const s = setup(t);
  const { cup, ship } = finished(s);
  assert.deepEqual(cup(), [20, 10, 80, 10]);
  assert.equal(s.store.sellable('DEMO-CUP'), 10); // 取り置きは他の注文に売らない
  assert.equal(ship('F', 1, 4), true);
  assert.equal(ship('F', 1, 4), false);
  assert.deepEqual(cup(), [16, 6, 76, 6]);
  assert.throws(() => ship('F', 2, 7), /多く/);
  s.store.order({ id: 'F', channel: 'shop', lines: [{ sku: 'DEMO-CUP', quantity: 10 }] }); // 取り込み直し
  assert.deepEqual(cup(), [16, 6, 76, 6]);
  assert.equal(s.store.productions().some((o) => o.id === 'F'), false); // 制作の画面には出さない
  ship('F', 2, 6);
  assert.deepEqual(cup(), [10, 0, 70, 0]);
});

test('途中の取り消し：未発送の取り置きだけ外す。出荷した分は戻さない', (t) => {
  const s = setup(t);
  const { cup, ship } = finished(s);
  ship('F', 1, 4);
  s.store.cancel('F');
  s.store.cancel('F');
  assert.deepEqual(cup(), [16, 0, 76, 0]);
  assert.equal(ship('F', 1, 4), false);
  assert.equal(s.store.sellable('DEMO-CUP'), 16);
});

test('工程や出荷の印では減らさない。押されたのに数がなければ「制作数が未記録です」', (t) => {
  const s = setup(t);
  s.order('A', 'r-clock-01', 1);
  s.store.applyWorkState({ A: { steps: { pick: {}, check: {}, pack: {} } } });
  assert.doesNotMatch(s.store.problems().join(), /未記録/);
  s.store.applyWorkState({ A: { steps: { print: {}, laser: {}, make: {}, ship: {} } } });
  assert.deepEqual([s.m('BODY-CLOCK').stock, s.m('BODY-CLOCK').reserved], [12, 1]);
  assert.match(s.store.problems().join(), /制作数が未記録です：A/);
  s.store.use('A', { run: 'a', lines: [{ code: 'DEMO-CLOCK', quantity: 1 }] });
  assert.doesNotMatch(s.store.problems().join(), /未記録/);
});

test('30個のうち10個、後で20個。保存し直しは二重にならない', (t) => {
  const s = setup(t);
  s.order('P', 'r-gift-01', 30);
  const seal = () => [s.m('SEAL').stock, s.m('SEAL').reserved];
  const first = { run: 'r1', lines: [{ code: 'DEMO-GIFT', quantity: 10 }] };
  assert.equal(s.store.use('P', first), true);
  assert.equal(s.store.use('P', first), false);
  assert.deepEqual(seal(), [990, 20]);
  assert.throws(() => s.store.use('P', { run: 'r1', lines: [{ code: 'DEMO-GIFT', quantity: 12 }] }), /違う内容/);
  assert.throws(() => s.store.use('P', { run: 'r2', lines: [{ code: 'DEMO-GIFT', quantity: 21 }] }), /多く/);
  s.order('P', 'r-gift-01', 30); // 取り込み直し
  assert.deepEqual(seal(), [990, 20]);
  s.store.use('P', { run: 'r2', lines: [{ code: 'DEMO-GIFT', quantity: 20 }] });
  assert.deepEqual(seal(), [970, 0]);
  // 菓子と箱は出荷するまで取り置き
  assert.equal(s.order('P', 'r-gift-01', 30).state, 'reserved');
  assert.deepEqual([s.m('SWEETS').reserved, s.m('BOX-S').reserved], [30, 30]);
  s.store.shipped('P', { run: 'box-1', channel: 'rakuten', lines: [{ sku: 'r-gift-01', quantity: 30 }] });
  assert.equal(s.order('P', 'r-gift-01', 30).state, 'used');
  assert.deepEqual(seal(), [970, 0]); // 名入れ材料は出荷では減らない
});

test('失敗は、その材料だけ数の分減って理由が残る。保存し直しで二重にならない', (t) => {
  const s = setup(t);
  s.order('A', 'r-clock-01', 2);
  const broken = { run: 'f1', material: 'BODY-CLOCK', quantity: 1, reason: '彫刻でガラスが割れた', by: '見本' };
  assert.equal(s.store.spoil('A', broken), true);
  assert.equal(s.store.spoil('A', broken), false);
  assert.equal(s.m('BODY-CLOCK').stock, 12); // 承認するまで減らない
  approveSpoils(s);
  assert.equal(s.store.spoil('A', broken), false);
  assert.deepEqual([s.m('BODY-CLOCK').stock, s.m('BODY-CLOCK').reserved, s.m('BOX-L').stock], [11, 2, 80]);
  assert.throws(() => s.store.spoil('A', { ...broken, run: 'f2', reason: ' ' }), /理由/);
  assert.throws(() => s.store.spoil('A', { ...broken, quantity: 2 }), /違う内容/);
  const [order] = s.store.productions();
  assert.deepEqual(order.records.map((r) => [r.kind, r.material, r.quantity, r.reason]), [['fail', 'BODY-CLOCK', 1, '彫刻でガラスが割れた']]);
  assert.equal(order.lines[0].made, 0); // 失敗は作った数に入れない
  s.store.use('A', { run: 'm1', lines: [{ code: 'DEMO-CLOCK', quantity: 2 }] });
  s.store.spoil('A', { ...broken, run: 'f3' }); // 全部作った後の失敗も記録できる
  approveSpoils(s);
  assert.equal(s.m('BODY-CLOCK').stock, 8);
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
  s.store.receive(s.m('SWEETS').id, 40, { by: 'hanako' });
  assert.deepEqual([s.m('SWEETS').stock, s.m('SWEETS').onOrder], [40, 0]);
});

test('棚卸し：出しただけでは変わらず承認待ち。承認で差の分だけ変わる', (t) => {
  const s = setup(t);
  const id = s.m('SEAL').id;
  assert.throws(() => s.store.submitCount({ [id]: 970 }, { reason: '', by: 'hanako' }), /理由/);
  const c = s.store.submitCount({ [id]: 970, [s.m('BOX-S').id]: '' }, { reason: '数え直し', by: 'hanako' });
  assert.equal(s.m('SEAL').stock, 1000);
  assert.match(s.store.problems().join(), /棚卸しが1件、承認待ち/);
  assert.throws(() => s.store.submitCount({ [id]: 960 }, { reason: 'x', by: 'taro' }), /承認待ちの棚卸し/);
  for (const [by, role] of [['hanako', 'staff'], ['super1', 'staff'], ['sagyo', 'worker'], ['', 'admin']]) assert.throws(() => s.store.decideCount(c, { by, role, approve: true }), /スーパーユーザー/);
  s.store.ordered(id, 50);
  s.store.receive(id, 50, { by: 'taro' }); // 数えた後の入荷は残る
  assert.equal(s.store.decideCount(c, { by: 'super1', role: 'admin', approve: true }), true);
  assert.equal(s.store.decideCount(c, { by: 'super2', role: 'admin', approve: true }), false);
  assert.equal(s.m('SEAL').stock, 1020);
  const [log] = s.store.countRequests();
  assert.deepEqual([log.by, log.decidedBy, log.status, log.lines.length], ['hanako', 'super1', 'approved', 1]);
});

test('棚卸し：数えた本人は承認できない。却下は何も変えない', (t) => {
  const s = setup(t);
  const id = s.m('SEAL').id;
  const c = s.store.submitCount({ [id]: 900 }, { reason: '数え直し', by: 'super1' });
  assert.throws(() => s.store.decideCount(c, { by: 'super1', role: 'admin', approve: true }), /自分が数えた/);
  assert.equal(s.store.decideCount(c, { by: 'super2', role: 'admin', approve: false }), true);
  assert.equal(s.m('SEAL').stock, 1000);
  s.store.decideCount(s.store.submitCount({ [id]: 900 }, { reason: '再', by: 'super1' }), { by: 'super2', role: 'admin', approve: true });
  assert.equal(s.m('SEAL').stock, 900);
});

test('権限の付け外しは管理者だけ。誰が誰に何をしたかが残り、すぐ反映される', (t) => {
  const s = setup(t);
  const change = (by, role, action = 'remove') => s.store.changePermission({ by, role, account: 'super1', permission: 'stock.count', action });
  for (const [by, role] of [['hanako', 'staff'], ['super1', 'staff'], ['sagyo', 'worker'], ['', 'admin']]) assert.throws(() => change(by, role), /管理者/);
  assert.deepEqual([s.store.can('super1', 'stock.count'), s.store.permissionHistory().length], [true, 0]);
  assert.equal(change('senmu', 'admin'), true);
  assert.equal(change('senmu', 'admin'), false); // 変わらない操作は残さない
  assert.equal(s.store.can('super1', 'stock.count'), false);
  assert.equal(change('yoshi', 'admin', 'add'), true);
  assert.equal(s.store.can('super1', 'stock.count'), true);
  assert.deepEqual(s.store.permissionHistory().map((h) => [h.by, h.account, h.permission, h.action]), [['yoshi', 'super1', 'stock.count', 'add'], ['senmu', 'super1', 'stock.count', 'remove']]);
  // 承認と確定は、付け外しの対象ではない。
  for (const p of ['stock.count.approve', 'correction.approve.stock', 'correction.approve.order']) assert.throws(() => grant(s.store, 'super1', p), /知らない権限/);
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

test('画面と入口：OMSのログインと合言葉が要る。よそのページからは送れない', async (t) => {
  const s = setup(t);
  const tokens = { apiToken: 'p'.repeat(32) };
  const server = makeServer({ store: s.store, adapters: s.adapters, ...tokens });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const basic = { 'x-oms-user': 'hanako', 'x-oms-role': 'staff' };
  const post = (p, body) => fetch(base + p, { method: 'POST', headers: { authorization: `Bearer ${tokens.apiToken}` }, body: JSON.stringify(body) });
  assert.equal((await fetch(base)).status, 401);
  for (const p of ['/', '/count', '/products']) assert.equal((await fetch(base + p, { headers: basic })).status, 200);
  assert.equal((await post('/api/orders', { id: 'A', channel: 'rakuten', lines: [{ sku: 'r-clock-01', quantity: 1 }] })).status, 200);
  assert.deepEqual(await (await post('/api/use', { id: 'A', run: 'a', lines: [{ code: 'DEMO-CLOCK', quantity: 1 }] })).json(), { changed: true });
  const send = (origin) => fetch(`${base}/material`, { method: 'POST', redirect: 'manual', headers: { ...basic, origin }, body: new URLSearchParams({ code: 'NEW', name: '新しい材料', stock: '5' }) });
  assert.equal((await send('http://example.invalid')).status, 403);
  assert.equal((await send(base)).status, 303);
  assert.deepEqual([s.m('NEW').stock, s.store.countRequests()[0].lines[0].counted], [0, 5]); // 最初の数は承認待ち
});

test('作った数を記録しないまま出荷したら知らせる。記録すると消える', (t) => {
  const s = setup(t);
  const lines = [{ sku: 'r-clock-01', quantity: 2 }];
  const box = (id) => s.store.shipped(id, { run: 'box-1', channel: 'rakuten', lines });
  s.order('A', 'r-clock-01', 2);
  assert.doesNotMatch(s.store.problems().join(), /未記録/); // 出荷の前は知らせない
  box('A');
  assert.equal(s.m('BODY-CLOCK').stock, 12); // 出荷は止めない。棚は実際より2個多いまま
  assert.match(s.store.problems().join(), /未記録のまま出荷しています：A（2個）/);
  s.store.use('A', { run: 'later', lines: [{ code: 'DEMO-CLOCK', quantity: 2 }], by: 'hanako' });
  assert.equal(s.m('BODY-CLOCK').stock, 10);
  assert.doesNotMatch(s.store.problems().join(), /未記録/);
  s.order('B', 'r-clock-01', 1);
  s.store.use('B', { run: 'm', lines: [{ code: 'DEMO-CLOCK', quantity: 1 }], by: 'hanako' });
  s.store.shipped('B', { run: 'box-1', channel: 'rakuten', lines: [{ sku: 'r-clock-01', quantity: 1 }] });
  assert.doesNotMatch(s.store.problems().join(), /未記録/);
});

test('作った後で名入れの文字が変わった時：前の記録を0に訂正してから、作り直しを記録できる', (t) => {
  const s = setup(t);
  s.order('A', 'r-clock-01', 2);
  s.store.use('A', { run: 'first', lines: [{ code: 'DEMO-CLOCK', quantity: 2 }], by: 'hanako' });
  const again = (run) => s.store.use('A', { run, lines: [{ code: 'DEMO-CLOCK', quantity: 2 }], by: 'hanako' });
  assert.throws(() => again('again'), /注文の数より多く/);
  s.store.spoil('A', { run: 'f', material: 'BODY-CLOCK', quantity: 2, reason: '文字の変更', by: 'hanako' });
  approveSpoils(s);
  assert.throws(() => again('again'), /注文の数より多く/); // 失敗の記録だけでは足りない
  const made = s.store.correctable().find((r) => r.kind === 'made');
  const id = s.store.requestCorrection({ owner: made.owner, run: made.run, value: { 'DEMO-CLOCK': 0 }, reason: '文字の変更で作り直し', by: 'hanako' });
  s.store.decideCorrection(id, { by: 'super1', role: 'admin', approve: true });
  assert.equal(again('again'), true);
  assert.equal(s.m('BODY-CLOCK').stock, 8); // 12 から、壊した2と作り直した2
});

const boss = { by: 'super1', role: 'admin', approve: true };
const record = (s, kind) => s.store.correctable().find((r) => r.kind === kind);

test('訂正：申請→確定。元の記録は残り、直した数で材料と取り置きが合う', (t) => {
  const s = setup(t);
  s.order('A', 'r-clock-01', 5);
  s.store.use('A', { run: 'm', lines: [{ code: 'DEMO-CLOCK', quantity: 5 }], by: 'hanako' });
  const made = record(s, 'made');
  const id = s.store.requestCorrection({ owner: made.owner, run: made.run, value: { 'DEMO-CLOCK': 2 }, reason: '5と2の打ち間違い', by: 'hanako' });
  assert.equal(s.m('BODY-CLOCK').stock, 7); // 申請だけでは変わらない
  assert.match(s.store.problems().join(), /確定待ち/);
  assert.throws(() => s.store.requestCorrection({ owner: made.owner, run: made.run, value: { 'DEMO-CLOCK': 1 }, reason: 'x', by: 'taro' }), /確定待ち/);
  assert.equal(s.store.decideCorrection(id, boss), true);
  assert.equal(s.store.decideCorrection(id, boss), false);
  assert.deepEqual([s.m('BODY-CLOCK').stock, s.m('BODY-CLOCK').reserved], [10, 3]);
  const after = record(s, 'made');
  assert.deepEqual([after.original.products['DEMO-CLOCK'], after.current.products['DEMO-CLOCK']], [5, 2]);
  const [log] = s.store.corrections();
  assert.deepEqual([log.before.products['DEMO-CLOCK'], log.after.products['DEMO-CLOCK'], log.reason, log.requestedBy, log.decidedBy, log.status], [5, 2, '5と2の打ち間違い', 'hanako', 'super1', 'approved']);
});

const failRecord = (s) => {
  s.order('A', 'r-clock-01', 2);
  s.store.spoil('A', { run: 'f', material: 'SEAL', quantity: 9, reason: '印刷ずれ', by: 'hanako' });
  approveSpoils(s);
  const fl = record(s, 'fail');
  return s.store.requestCorrection({ owner: fl.owner, run: fl.run, value: 1, reason: '打ち間違い', by: 'hanako' });
};
const orderFix = (s, by, value = 0) => {
  const press = record(s, 'order');
  return s.store.requestCorrection({ owner: press.owner, run: press.run, value, reason: '押し間違い', by });
};
const pressed = (s) => { s.order('G', 'r-gift-01', 10); s.store.ordered(s.m('SWEETS').id, 10, 'p', 'hanako'); };

test('訂正：確定と却下は管理者ログインだけ。一般ユーザーと作業員はできない', (t) => {
  const s = setup(t);
  const id = failRecord(s);
  for (const [by, role] of [['hanako', 'staff'], ['super1', 'staff'], ['sagyo', 'worker'], ['', 'admin'], ['senmu', undefined]]) {
    for (const approve of [true, false]) assert.throws(() => s.store.decideCorrection(id, { by, role, approve }), /スーパーユーザー/);
  }
  assert.deepEqual([s.store.corrections()[0].status, s.m('SEAL').stock], ['pending', 991]);
  assert.equal(s.store.decideCorrection(id, { by: 'senmu', role: 'admin', approve: true }), true);
  const [log] = s.store.corrections();
  assert.deepEqual([log.requestedBy, log.decidedBy, record(s, 'fail').original.quantity, record(s, 'fail').current.quantity], ['hanako', 'senmu', 9, 1]);
});

test('発注済みを取り消す訂正は本人では確定できない。別の管理者がするまで保留', (t) => {
  const s = setup(t);
  pressed(s);
  const id = orderFix(s, 'super1');
  assert.throws(() => s.store.decideCorrection(id, boss), /自分が申請した/);
  assert.throws(() => s.store.decideCorrection(id, { by: 'super2', role: 'staff', approve: true }), /スーパーユーザー/);
  assert.deepEqual([s.store.corrections()[0].status, s.m('SWEETS').onOrder, s.store.foodLines()[0].status], ['pending', 10, 'ordered']);
  assert.equal(s.store.decideCorrection(id, { by: 'super2', role: 'admin', approve: true }), true);
  assert.deepEqual([s.m('SWEETS').onOrder, s.store.foodLines()[0].status], [0, 'none']);
  assert.equal(record(s, 'order').original.quantity, 10);
});

test('基本の作業はアカウントごとに外せる', (t) => {
  const s = setup(t);
  grant(s.store, 'hanako', 'stock.count', 'remove');
  assert.deepEqual([s.store.can('hanako', 'stock.count'), s.store.can('hanako', 'correction.request'), s.store.can('taro', 'stock.count')], [false, true, true]);
  assert.throws(() => s.store.submitCount({ [s.m('SEAL').id]: 1 }, { reason: 'x', by: 'hanako' }), /権限/);
});

test('発注の数を増やす訂正も本人では確定できない', (t) => {
  const s = setup(t);
  pressed(s);
  const id = orderFix(s, 'super1', 900);
  assert.throws(() => s.store.decideCorrection(id, boss), /自分が申請した/);
  assert.equal(s.m('SWEETS').onOrder, 10);
  assert.equal(s.store.decideCorrection(id, { by: 'super2', role: 'admin', approve: true }), true);
  assert.equal(s.m('SWEETS').onOrder, 900);
});

test('制作数と失敗の数の訂正も、本人では確定できない。取り下げはできる', (t) => {
  const s = setup(t);
  const id = failRecord(s); // 申請は hanako
  assert.throws(() => s.store.decideCorrection(id, { by: 'hanako', role: 'admin', approve: true }), /自分が申請した/);
  assert.equal(s.m('SEAL').stock, 991);
  assert.equal(s.store.decideCorrection(id, { by: 'hanako', role: 'admin', approve: false }), true);
  s.store.use('A', { run: 'm', lines: [{ code: 'DEMO-CLOCK', quantity: 2 }], by: 'super1' });
  const made = record(s, 'made');
  const mine = s.store.requestCorrection({ owner: made.owner, run: made.run, value: { 'DEMO-CLOCK': 1 }, reason: 'x', by: 'super1' });
  assert.throws(() => s.store.decideCorrection(mine, boss), /自分が申請した/);
  assert.equal(s.store.decideCorrection(mine, { ...boss, by: 'super2' }), true);
});

test('いつもの発注量を増やせるのは管理者だけ', async (t) => {
  const s = setup(t);
  const seal = data.materials.find((m) => m.code === 'SEAL');
  const save = (reorderQty, role, code = 'SEAL') => s.store.saveMaterial({ ...seal, code, reorderQty }, { role });
  for (const role of ['staff', 'worker', undefined]) assert.throws(() => save(501, role), /管理者/);
  assert.throws(() => save(1, 'staff', 'NEW'), /管理者/);
  save(0, 'staff', 'NEW');
  save(500, 'staff'); // そのまま
  save(100, 'staff'); // 減らす
  assert.throws(() => save(500, 'staff'), /管理者/); // 戻すのも引き上げ
  save(800, 'admin');
  assert.equal(s.m('SEAL').reorderQty, 800);
  const server = makeServer({ store: s.store, apiToken: 'p'.repeat(32) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (role) => (await fetch(base + '/material', { method: 'POST', redirect: 'manual', headers: { 'x-oms-user': 'taro', 'x-oms-role': role, origin: base }, body: new URLSearchParams({ ...seal, reorderQty: '900' }) })).status;
  assert.equal(await post('staff'), 400);
  assert.equal(s.m('SEAL').reorderQty, 800);
  assert.equal(await post('admin'), 303);
  assert.equal(s.m('SEAL').reorderQty, 900);
});

test('訂正：棚卸しで数えた後は棚を動かさない。却下は何も変えない', (t) => {
  const s = setup(t);
  s.order('A', 'r-clock-01', 2);
  s.store.spoil('A', { run: 'f', material: 'SEAL', quantity: 9, reason: '印刷ずれ', by: 'hanako' });
  approveSpoils(s);
  s.clock.at = new Date('2026-12-22T10:00:00+09:00');
  const counted = s.store.submitCount({ [s.m('SEAL').id]: 999 }, { reason: '数え直し', by: 'hanako' });
  s.store.decideCount(counted, { by: 'super1', role: 'admin', approve: true });
  const fl = record(s, 'fail');
  const ask = () => s.store.requestCorrection({ owner: fl.owner, run: fl.run, value: 1, reason: '打ち間違い', by: 'hanako' });
  s.store.decideCorrection(ask(), { ...boss, approve: false });
  assert.equal(record(s, 'fail').current.quantity, 9);
  s.store.decideCorrection(ask(), boss);
  assert.deepEqual([record(s, 'fail').current.quantity, s.m('SEAL').stock], [1, 999]);
  assert.match(s.store.corrections()[0].note, /棚卸し済み/);
});

test('訂正：発注ボタンの押し間違い。画面の記録と明細だけが直る', (t) => {
  const s = setup(t);
  s.order('A', 'r-gift-01', 10);
  s.order('B', 'r-gift-01', 10);
  s.store.ordered(s.m('SWEETS').id, 20, 'p', 'hanako');
  s.store.cancel('B');
  const status = () => Object.fromEntries(s.store.foodLines().map((l) => [l.id, l.status]));
  const press = record(s, 'order');
  assert.equal(press.by, 'hanako');
  const fix = (value) => s.store.decideCorrection(s.store.requestCorrection({ owner: press.owner, run: press.run, value, reason: '打ち間違い', by: 'hanako' }), boss);
  fix(10);
  assert.deepEqual([s.m('SWEETS').onOrder, status()], [10, { A: 'ordered', B: 'unknown' }]); // 取り消し済みは人が確かめる
  fix(0);
  assert.deepEqual([s.m('SWEETS').onOrder, status().A], [0, 'none']); // 取り消せる状態に戻る
  assert.equal(s.m('SWEETS').reserved, 20);
  fix(10);
  assert.equal(status().A, 'ordered');
});

test('訂正の画面：担当はログイン名。確定の欄は管理者だけ。注意書きが出る', async (t) => {
  const s = setup(t);
  const server = makeServer({ store: s.store, adapters: s.adapters, apiToken: 'p'.repeat(32) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const staff = { 'x-oms-user': 'hanako', 'x-oms-role': 'staff' };
  const admin = { 'x-oms-user': 'super1', 'x-oms-role': 'admin' };
  s.order('A', 'r-gift-01', 10);
  const post = (p, who, body) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { ...who, origin: base }, body: new URLSearchParams(body) });
  await post('/ordered', staff, { id: s.m('SWEETS').id, qty: '10', run: 'p' });
  const press = record(s, 'order');
  await post('/corrections/request', staff, { owner: press.owner, run: press.run, value: '0', reason: '押し間違い', by: 'lunaluce' });
  const [c] = s.store.corrections();
  assert.equal(c.requestedBy, 'hanako'); // 入力の名前は使わない
  const view = async (who) => (await fetch(base + '/corrections', { headers: who })).text();
  assert.match(await view(staff), /発注は取り消されません/);
  assert.match(await view(staff), /ログイン中：hanako/);
  assert.match(await view(admin), /確定できるのはスーパーユーザー/);
  for (const p of ['/', '/production', '/count', '/products', '/corrections', '/permissions']) assert.doesNotMatch(await (await fetch(base + p, { headers: admin })).text(), /\$\{/);
  assert.doesNotMatch(await view(staff), /corrections\/decide/);
  assert.match(await view(admin), /corrections\/decide/);
  assert.equal((await post('/corrections/decide', staff, { id: c.id, decision: 'approve' })).status, 400);
  assert.equal(s.store.corrections()[0].status, 'pending');
  assert.equal((await post('/corrections/decide', admin, { id: c.id, decision: 'approve' })).status, 303);
  assert.equal(s.store.corrections()[0].decidedBy, 'super1');
});

test('画面：権限を外したアカウントは、その作業を送れない', async (t) => {
  const s = setup(t);
  for (const p of ['stock.count', 'correction.request']) grant(s.store, 'hanako', p, 'remove');
  const server = makeServer({ store: s.store, adapters: s.adapters, apiToken: 'p'.repeat(32) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const count = (user) => fetch(base + '/count', { method: 'POST', redirect: 'manual', headers: { 'x-oms-user': user, 'x-oms-role': 'staff', origin: base }, body: new URLSearchParams({ [`m${s.m('SEAL').id}`]: '5', reason: '数え直し' }) });
  assert.equal((await count('hanako')).status, 403);
  assert.equal(s.m('SEAL').stock, 1000);
  assert.equal((await count('taro')).status, 303);
  assert.equal(s.m('SEAL').stock, 1000); // 出しただけでは変わらない
  const post = (p, user, role, body) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { 'x-oms-user': user, 'x-oms-role': role, origin: base }, body: new URLSearchParams(body) });
  const view = async (p, user, role) => (await fetch(base + p, { headers: { 'x-oms-user': user, 'x-oms-role': role } })).text();
  const id = s.store.countRequests()[0].id;
  assert.match(await view('/count', 'yoshi', 'admin'), /count\/decide/);
  assert.doesNotMatch(await view('/count', 'super1', 'staff'), /count\/decide/);
  assert.doesNotMatch(await view('/count', 'taro', 'staff'), /count\/decide/);
  assert.equal((await post('/count/decide', 'taro', 'staff', { id, decision: 'approve' })).status, 400);
  assert.equal((await post('/count/decide', 'super1', 'staff', { id, decision: 'approve' })).status, 400);
  assert.equal((await post('/count/decide', 'yoshi', 'admin', { id, decision: 'approve' })).status, 303);
  assert.equal(s.m('SEAL').stock, 5);
  const remove = { account: 'taro', permission: 'stock.count', permissionAction: 'remove' };
  assert.equal((await post('/permissions', 'super1', 'staff', remove)).status, 400);
  assert.equal(s.store.can('taro', 'stock.count'), true);
  assert.doesNotMatch(await view('/permissions', 'super1', 'staff'), /name="account"/);
  assert.equal((await post('/permissions', 'senmu', 'admin', remove)).status, 303);
  assert.equal(s.store.can('taro', 'stock.count'), false);
  const page = await view('/permissions', 'senmu', 'admin');
  assert.match(page, /senmu<\/td><td>taro<\/td><td>棚卸し（数えた結果を出す）<\/td><td>外した/);
  assert.doesNotMatch(page, /\$\{/);
});

const arrive = (s, qty, extra = {}) => s.store.receive(s.m('SEAL').id, qty, { by: 'hanako', ...extra });
const seal = (s) => [s.m('SEAL').stock, s.m('SEAL').onOrder];
// スーパーユーザー＝OMSに「管理者」でログインした人（権限の付け外しは要らない）。
const sup = (by, approve = true) => ({ by, role: 'admin', approve });
const staff = (by, approve = true) => ({ by, role: 'staff', approve });

test('入荷：発注した数まではそのまま足し、超える分は承認されるまで足さない', (t) => {
  const s = setup(t);
  s.store.ordered(s.m('SEAL').id, 100);
  assert.deepEqual(arrive(s, 60), { added: 60, waiting: 0 });
  assert.deepEqual(seal(s), [1060, 40]);
  assert.deepEqual(arrive(s, 70, { run: 'r', reason: 'おまけ' }), { added: 40, waiting: 30 });
  assert.deepEqual(arrive(s, 70, { run: 'r' }), { added: 0, waiting: 0 }); // 押し直し
  assert.throws(() => arrive(s, 80, { run: 'r' }), /違う内容/);
  assert.deepEqual(seal(s), [1100, 0]);
  assert.match(s.store.digestLines().join(), /発注外の入荷が1件/);
  const id = s.store.receipts()[0].id;
  // 管理者でなければ承認できない。
  for (const who of [staff('super1'), staff('taro'), { by: 'sagyo', role: 'worker', approve: true }]) assert.throws(() => s.store.decideReceipt(id, who), /スーパーユーザー/);
  assert.equal(s.store.decideReceipt(id, sup('yoshi')), true);
  assert.equal(s.store.decideReceipt(id, sup('senmu')), false);
  assert.deepEqual(seal(s), [1130, 0]);
  const [r] = s.store.receipts();
  assert.deepEqual([r.ordered, r.extra, r.reason, r.by, r.decidedBy, r.status], [40, 30, 'おまけ', 'hanako', 'yoshi', 'approved']);
});

test('入荷：発注なしは全部承認待ち。本人は承認できず、却下と取り下げでは変わらない', (t) => {
  const s = setup(t);
  assert.deepEqual(arrive(s, 20), { added: 0, waiting: 20 });
  arrive(s, 5, { by: 'yoshi' });
  const [mine, other] = s.store.receipts();
  assert.throws(() => s.store.decideReceipt(mine.id, sup('yoshi')), /自分が入れた/);
  assert.throws(() => s.store.decideReceipt(other.id, staff('taro', false)), /スーパーユーザー/);
  assert.equal(s.store.decideReceipt(other.id, staff('hanako', false)), true); // 取り下げ
  assert.equal(s.store.decideReceipt(mine.id, sup('senmu', false)), true);
  assert.deepEqual(seal(s), [1000, 0]);
  assert.throws(() => arrive(s, 1, { by: '' }), /担当者/);
  grant(s.store, 'hanako', 'stock.receive', 'remove');
  assert.throws(() => arrive(s, 1), /入荷の権限/);
});

test('入荷：承認待ちの品を棚卸しで数えても、二重に足さない', (t) => {
  const s = setup(t);
  const id = s.m('SEAL').id;
  arrive(s, 30); // 棚には置いてあるが、記録は 1000 のまま
  const receipt = s.store.receipts()[0].id;
  s.clock.at = new Date('2026-12-22T10:00:00+09:00');
  const count = s.store.submitCount({ [id]: 1030 }, { reason: '月末', by: 'taro' });
  assert.throws(() => s.store.decideReceipt(receipt, sup('yoshi')), /先に棚卸し/);
  s.store.decideCount(count, { by: 'super2', role: 'admin', approve: true });
  s.store.decideReceipt(receipt, sup('yoshi'));
  assert.equal(s.m('SEAL').stock, 1030);
  assert.match(s.store.receipts()[0].note, /棚卸し済み/);
});

test('発注：いつもの発注量までは記録し、超える分はスーパーユーザーが承認するまで数えない', (t) => {
  const s = setup(t);
  const id = s.m('SEAL').id; // いつもの発注量 500
  assert.equal(s.store.ordered(id, 700, 'a', 'hanako'), true);
  assert.equal(s.store.ordered(id, 700, 'a', 'hanako'), false); // 押し直し
  assert.equal(s.m('SEAL').onOrder, 500);
  // 多めに押してから入荷しても、超える分は足せない。
  assert.deepEqual(arrive(s, 700), { added: 500, waiting: 200 });
  const extra = s.store.orderExtras()[0].id;
  assert.match(s.store.digestLines().join(), /いつもより多い発注が1件/);
  assert.throws(() => s.store.decideOrder(extra, staff('super1')), /スーパーユーザー/);
  assert.throws(() => s.store.decideReceipt(s.store.receipts()[0].id, sup('yoshi')), /先に発注/);
  assert.equal(s.store.decideOrder(extra, sup('yoshi')), true);
  assert.equal(s.m('SEAL').onOrder, 200);
  s.store.decideReceipt(s.store.receipts()[0].id, sup('yoshi'));
  assert.deepEqual(seal(s), [1700, 0]); // 届いた分が発注中に残らない
});

test('発注：分けて押しても超える分は承認待ち。本人は承認できず、却下では数えない', (t) => {
  const s = setup(t);
  const id = s.m('SEAL').id;
  s.store.ordered(id, 400, 'a', 'hanako');
  s.store.ordered(id, 400, 'b', 'yoshi');
  assert.equal(s.m('SEAL').onOrder, 500);
  const [r] = s.store.orderExtras();
  assert.deepEqual([r.within, r.extra], [100, 300]);
  assert.throws(() => s.store.decideOrder(r.id, sup('yoshi')), /自分が入れた/);
  assert.equal(s.store.decideOrder(r.id, sup('senmu', false)), true);
  assert.equal(s.m('SEAL').onOrder, 500);
});

test('入荷と発注の画面：承認の欄は管理者ログインの別の人にだけ出る。理由の文字は差し込めない', async (t) => {
  const s = setup(t);
  const server = makeServer({ store: s.store, apiToken: 'p'.repeat(32) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const as = (user, role = 'staff') => ({ 'x-oms-user': user, 'x-oms-role': role });
  const post = (p, user, body, role) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { ...as(user, role), origin: base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  const page = async (user, role) => (await fetch(base, { headers: as(user, role) })).text();
  assert.equal((await post('/receive', 'hanako', { id: s.m('SEAL').id, qty: '7', run: 'w', reason: '<b>x</b>' })).status, 303);
  assert.equal((await post('/ordered', 'hanako', { id: s.m('SEAL').id, qty: '900', run: 'o' })).status, 303);
  assert.ok(!(await page('super1')).includes('承認して'));
  const view = await page('yoshi', 'admin');
  assert.ok(view.includes('承認して棚の数に足す') && view.includes('承認して発注中にする') && !view.includes('<b>x'));
  const order = s.store.orderExtras()[0].id;
  const receipt = s.store.receipts()[0].id;
  assert.equal((await post('/ordered/decide', 'taro', { id: order, decision: 'approve' })).status, 400);
  assert.equal((await post('/receive/decide', 'super1', { id: receipt, decision: 'approve' })).status, 400);
  assert.deepEqual(seal(s), [1000, 500]);
  assert.equal((await post('/ordered/decide', 'yoshi', { id: order, decision: 'approve' }, 'admin')).status, 303);
  assert.equal((await post('/receive/decide', 'yoshi', { id: receipt, decision: 'approve' }, 'admin')).status, 303);
  assert.equal(s.m('SEAL').stock, 1007);
});

test('失敗の記録：本人は承認できず、却下では減らない。申請の後に数えた分は二重に引かない', (t) => {
  const s = setup(t);
  s.order('A', 'r-clock-01', 2);
  const id = s.m('SEAL').id;
  const fail = (run, by = 'hanako') => s.store.spoil('A', { run, material: 'SEAL', quantity: 9, reason: 'ずれ', by });
  assert.throws(() => fail('x', ''), /担当者/);
  fail('a', 'yoshi');
  const [mine] = s.store.spoils();
  assert.match(s.store.digestLines().join(), /失敗の記録が1件/);
  assert.throws(() => s.store.decideSpoil(mine.id, { by: 'taro', role: 'staff', approve: true }), /スーパーユーザー/);
  assert.throws(() => s.store.decideSpoil(mine.id, { by: 'yoshi', role: 'admin', approve: true }), /自分が入れた/);
  s.store.decideSpoil(mine.id, { by: 'yoshi', role: 'admin', approve: false });
  assert.equal(s.m('SEAL').stock, 1000);
  fail('b');
  s.clock.at = new Date('2026-12-22T10:00:00+09:00');
  const count = s.store.submitCount({ [id]: 991 }, { reason: '月末', by: 'taro' });
  assert.throws(() => approveSpoils(s), /先に棚卸し/);
  s.store.decideCount(count, boss);
  approveSpoils(s);
  assert.equal(s.m('SEAL').stock, 991);
  assert.match(s.store.spoils()[0].note, /棚卸し済み/);
});

test('新しい材料の最初の数は、別の管理者が承認するまで0', async (t) => {
  const s = setup(t);
  const server = makeServer({ store: s.store, apiToken: 'p'.repeat(32) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(base + '/material', { method: 'POST', redirect: 'manual', headers: { 'x-oms-user': 'yoshi', 'x-oms-role': 'admin', origin: base }, body: new URLSearchParams({ code: 'NEW', name: '新しい材料', stock: '50', reorderPoint: '0', reorderQty: '0', leadDays: '0' }) });
  assert.equal(res.status, 303);
  assert.equal(s.m('NEW').stock, 0);
  const [c] = s.store.countRequests();
  assert.deepEqual([c.by, c.reason, c.lines[0].counted], ['yoshi', '新しい材料の最初の数', 50]);
  assert.throws(() => s.store.decideCount(c.id, { by: 'yoshi', role: 'admin', approve: true }), /自分が数えた/);
  assert.throws(() => s.store.saveMaterial({ code: 'N2', name: 'x', stock: 5 }, { role: 'admin' }), /担当者/);
  assert.equal(s.m('N2'), undefined);
  s.store.decideCount(c.id, boss);
  assert.equal(s.m('NEW').stock, 50);
});

test('お店のコードは、別の商品へ黙って付け替えられない。変更は別の管理者の承認で', (t) => {
  const s = setup(t);
  const now = () => s.store.codes().find((c) => c.channel === 'rakuten' && c.sku === 'r-clock-01').product;
  s.store.mapCode('rakuten', 'r-clock-01', 'DEMO-CLOCK'); // 同じつなぎ先の保存し直しはそのまま
  assert.throws(() => s.store.mapCode('rakuten', 'r-clock-01', 'DEMO-SET'), /もう商品 DEMO-CLOCK につながっています/);
  assert.equal(now(), 'DEMO-CLOCK');
  const change = (extra = {}) => s.store.requestCodeChange({ channel: 'rakuten', sku: 'r-clock-01', product: 'DEMO-SET', reason: 'つなぎ間違い', by: 'hanako', ...extra });
  assert.throws(() => change({ reason: '' }), /理由/);
  assert.throws(() => change({ product: 'DEMO-CLOCK' }), /もうその商品/);
  assert.throws(() => change({ sku: 'nai' }), /つながっていない/);
  s.order('R1', 'r-clock-01', 2);
  s.order('R2', 'r-set-01', 1);
  const id = change();
  assert.throws(() => change(), /承認待ち/);
  assert.throws(() => s.store.decideCodeChange(id, { by: 'taro', role: 'staff', approve: true }), /スーパーユーザー/);
  assert.throws(() => s.store.decideCodeChange(id, { by: 'hanako', role: 'admin', approve: true }), /自分が申請/);
  assert.equal(now(), 'DEMO-CLOCK');
  assert.equal(s.store.decideCodeChange(id, { by: 'boss', role: 'admin', approve: true }), true);
  assert.equal(s.store.decideCodeChange(id, { by: 'boss', role: 'admin', approve: true }), false);
  assert.equal(now(), 'DEMO-SET');
  const [log] = s.store.codeChanges();
  assert.deepEqual([log.before, log.after, log.by, log.decidedBy, log.status], ['DEMO-CLOCK', 'DEMO-SET', 'hanako', 'boss', 'approved']);
  // 取り置き済みの注文は、取り込み直すまで知らせが出る
  assert.deepEqual([s.store.needsReimport('R1'), s.store.needsReimport('R2')], [true, false]);
  assert.match(s.store.digestLines().join(), /取り込み直してください：R1/);
  const lines = () => s.store.productions().find((o) => o.id === 'R1').lines.map((l) => [l.code, l.quantity]);
  assert.deepEqual(lines(), [['DEMO-CLOCK', 2]]);
  s.order('R1', 'r-clock-01', 2);
  assert.deepEqual(lines(), [['DEMO-SET', 2]]);
  assert.equal(s.store.needsReimport('R1'), false);
  assert.doesNotMatch(s.store.digestLines().join(), /取り込み直してください/);
  const back = change({ product: 'DEMO-CLOCK' });
  assert.equal(s.store.decideCodeChange(back, { by: 'hanako', role: 'staff', approve: false }), true); // 取り下げは本人でもできる
  assert.equal(now(), 'DEMO-SET');
});

test('画面：お店のコードの変更を申請し、別の管理者が承認する', async (t) => {
  const s = setup(t);
  grant(s.store, 'taro', 'master.edit', 'remove');
  const server = makeServer({ store: s.store, apiToken: 'x'.repeat(32) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const go = (p, user, role, body) => fetch(base + p, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { 'x-oms-user': user, 'x-oms-role': role, origin: base }, body: body && new URLSearchParams(body) });
  const form = { channel: 'rakuten', sku: 'r-clock-01', product: 'DEMO-SET' };
  const refused = await go('/code', 'hanako', 'staff', form);
  assert.equal(refused.status, 400);
  assert.match(await refused.text(), /理由を入れて申請/);
  assert.equal((await go('/code/change', 'taro', 'staff', { ...form, reason: 'x' })).status, 403); // 権限なし
  assert.equal((await go('/code/change', 'hanako', 'staff', { ...form, reason: 'つなぎ間違い' })).status, 303);
  assert.match(await (await go('/products', 'boss', 'admin')).text(), /つなぎ間違い[\s\S]*承認してつなぎ先を変える/);
  assert.equal((await go('/code/decide', 'boss', 'admin', { id: '1', decision: 'approve' })).status, 303);
  assert.equal(s.store.codes().find((c) => c.sku === 'r-clock-01').product, 'DEMO-SET');
});

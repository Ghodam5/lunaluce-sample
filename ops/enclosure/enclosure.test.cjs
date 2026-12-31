'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createEnclosures } = require('./enclosure.cjs');
const { makeServer } = require('./server.cjs');
const config = require('./config.json');
const samples = require('./sample-orders.json');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enc-'));
  const clock = { at: new Date('2026-12-22T01:00:00Z') };
  const store = createEnclosures({ file: path.join(dir, 'e.db'), config, now: () => clock.at });
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const byName = (name) => store.items().find((i) => i.name === name);
  const names = (id) => store.view(id).items.map((i) => i.name);
  const all = (id) => store.cardSteps(id).map((s) => s.id); // 全部チェックした状態
  const [shop, rakuten, yahoo] = samples.map((o) => store.assign(o).id);
  return { store, clock, byName, names, all, shop, rakuten, yahoo };
}

test('最初の条件：本店はLINEとクーポン、楽天・Yahoo・Amazonはお礼カードだけ。楽天クーポンは入れない', (t) => {
  const s = setup(t);
  assert.deepEqual(s.names(s.shop), ['LINEの案内', '本店クーポン']);
  assert.deepEqual(s.names(s.rakuten), ['お礼カード']);
  assert.deepEqual(s.byName('楽天店で使えるクーポン').channels, ['rakuten']); // 後で入れられる設定はある
  assert.deepEqual(s.names(s.yahoo), ['お礼カード']);
  s.store.assign({ id: 'AM-1', channel: 'AMAZON', lines: [] });
  assert.deepEqual(s.names('AM-1'), ['お礼カード']);
});

test('本店への案内は、条件でも手でも楽天などに入れられない。印も外せない', (t) => {
  const s = setup(t);
  const line = s.byName('LINEの案内');
  assert.throws(() => s.store.saveRule({ name: 'x', priority: 1, channels: ['rakuten'], items: [line.id] }), /楽天の注文に入れられません/);
  assert.throws(() => s.store.setManual(s.rakuten, [line.id], '佐藤'), /入れられません/);
  s.store.saveItem({ id: line.id, name: line.name, shopOnly: false, channels: ['shop', 'rakuten'], low: 10, active: true });
  assert.deepEqual([s.byName('LINEの案内').shopOnly, s.byName('LINEの案内').channels], [true, ['shop']]);
  s.store.assign({ id: 'MAN-1', channel: 'PHONE?', lines: [] });
  assert.match(s.store.view('MAN-1').warnings[0], /販路が分からない/);
  assert.throws(() => s.store.setManual('MAN-1', [line.id], '佐藤'), /入れられません/);
});

test('リピーター用を「追加」で足せる。商品と金額でも絞れる', (t) => {
  const s = setup(t);
  const id = s.store.saveItem({ name: 'リピーターカード', channels: ['shop', 'rakuten'], stock: 10, low: 2 }, { opening: true });
  s.store.saveRule({ name: 'リピーター', priority: 1, extra: true, channels: ['shop', 'rakuten'], minCount: 2, items: [id] });
  s.store.assign(samples[1]);
  s.store.assign(samples[0]);
  assert.deepEqual(s.names(s.rakuten), ['お礼カード', 'リピーターカード']);
  assert.ok(!s.names(s.shop).includes('リピーターカード'));
  s.store.saveRule({ name: '高額の本店', priority: 1, channels: ['shop'], products: ['プチギフト'], minTotal: 15000, items: [id] });
  s.store.assign(samples[0]);
  assert.deepEqual(s.names(s.shop), ['リピーターカード']); // 普通の条件は一番上の1つ
});

test('手で変えた分は、取り込み直しても変わらない。自動に戻せる', (t) => {
  const s = setup(t);
  s.store.setManual(s.shop, [s.byName('お礼カード').id], '佐藤');
  s.store.assign(samples[0]);
  assert.deepEqual(s.names(s.shop), ['お礼カード']);
  s.store.resetManual(s.shop);
  assert.deepEqual(s.names(s.shop), ['LINEの案内', '本店クーポン']);
});

test('発送で1回だけ減り、取り消すと戻る。発送後は条件を変えても変わらない', (t) => {
  const s = setup(t);
  s.store.setStock(s.byName('お礼カード').id, 100);
  const checked = s.all(s.yahoo);
  assert.equal(s.store.ship(s.yahoo, { checked }), true);
  assert.equal(s.store.ship(s.yahoo, { checked }), false);
  assert.equal(s.byName('お礼カード').stock, 99);
  s.store.toggleRule(3, false);
  s.store.assign(samples[2]);
  assert.deepEqual(s.names(s.yahoo), ['お礼カード']);
  assert.equal(s.store.unship(s.yahoo, { by: 'hanako' }), true);
  assert.equal(s.store.unship(s.yahoo, { by: 'hanako' }), false); // 押し直し
  assert.equal(s.byName('お礼カード').stock, 99); // 申請だけでは戻らない
  assert.match(s.store.digestLines().join(), /取り消しが承認待ち/);
  const [r] = s.store.unshipRequests();
  assert.throws(() => s.store.decideUnship(r.id, { by: 'taro', role: 'staff', approve: true }), /スーパーユーザー/);
  assert.throws(() => s.store.decideUnship(r.id, { by: 'hanako', role: 'admin', approve: true }), /自分が申請/);
  assert.equal(s.store.decideUnship(r.id, { by: 'yoshi', role: 'admin', approve: true }), true);
  assert.equal(s.store.decideUnship(r.id, { by: 'senmu', role: 'admin', approve: true }), false);
  assert.equal(s.byName('お礼カード').stock, 100);
  assert.equal(s.store.view(s.yahoo).started, false);
});

test('封入物と納品書が全部チェックされていないと出荷できない', (t) => {
  const s = setup(t);
  const [card, slip] = s.store.cardSteps(s.yahoo);
  assert.deepEqual([card.label, slip.label], ['同梱：お礼カード', '同梱：納品書']);
  for (const checked of [[], [card.id], [slip.id]]) assert.throws(() => s.store.ship(s.yahoo, { checked }), /出荷できません/);
  assert.equal(s.store.view(s.yahoo).started, false);
  assert.equal(s.store.check(s.yahoo, { checked: [card.id] }).missing[0].label, '同梱：納品書');
  assert.equal(s.store.ship(s.yahoo, { checked: [card.id, slip.id] }), true);
});

test('封入物がない注文でも納品書は必ず要る', (t) => {
  const s = setup(t);
  s.store.setManual(s.yahoo, [], '佐藤');
  assert.throws(() => s.store.ship(s.yahoo), /納品書/);
});

test('分けた注文：箱ごとの納品書。カードとクーポンは最初の箱だけ。残りは1回だけ減る', (t) => {
  const s = setup(t);
  const order = { id: 'WC-SPLIT-1', channel: 'WELCART', lines: [{ id: '1', name: 'プチギフト', quantity: 40 }, { id: '2', name: 'ボード', quantity: 1 }],
    parcels: [{ no: 1, lines: [{ lineId: '1', quantity: 40 }] }, { no: 2, lines: [{ lineId: '2', quantity: 1 }] }] };
  s.store.assign(order);
  const steps = s.store.cardSteps(order.id);
  assert.deepEqual(steps.map((x) => x.label), ['箱1 同梱：LINEの案内', '箱1 同梱：本店クーポン', '箱1 同梱：納品書', '箱2 同梱：納品書']);
  assert.ok(steps.every((x) => /^[a-z][a-z0-9-]{0,23}$/.test(x.id)));
  const line = s.byName('LINEの案内').stock;
  const box1 = steps.slice(0, 3).map((x) => x.id);
  assert.throws(() => s.store.ship(order.id, { box: 2, checked: box1 }), /箱2/);
  s.store.ship(order.id, { box: 1, checked: box1 });
  s.store.ship(order.id, { box: 2, checked: [steps[3].id] });
  assert.equal(s.byName('LINEの案内').stock, line - 1);
  assert.equal(s.store.view(order.id).shipped, true);
  assert.throws(() => s.store.assign({ ...order, id: 'WC-SPLIT-2', parcels: [order.parcels[0]] }), /合計が注文と合いません/);
});

test('箱の中身が変わったら、納品書はチェックし直しになる', (t) => {
  const s = setup(t);
  const order = { id: 'WC-CHG', channel: 'YAHOO', lines: [{ id: '1', name: 'ギフト', quantity: 2 }] };
  s.store.assign(order);
  const before = s.all(order.id);
  s.store.assign({ ...order, lines: [{ id: '1', name: 'ギフト', quantity: 3 }] });
  assert.throws(() => s.store.ship(order.id, { checked: before }), /納品書/);
});

test('電話などの手入力の注文は本店と同じに選び、手で変えられる', (t) => {
  const s = setup(t);
  s.store.assign({ id: 'TEL-1', channel: 'MANUAL', lines: [] });
  assert.deepEqual(s.names('TEL-1'), ['LINEの案内', '本店クーポン']);
  s.store.setManual('TEL-1', [s.byName('お礼カード').id], '佐藤');
  assert.deepEqual(s.names('TEL-1'), ['お礼カード']);
});

test('残りが少ないと朝の知らせに載る。発送前の注文で使う分も引いて数える', (t) => {
  const s = setup(t);
  for (const i of s.store.items()) s.store.setStock(i.id, 100);
  assert.deepEqual(s.store.digestLines(), []);
  s.store.setStock(s.byName('楽天店で使えるクーポン').id, 0); // 使っていない物は知らせない
  assert.deepEqual(s.store.digestLines(), []);
  s.store.setStock(s.byName('お礼カード').id, 52); // 発送前が2件、知らせる数は50
  assert.match(s.store.digestLines()[0], /お礼カード 残り52/);
});

test('朝の知らせは、返事待ちがなくても封入物の行だけで出る', async (t) => {
  const s = setup(t);
  const { openDb } = require('../crm/db.cjs');
  const { createCustomers } = require('../crm/customers.cjs');
  const { createCases } = require('../crm/cases.cjs');
  const db = openDb(':memory:');
  t.after(() => db.close());
  const mails = [];
  const cases = createCases(db, { config: require('../crm/config.json'), customers: createCustomers(db), now: () => s.clock.at, send: async (m) => { mails.push(m); return 'preview'; }, digestSections: [() => s.store.digestLines()] });
  await cases.digest();
  assert.match(mails[0].subject, /朝のお知らせ/);
  assert.match(mails[0].text, /封入物が少ない/);
});

test('クーポンは期限が過ぎたら入れない。期限・条件が無ければ注意を出す', (t) => {
  const s = setup(t);
  const c = s.byName('楽天店で使えるクーポン');
  s.store.saveRule({ name: '楽天クーポン（後で入れる場合）', priority: 1, extra: true, channels: ['rakuten'], items: [c.id] });
  s.store.assign(samples[1]);
  assert.match(s.store.view(s.rakuten).warnings.join(), /期限と条件が未登録/);
  s.store.saveItem({ id: c.id, name: c.name, channels: ['rakuten'], coupon: true, expires: '2027-03-31', terms: '3000円以上で300円引き（見本）', low: 50, active: true });
  assert.deepEqual(s.store.view(s.rakuten).warnings, []);
  s.clock.at = new Date('2027-04-01T01:00:00Z');
  assert.deepEqual(s.names(s.rakuten), ['お礼カード']);
  assert.match(s.store.view(s.rakuten).warnings.join(), /期限.*過ぎて/);
});

test('作業画面の工程は出荷の前に入り、OMSの作業サーバーの決まりに合う', (t) => {
  const s = setup(t);
  const own = ['pick', 'check', 'pack', 'ship'].map((id) => ({ id, label: id, note: '' }));
  const steps = s.store.addToSteps(s.rakuten, own);
  assert.deepEqual(steps.map((x) => x.id.replace(/-[0-9a-f]{6}$/, '')), ['pick', 'check', 'pack', 'enc-b1-i3', 'enc-b1-slip', 'ship']);
  assert.ok(steps.every((x) => /^[a-z][a-z0-9-]{0,23}$/.test(x.id) && x.label.length <= 30 && x.note.length <= 60));
  assert.deepEqual(s.store.addToSteps(s.rakuten, steps).length, steps.length); // 2回足しても増えない
  assert.throws(() => s.store.saveItem({ name: '090-1234-5678', channels: ['shop'] }), /使えません/);
});

test('作業の記録で出荷が押されても発送にせず、足りないものを知らせる', (t) => {
  const s = setup(t);
  const done = { by: 'u', at: 'x' };
  const [card, slip] = s.all(s.rakuten);
  const state = { [s.rakuten]: { steps: { ship: done, [card]: done } }, [s.yahoo]: { steps: { pack: done } }, 'UNKNOWN-1': { steps: { ship: done } } };
  assert.deepEqual(s.store.applyWorkState(state), [{ id: s.rakuten, items: ['納品書'] }]);
  assert.equal(s.store.view(s.rakuten).started, false);
  assert.match(s.store.digestLines().join(), /出荷を止めています/);
  state[s.rakuten].steps[slip] = done;
  const stock = s.store.items().map((i) => i.stock);
  assert.deepEqual(s.store.applyWorkState(state), [{ id: s.rakuten, items: ['半券の確認と出荷確定'] }]);
  assert.equal(s.store.view(s.rakuten).started, false);
  assert.deepEqual(s.store.items().map((i) => i.stock), stock);
  s.store.ship(s.rakuten, { checked: [card, slip] }); // 出荷確定が呼ぶ
  assert.deepEqual(s.store.applyWorkState(state), []);
  assert.ok(!s.store.view(s.yahoo).shipped);
});

test('画面と入口：合言葉、ほかのサイトからの操作、差し込まれた文字', async (t) => {
  const s = setup(t);
  const tokens = { apiToken: 'p'.repeat(32) };
  const server = makeServer({ store: s.store, ...tokens });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const basic = { 'x-oms-user': 'hanako', 'x-oms-role': 'staff' };
  const post = (p, body, origin = base) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { ...basic, origin, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  assert.equal((await fetch(base)).status, 401);
  assert.equal((await post('/stock', { id: 3, stock: 5 }, 'https://evil.example')).status, 403);
  assert.equal((await post('/item', [['name', '<script>x</script>'], ['channels', 'shop'], ['stock', '1'], ['low', '0'], ['active', '1']])).status, 303);
  const html = await (await fetch(base, { headers: basic })).text();
  assert.ok(!html.includes('<script>x'));
  assert.equal((await fetch(`${base}/order?id=${s.rakuten}`, { headers: basic })).status, 200);
  assert.equal((await post('/order', { order: s.rakuten, items: s.byName('LINEの案内').id, by: '佐藤' })).status, 400);
  const api = (p, token = tokens.apiToken) => fetch(base + p, { headers: { authorization: `Bearer ${token}` } });
  assert.equal((await api(`/api/card-steps?id=${s.shop}`, 's'.repeat(32))).status, 401);
  assert.equal((await (await api(`/api/card-steps?id=${s.shop}`)).json()).steps.length, 3);
  const send = (p, checked) => fetch(base + p, { method: 'POST', headers: { authorization: `Bearer ${tokens.apiToken}` }, body: JSON.stringify({ id: s.shop, checked }) });
  assert.equal((await (await send('/api/ship-check', [])).json()).missing.length, 3);
  // 全部チェックしていても、この入口からは発送にも残りの数にも響かない。
  const stock = s.store.items().map((i) => i.stock);
  assert.equal((await send('/api/ship', s.all(s.shop))).status, 410);
  assert.equal(s.store.view(s.shop).started, false);
  assert.deepEqual(s.store.items().map((i) => i.stock), stock);
  assert.equal((await fetch(`${base}/slips?id=${s.shop}`, { headers: basic })).status, 200);
  assert.equal((await api('/api/card-steps?id=NONE')).status, 400);
});

test('納品書の金額：普段は載せる。直接届けるギフトと、分からないときは載せない', async (t) => {
  const s = setup(t);
  assert.deepEqual([s.store.view(s.shop).priced, s.store.view(s.shop).total, s.store.view(s.rakuten).priced], [true, 15580, false]);
  const tokens = { apiToken: 'p'.repeat(32) };
  const server = makeServer({ store: s.store, ...tokens });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const slip = async (id) => (await fetch(`http://127.0.0.1:${server.address().port}/slips?id=${id}`, { headers: { 'x-oms-user': 'hanako', 'x-oms-role': 'staff' } })).text();
  assert.match(await slip(s.shop), /15,580円/);
  assert.ok(!(await slip(s.rakuten)).includes('円'));
  s.store.assign({ ...samples[0], id: 'NO-TO', recipient: undefined });
  assert.equal(s.store.view('NO-TO').priced, false);
  assert.match(s.store.view('NO-TO').warnings.join(), /金額を載せません/);
});

test('届け先が変わって金額の有無が変わったら、納品書はチェックし直し', (t) => {
  const s = setup(t);
  const before = s.all(s.shop);
  s.store.assign({ ...samples[0], recipient: { name: '別の人', address: '別の町' } });
  assert.throws(() => s.store.ship(s.shop, { checked: before }), /納品書/);
  const { isGift } = require('./enclosure.cjs');
  const me = { name: '山田 花子', postal: '000-0000', address: '見本市1-1', phone: '090-1111-2222' };
  const same = { name: '山田花子', postal: '0000000', address: '見本市１－１', phone: '09011112222' };
  assert.equal(isGift(me, same), false);
  assert.equal(isGift(me, { ...same, phone: '' }), false); // 電話だけは無くてもよい
  for (const k of ['name', 'postal', 'address']) assert.equal(isGift(me, { ...same, [k]: '' }), null, k); // 足りなければ分からない
  assert.equal(isGift({ name: '山田花子' }, { name: '山田花子' }), null);
  assert.equal(isGift(me, { name: '山田花子', address: '別の町' }), true); // 1つでも違えばギフト
});

test('分けた注文の金額：箱ごとの計と、最初の箱に注文の合計', (t) => {
  const s = setup(t);
  const me = samples[0].buyer;
  s.store.assign({ id: 'SP-1', channel: 'WELCART', buyer: me, recipient: me, shippingFee: 500, lines: [{ id: '1', name: 'a', quantity: 2, price: 100 }, { id: '2', name: 'b', quantity: 1, price: 1000 }],
    parcels: [{ no: 1, lines: [{ lineId: '1', quantity: 2 }] }, { no: 2, lines: [{ lineId: '2', quantity: 1 }] }] });
  const v = s.store.view('SP-1');
  assert.deepEqual([v.total, v.boxes[1].lines[0].price], [1700, 1000]);
});

const boxed = (units) => ({ id: 'RP-1', channel: 'WELCART', lines: [{ id: 'a', name: '合成品', quantity: units.reduce((x, y) => x + y, 0) }], parcels: units.map((quantity, i) => ({ no: i + 1, lines: [{ lineId: 'a', quantity }] })) });
const ids = (store, box) => store.cardSteps('RP-1').map((s) => s.id).filter((id) => id.startsWith(`enc-b${box}-`));

test('1箱目の出荷後に2箱目を詰め直すと、古いチェックでは出荷できない', (t) => {
  const s = setup(t);
  s.store.assign(boxed([10, 30]));
  const [one, two] = [ids(s.store, 1), ids(s.store, 2)];
  s.store.ship('RP-1', { box: 1, checked: one });
  const stock = s.store.items().map((i) => i.stock);
  s.store.assign(boxed([10, 20, 10]));
  assert.deepEqual(s.store.view('RP-1').boxes.map((b) => [b.lines[0].quantity, b.shipped]), [[10, true], [20, false], [10, false]]);
  assert.equal(s.store.check('RP-1', { box: 2, checked: two }).ok, false);
  assert.throws(() => s.store.ship('RP-1', { box: 2, checked: two }), /出荷できません/);
  assert.deepEqual(ids(s.store, 1), one); // 詰め直していない箱はそのまま
  assert.deepEqual(s.store.items().map((i) => i.stock), stock);
  assert.equal(s.store.ship('RP-1', { box: 2, checked: ids(s.store, 2) }), true);
});

test('詰め直した箱だけチェックが無効になる（封入物も）', (t) => {
  const s = setup(t);
  s.store.assign(boxed([10, 20, 10]));
  const before = [1, 2, 3].map((n) => ids(s.store, n));
  s.store.assign(boxed([10, 15, 15]));
  assert.deepEqual([1, 2, 3].map((n) => s.store.check('RP-1', { box: n, checked: before[n - 1] }).ok), [true, false, false]);
  s.store.assign(boxed([5, 25, 10]));
  assert.ok(ids(s.store, 1).every((id) => !before[0].includes(id))); // 1箱目のクーポンなども再確認
});

test('受けられない詰め直しは成功にせず、直るまで出荷を止める', (t) => {
  const s = setup(t);
  s.store.assign(boxed([10, 30]));
  const [one, two] = [ids(s.store, 1), ids(s.store, 2)];
  s.store.ship('RP-1', { box: 1, checked: one });
  assert.throws(() => s.store.assign(boxed([15, 25])), /出荷済みの箱/);
  assert.equal(s.store.check('RP-1', { box: 2, checked: two }).ok, false);
  assert.throws(() => s.store.ship('RP-1', { box: 2, checked: two }), /出荷できません/);
  s.store.applyWorkState({ 'RP-1': { steps: Object.fromEntries([...two, 'ship-2'].map((k) => [k, {}])) } });
  assert.equal(s.store.view('RP-1').boxes[1].shipped, false);
  assert.match(s.store.digestLines().join(), /RP-1/);
  assert.throws(() => s.store.assign({ ...boxed([10, 30]), parcels: [{ no: 1, lines: [{ lineId: 'a', quantity: 10 }] }] }), /合計/);
  s.store.assign(boxed([10, 30])); // 正しい内容が届けば解ける
  assert.equal(s.store.ship('RP-1', { box: 2, checked: two }), true);
  assert.doesNotThrow(() => s.store.assign(boxed([10, 30]))); // 全部出した後の再送は成功
  assert.throws(() => s.store.assign(boxed([10, 20, 10])), /出荷済みの箱/);
});

test('封入物の数え直しと最初の数は、別の管理者が承認するまで変わらない', (t) => {
  const s = setup(t);
  const boss = (by, approve = true) => ({ by, role: 'admin', approve });
  const id = s.store.saveItem({ name: '新しい札', channels: ['shop'], stock: 30, low: 0 }, { by: 'yoshi' });
  assert.equal(s.store.item(id).stock, 0);
  const [first] = s.store.itemCounts();
  assert.throws(() => s.store.decideItemCount(first.id, boss('yoshi')), /自分が申請/);
  assert.throws(() => s.store.decideItemCount(first.id, { by: 'taro', role: 'staff', approve: true }), /スーパーユーザー/);
  assert.throws(() => s.store.submitItemCount(id, 1, { by: 'taro' }), /承認待ち/);
  s.store.decideItemCount(first.id, boss('senmu'));
  assert.equal(s.store.item(id).stock, 30);
  const card = s.byName('お礼カード').id;
  s.store.setStock(card, 100);
  const c = s.store.submitItemCount(card, 90, { by: 'hanako' });
  s.store.ship(s.yahoo, { checked: s.all(s.yahoo) }); // 数えた後の発送は残る
  assert.equal(s.store.item(card).stock, 99);
  assert.match(s.store.digestLines().join(), /数が承認待ち/);
  s.store.decideItemCount(c, boss('yoshi'));
  assert.equal(s.store.item(card).stock, 89);
});

test('取り消しを待つ間は数え直せない。箱の中身も数えた物は、二重に戻さない', (t) => {
  const s = setup(t);
  const boss = { by: 'yoshi', role: 'admin', approve: true };
  const card = s.byName('お礼カード').id;
  s.store.setStock(card, 100);
  s.store.ship(s.yahoo, { checked: s.all(s.yahoo) });
  s.clock.at = new Date('2026-12-22T02:00:00Z');
  const first = s.store.submitItemCount(card, 100, { by: 'taro' });
  s.store.unship(s.yahoo, { by: 'hanako' });
  const [r] = s.store.unshipRequests();
  assert.throws(() => s.store.decideUnship(r.id, boss), /先に数え直しを却下/);
  assert.throws(() => s.store.decideItemCount(first, boss), /取り消しを待っている箱/);
  s.store.decideItemCount(first, { ...boss, approve: false });
  assert.throws(() => s.store.submitItemCount(card, 100, { by: 'taro' }), /取り消しを待っている箱/);
  s.store.decideUnship(r.id, { ...boss, approve: false }); // 取り消しを却下すれば数えられる
  s.store.decideItemCount(s.store.submitItemCount(card, 100, { by: 'taro' }), boss);
  s.store.unship(s.yahoo, { by: 'hanako' });
  r.id = s.store.unshipRequests()[0].id;
  assert.throws(() => s.store.decideUnship(r.id, boss), /この箱の中身も数えたか/);
  s.store.decideUnship(r.id, { ...boss, boxCounted: true });
  assert.equal(s.store.item(card).stock, 100);
  assert.match(s.store.unshipRequests()[0].note, /箱の中身が入っている/);
});

test('画面：取り消しの申請と承認。承認の欄は管理者の別の人にだけ出る', async (t) => {
  const s = setup(t);
  s.store.setStock(s.byName('お礼カード').id, 100);
  s.store.ship(s.yahoo, { checked: s.all(s.yahoo) });
  const server = makeServer({ store: s.store, apiToken: 'p'.repeat(32) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const as = (user, role = 'staff') => ({ 'x-oms-user': user, 'x-oms-role': role });
  const post = async (p, body, user, role) => (await fetch(base + p, { method: 'POST', redirect: 'manual', headers: { ...as(user, role), origin: base }, body: new URLSearchParams(body) })).status;
  const view = async (p, user, role) => (await fetch(base + p, { headers: as(user, role) })).text();
  assert.match(await view(`/order?id=${s.yahoo}`, 'hanako'), /箱1の取り消しを申請/);
  assert.equal(await post('/stock', { id: s.byName('お礼カード').id, stock: '5' }, 'hanako'), 303);
  assert.equal(await post('/unship', { order: s.yahoo, box: '1' }, 'hanako'), 303);
  assert.ok(!(await view('/', 'taro')).includes('承認して'));
  const page = await view('/', 'yoshi', 'admin');
  assert.ok(page.includes('承認して取り消す') && page.includes('承認して残りを変える'));
  const [u] = s.store.unshipRequests();
  const [c] = s.store.itemCounts();
  assert.equal(await post('/unship/decide', { id: u.id, decision: 'approve' }, 'taro'), 400);
  assert.equal(await post('/count/decide', { id: c.id, decision: 'approve' }, 'taro'), 400);
  assert.equal(s.byName('お礼カード').stock, 99);
  assert.equal(await post('/count/decide', { id: c.id, decision: 'reject' }, 'yoshi', 'admin'), 303);
  assert.equal(await post('/unship/decide', { id: u.id, decision: 'approve' }, 'yoshi', 'admin'), 303);
  assert.equal(s.byName('お礼カード').stock, 100);
});

test('届け先の住所が足りない注文は、名前が同じでも、箱の納品書に金額を載せない', (t) => {
  const s = setup(t);
  const { buyer } = samples[0];
  for (const [i, recipient] of [{ name: buyer.name }, { ...buyer, postal: '' }, { ...buyer, address: undefined }].entries()) {
    s.store.assign({ ...samples[0], id: `LACK-${i}`, recipient });
    const v = s.store.view(`LACK-${i}`);
    assert.deepEqual([v.gift, v.priced, v.total], [null, false, null]);
    assert.match(v.warnings.join(), /足りないので、納品書に金額を載せません/);
  }
});

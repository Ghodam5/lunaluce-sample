'use strict';
const test = require('node:test');
const assert = require('node:assert');
const m = require('./method.cjs');
const s = require('../ordersplit/split.cjs');
const realConfig = require('./config.json');
const splitConfig = require('../ordersplit/config.json');

// 試験は固定の設定を使う（config.json を変えても壊れないように）
const config = {
  sizes: ['60', '80', '100'], coolMaxSize: '80',
  nekopos: { enabled: true, maxBoxes: 1, allowMixedProducts: false, allowRequestedDate: false, allowCashOnDelivery: false },
  classes: {
    petit: { temp: 'normal', capacity: { 60: 20, 80: 40, 100: 80 } },
    board: { temp: 'normal', capacity: { 100: 1 } },
    post: { temp: 'normal', capacity: { nekopos: 1, 60: 4 , 80: 8, 100: 16 } },
    cold: { temp: 'cool', capacity: { 60: 10, 80: 20, 100: 40 } },
  },
  products: { p: 'petit', b: 'board', n: 'post', n2: 'post', c: 'cold' },
};
const order = (lines, extra = {}) => ({
  number: '1001', paymentMethod: 'クレジットカード', delivery: {}, ...extra,
  lines: lines.map(([sku, quantity, options = {}], i) => ({ id: String(i + 1), sku, quantity, options })),
});
const run = (o, cfg = config) => m.choose(o, s.createPlan(o), cfg)[0];
const summary = (r) => r.boxes.map((b) => `${b.method} ${b.size} ${b.lines.map((l) => l.quantity).join('+')}`);

// 本物の設定は、お店が温度帯を決めるまで、どの分類も「要確認」になる。ほかの間違いはない。
test('shipped config is consistent', () => {
  const left = m.checkConfig(realConfig);
  assert.ok(left.every((p) => /温度帯/.test(p)), left.join());
  assert.deepEqual(m.checkConfig(config), []);
});

test('config mistakes are reported', () => {
  const bad = { ...config, coolMaxSize: '120', classes: { petit: { capacity: { 60: 20, 80: 10 } } } };
  const problems = m.checkConfig(bad).join(' / ');
  assert.match(problems, /coolMaxSize/);
  assert.match(problems, /小さい箱より少ない/);
  assert.match(problems, /class「board」がない/);
});

test('box size changes exactly at the capacity borders', () => {
  for (const [count, expected] of [[1, '60'], [20, '60'], [21, '80'], [40, '80'], [41, '100'], [80, '100']]) {
    assert.deepEqual(summary(run(order([['p', count]]))), [`宅急便 ${expected} ${count}`], `${count}個`);
  }
  assert.deepEqual(summary(run(order([['p', 81]]))), ['宅急便 100 80', '宅急便 60 1']);
});

test('mixed items share a box by how full it gets', () => {
  assert.deepEqual(summary(run(order([['p', 10], ['n', 2]]))), ['宅急便 60 2+10']); // 半分+半分
  assert.deepEqual(summary(run(order([['b', 1], ['p', 1]]))), ['宅急便 100 1', '宅急便 60 1']);
});

test('温度帯が書いていない商品は、常温と推測せず要確認で止める。同じ便に分かる品があっても決めない', () => {
  const { temp, ...untold } = config.classes.petit;
  const cfg = { ...config, classes: { ...config.classes, petit: untold } };
  for (const lines of [[['p', 1]], [['p', 1], ['b', 1]]]) {
    const r = run(order(lines), cfg);
    assert.deepEqual([r.state, r.boxes.length, /p: 温度帯/.test(r.problems.join())], ['manual', 0, true]);
  }
  assert.match(m.checkConfig(cfg).join(), /petit: temp（温度帯）が書いていない/);
  assert.equal(m.suggestBoxSplits(order([['p', 300]]), s.createPlan(order([['p', 300]])), cfg).length, 0);
});

test('nekopos only when every condition allows it', () => {
  assert.deepEqual(summary(run(order([['n', 1]]))), ['ネコポス nekopos 1']);
  const courier = (o, why) => {
    const r = run(o);
    assert.equal(r.boxes[0].method, '宅急便');
    assert.match(r.notes.join(), why);
  };
  courier(order([['n', 2]]), /個数/);
  courier(order([['n', 1], ['n2', 1]]), /同梱/);
  courier(order([['n', 1]], { delivery: { date: '2027-01-10' } }), /日時指定/);
  courier(order([['n', 1]], { paymentMethod: '代金引換' }), /代金引換/);
  assert.equal(run(order([['n', 1], ['p', 1]])).boxes[0].method, '宅急便');
  const two = { ...config, nekopos: { ...config.nekopos, maxBoxes: 2 } };
  assert.equal(run(order([['n', 2]]), two).boxes.length, 2);
});

test('unregistered or oversize items are left to staff', () => {
  const unknown = run(order([['p', 1], ['zzz', 1]]));
  assert.equal(unknown.state, 'manual');
  assert.deepEqual([unknown.boxes.length, /zzz/.test(unknown.problems[0])], [0, true]);
  assert.equal(run(order([[undefined, 1]])).state, 'manual');
  const cool = { ...config, classes: { ...config.classes, cold: { temp: 'cool', capacity: { 100: 1 } } } };
  assert.match(run(order([['c', 1]]), cool).problems[0], /80サイズに入らない/);
});

test('cool and normal items never share a box', () => {
  const r = run(order([['p', 1], ['c', 30]]));
  assert.deepEqual(r.boxes.map((b) => [b.temp, b.size]), [['normal', '60'], ['cool', '80'], ['cool', '60']]);
});

test('cash on delivery with two boxes is not split', () => {
  const o = order([['p', 81]], { paymentMethod: '代金引換' });
  assert.equal(run(o).state, 'manual');
  assert.deepEqual(m.suggestBoxSplits(o, s.createPlan(o), config), []);
});

test('two boxes become two parcels with their own numbers', () => {
  const o = order([['p', 200]], { delivery: { date: '2027-01-10', time: '午前中' } });
  const plan = m.applyBoxSplits(o, s.createPlan(o), config, splitConfig, { at: 'T' });
  assert.deepEqual(plan.parcels.map((p) => [p.ref, p.lines[0].quantity, p.requestedDate]),
    [['1001', 80, '2027-01-10'], ['1001-2', 80, '2027-01-10'], ['1001-3', 40, '2027-01-10']]);
  assert.deepEqual(s.check(o, plan), []);
  assert.deepEqual(m.choose(o, plan, config).map((r) => [r.boxes.length, r.boxes[0].size]), [[1, '100'], [1, '100'], [1, '80']]);
  assert.deepEqual(m.suggestBoxSplits(o, plan, config), []);
  assert.equal(s.extraShippingFee(plan, { shippingFee: { mode: 'per_extra_parcel', amount: 500, chargeReasons: ['お客さんの希望'] } }), 0);
});

test('splitting beyond the parcel limit fails and changes nothing', () => {
  const o = order([['p', 500]]);
  const before = s.createPlan(o);
  assert.throws(() => m.applyBoxSplits(o, before, config, splitConfig), s.SplitError);
  assert.equal(before.parcels.length, 1);
});

test('name items sent later get their own method', () => {
  const o = order([['n', 1], ['p', 40, { '名入れのお名前': '架空 太郎' }]]);
  let plan = s.createPlan(o);
  plan = s.split(o, plan, { ...s.suggestNameLater(o, plan, splitConfig), at: 'T' }, splitConfig);
  assert.deepEqual(m.choose(o, plan, config).map((r) => summary(r)), [['ネコポス nekopos 1'], ['宅急便 80 40']]);
  const sent = s.markExported(plan, [1], { at: 'T' });
  assert.deepEqual(m.choose(o, sent, config).map((r) => r.state), ['locked', 'ok']);
});

test('代引きは書き方が違ってもネコポスにしない。分からない支払方法は要確認', () => {
  for (const paymentMethod of ['代引き', '代金引換（ヤマト）', 'COD']) {
    const r = run(order([['n', 1]], { paymentMethod }));
    assert.deepEqual([r.state, r.boxes[0].method], ['ok', '宅急便'], paymentMethod);
    assert.equal(run(order([['p', 81]], { paymentMethod })).state, 'manual', paymentMethod); // 2箱になる代引き
  }
  for (const paymentMethod of [undefined, '', 'その他']) {
    const r = run(order([['n', 1]], { paymentMethod }));
    assert.deepEqual([r.state, r.boxes.length], ['manual', 0]);
    assert.match(r.problems[0], /支払方法/);
  }
});

test('出荷を止める理由：送り状を出した後の便でも、送り方か温度帯が分からなければ理由を返す', () => {
  const why = (sku, cfg = config) => { const o = order([[sku, 1]]); const [parcel] = s.createPlan(o).parcels; return m.stopReason(o, { ...parcel, exportedAt: '2027-04-01T00:00:00Z', tracking: ['111122223333'] }, cfg); };
  assert.equal(why('p'), '');
  assert.match(why('x'), /送り方が決まっていません（x: 入り数/);
  assert.match(why('p', { ...config, classes: { ...config.classes, petit: { capacity: { 60: 20 } } } }), /p: 温度帯/);
});

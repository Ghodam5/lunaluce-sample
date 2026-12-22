'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { planOrder, dailyPlan, prefectureOf } = require('./plan.cjs');
// 試験は固定の日数を使う（config.json の日数を変えても壊れないように）
const config = { ...require('./config.json'), production: { default: 2, byCategory: { board: 5 }, byProduct: { 'sample-cake': 2, 'sample-board': 5 } } };

// 2026-12-22 は火曜。土日と 12/29〜1/4 を休みにした架空のカレンダー。
const calendar = (() => {
  const holidays = [];
  for (let t = Date.parse('2026-12-01T00:00:00Z'); t <= Date.parse('2027-12-01T00:00:00Z'); t += 864e5) {
    const iso = new Date(t).toISOString().slice(0, 10);
    const day = new Date(t).getUTCDay();
    if (day === 0 || day === 6 || (iso >= '2026-12-29' && iso <= '2027-01-04')) holidays.push(iso);
  }
  return { from: '2026-12-01', to: '2027-12-01', holidays, halfDays: ['2026-12-28'] };
})();
const morning = '2026-12-22T09:00:00+09:00';
const context = { config, calendar, now: morning };
const order = (extra = {}) => ({ id: 'T1', orderedAt: morning, address: '東京都千代田区1-1', lines: [{ productCode: 'sample-cake' }], ...extra });
const plan = (extra, more = {}) => planOrder(order(extra), { ...context, ...more });
const pick = (r) => [r.makeDate, r.shipDate, r.status];

test('wedding date: arrive the day before, ship on a business day, make days before that', () => {
  // 式 1/16(土) → 1/15(金)着 → 1/14(木)出荷 → 2営業日前の 1/12(火)に作り始める
  assert.deepEqual(pick(plan({ weddingDate: '2027-01-16' })), ['2027-01-12', '2027-01-14', 'ok']);
});

test('holidays are skipped for shipping and making, but not for transit', () => {
  // 式 1/6 → 1/5着 → 配送1日前の 1/4 は休み → 12/28(午前営業)に出荷 → 12/24 に作る
  assert.deepEqual(pick(plan({ weddingDate: '2027-01-06' })), ['2026-12-24', '2026-12-28', 'ok']);
  const closedHalf = { ...config, halfDayIsWorking: false };
  assert.equal(plan({ weddingDate: '2027-01-06' }, { config: closedHalf }).shipDate, '2026-12-25');
});

test('the earlier of the requested delivery date and the day before the wedding wins', () => {
  const r = plan({ weddingDate: '2027-01-16', requestedDate: '2027-01-08' });
  assert.equal(r.basis, 'requested');
  assert.equal(r.shipDate, '2027-01-07');
  assert.equal(plan({ weddingDate: '2027-01-16', requestedDate: '2027-01-08' }, { config: { ...config, targetRule: 'wedding_first' } }).basis, 'wedding');
});

test('remote areas take longer; unknown address uses the long value and says so', () => {
  assert.equal(plan({ weddingDate: '2027-01-16', address: '〒900-0001 沖縄県那覇市' }).shipDate, '2027-01-12');
  assert.match(plan({ weddingDate: '2027-01-16', address: '那覇市' }).warnings.join(), /都道府県/);
  assert.equal(prefectureOf({ address: '京都府京都市' }), '京都府');
});

test('no date: ship N business days after confirmation, moved by the cutoff', () => {
  assert.deepEqual(pick(plan({})), ['2026-12-22', '2026-12-24', 'today']);
  assert.deepEqual(pick(plan({ orderedAt: '2026-12-22T13:00:00+09:00' })), ['2026-12-23', '2026-12-25', 'ok']);
});

test('behind schedule but still possible, and too late', () => {
  // 式 12/26 → 12/25着 → 12/24出荷 → 12/22 作る（今日）
  assert.equal(plan({ weddingDate: '2026-12-26' }).status, 'today');
  // 締切後なら最短の出荷は 12/25 で、もう間に合わない
  const late = plan({ weddingDate: '2026-12-26' }, { now: '2026-12-22T15:00:00+09:00' });
  assert.equal(late.status, 'impossible');
  assert.equal(late.earliestArrival, '2026-12-26');
  // 手で早く作る日にしていたが過ぎた → 遅れ
  assert.equal(plan({ weddingDate: '2027-01-16', override: { makeDate: '2026-12-21' } }).status, 'behind');
});

test('unconfirmed name proof: provisional dates and a confirm-by day', () => {
  const r = plan({ needsProof: true, weddingDate: '2027-01-16' });
  assert.equal(r.provisional, true);
  assert.equal(r.confirmBy, '2027-01-12');
});

test('manual dates are kept and a too-late one is flagged', () => {
  const r = plan({ weddingDate: '2027-01-16', override: { shipDate: '2027-01-15' } });
  assert.equal(r.shipDate, '2027-01-15');
  assert.equal(r.manual, true);
  assert.match(r.warnings.join(), /最後の日より後/);
});

test('longest line wins; unknown products and bad dates are reported', () => {
  assert.equal(plan({ lines: [{ productCode: 'sample-cake' }, { productCode: 'sample-board' }] }).productionDays, 5);
  const r = plan({ weddingDate: '2026-02-30', requestedDate: '2026-12-01', lines: [{ productCode: 'x' }] });
  assert.equal(r.basis, 'no-date');
  assert.match(r.warnings.join(), /未登録[\s\S]*式の日が日付として読めない[\s\S]*お届け希望日が注文日より前/);
});

test('production days: product beats category, category beats default', () => {
  const days = (line) => plan({ lines: [line] }).productionDays;
  assert.equal(days({ productCode: 'x', category: 'board' }), 5);
  assert.equal(days({ productCode: 'sample-cake', category: 'board' }), 2);
  assert.equal(days({ productCode: 'x' }), 2);
});

test('provisional values: one week (5 business days) for welcome boards and baked sweets', () => {
  const real = require('./config.json');
  for (const category of ['ウェルカムボード', '焼き菓子']) {
    assert.equal(plan({ lines: [{ category }] }, { config: real }).productionDays, 5);
  }
});

test('dates outside the calendar and a fully closed calendar', () => {
  assert.match(plan({ weddingDate: '2028-03-04' }).warnings.join(), /範囲外/);
  const all = [];
  for (let t = Date.parse('2020-01-01T00:00:00Z'); t <= Date.parse('2030-01-01T00:00:00Z'); t += 864e5) all.push(new Date(t).toISOString().slice(0, 10));
  assert.throws(() => plan({ weddingDate: '2027-01-16' }, { calendar: { from: '2020-01-01', to: '2030-01-01', holidays: all } }), /営業日が見つからない/);
});

test('daily plan: alerts first, produced and cancelled orders left out', () => {
  const p = dailyPlan([
    order({ id: 'ok', weddingDate: '2027-02-06' }),
    order({ id: 'late', weddingDate: '2026-12-23' }),
    order({ id: 'wait', needsProof: true, weddingDate: '2027-01-16' }),
    order({ id: 'done', produced: true }),
    order({ id: 'gone', cancelled: true }),
  ], context);
  assert.deepEqual(p.alerts.map((r) => r.id), ['late']);
  assert.deepEqual(p.todo.map((r) => r.id), ['late', 'ok']);
  assert.deepEqual(p.waiting.map((r) => r.id), ['wait']);
});

'use strict';
// OMS本体のカレンダーのコードと、同じ設定で同じ休みになることを確かめる
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { dayState, planOrder, addDays } = require('./plan.cjs');
const config = require('./config.json');

const settings = { weekly: [0, 6], on: ['2027-01-09'], off: ['2026-12-28'], am: ['2026-12-25'], long: [{ id: 'n', name: 'お正月休み', from: '2026-12-29', to: '2027-01-04' }] };
const source = fs.readFileSync(path.join(__dirname, '../../oms/js/27-builder-days.js'), 'utf8');
const oms = { state: { builder: { days: structuredClone(settings) } } };
vm.runInNewContext(source, oms);

test('same day states as the OMS calendar, for two years', () => {
  for (let d = '2026-12-01'; d <= '2028-12-01'; d = addDays(d, 1)) {
    assert.equal(dayState(settings, d), oms.builderDaysState(oms.state.builder.days, d), d);
  }
});

test('OMS settings and the OMS export give the same plan', () => {
  const exported = oms.builderDaysExport();
  const now = exported.from + 'T09:00:00+09:00';
  const order = { id: 'x', orderedAt: now, address: '東京都', weddingDate: addDays(exported.from, 40), lines: [{ category: '焼き菓子' }] };
  const run = (calendar) => planOrder(order, { config, calendar, now });
  assert.deepEqual(run(settings), run(exported));
});

test('year-end closure set in the OMS moves shipping to the new year', () => {
  const order = { id: 'x', orderedAt: '2026-12-22T09:00:00+09:00', address: '東京都', lines: [{ category: '焼き菓子' }] };
  const run = (calendar) => planOrder(order, { config, calendar, now: order.orderedAt }).shipDate;
  const plain = { weekly: [0, 6], on: [], off: [], am: [], long: [] };
  assert.equal(run(plain), '2026-12-29');
  assert.equal(run({ ...plain, long: [{ from: '2026-12-29', to: '2027-01-04' }] }), '2027-01-05');
});

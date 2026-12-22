'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { loadCalendar, parseCalendarFile } = require('./calendar-store.cjs');
const { planOrder } = require('./plan.cjs');
const config = require('./config.json');

const fixture = path.join(__dirname, 'fixtures/calendar.json');
const file = JSON.parse(fs.readFileSync(fixture, 'utf8'));
const text = (change) => JSON.stringify({ ...file, ...change });
const order = { id: 'x', orderedAt: '2026-12-22T09:00:00+09:00', address: '東京都', lines: [{ category: '焼き菓子' }] };
const plan = (calendar) => planOrder(order, { config, calendar, now: order.orderedAt });

test('saved settings are used for the plan', () => {
  const loaded = loadCalendar(fixture);
  assert.equal(loaded.revision, 1);
  assert.equal(plan(loaded.calendar).shipDate, '2027-01-05');
  assert.deepEqual(plan(loaded.calendar).warnings, []);
});

test('no file yet, or calendar not managed in OMS: fall back and say so', () => {
  for (const loaded of [loadCalendar(path.join(__dirname, 'fixtures/none.json')), parseCalendarFile(text({ days: null }))]) {
    assert.equal(loaded.calendar, null);
    assert.match(plan(loaded.calendar).warnings.join(), /カレンダー設定がない/);
  }
});

test('broken or unknown content is an error, not a guess', () => {
  for (const broken of [
    '{', text({ schema: 'other' }), text({ revision: 0 }), JSON.stringify({ schema: file.schema, revision: 1 }),
    text({ days: { weekly: [0, 1, 2, 3, 4, 5, 6] } }), text({ days: { weekly: ['0'] } }),
    text({ days: { weekly: [], off: ['2026-02-30'] } }), text({ days: { weekly: [], long: [{ from: 'x', to: '' }] } }),
  ]) {
    assert.throws(() => parseCalendarFile(broken), /カレンダー設定が読めない/, broken);
  }
});

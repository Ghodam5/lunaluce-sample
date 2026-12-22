'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { loadCalendar, parseCalendarFile } = require('./calendar-store.cjs');
const { planOrder, dayState } = require('./plan.cjs');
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

test('file in the server shape is read, with every day rule applied', () => {
  const loaded = loadCalendar(path.join(__dirname, 'fixtures/calendar-server.json'));
  assert.deepEqual([loaded.state, loaded.revision], ['saved', 2]);
  const states = ['2026-12-25', '2026-12-28', '2026-12-30', '2027-01-09', '2027-01-10', '2027-01-05'].map((d) => dayState(loaded.calendar, d));
  assert.deepEqual(states, ['am', 'off', 'off', 'on', 'off', 'on']);
  assert.equal(plan(loaded.calendar).shipDate, '2027-01-06'); // 12/28も休みなので1日後ろ
});

test('never saved and "not managed" can be told apart', () => {
  const unsaved = loadCalendar(path.join(__dirname, 'fixtures/none.json'));
  const unmanaged = parseCalendarFile(text({ revision: 3, days: null }));
  assert.deepEqual([unsaved.state, unsaved.revision, unsaved.calendar], ['unsaved', 0, null]);
  assert.deepEqual([unmanaged.state, unmanaged.revision, unmanaged.calendar], ['unmanaged', 3, null]);
});

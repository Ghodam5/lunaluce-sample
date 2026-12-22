'use strict';
// サーバーに保存されたOMSのカレンダー設定（calendar.json）を読む。読むだけで、書かない。
// 形: { schema: 'luna-oms-calendar/1', revision, updatedAt, updatedBy, days: { weekly, on, off, am, long } | null }
//   days が null = OMSで営業日を管理していない。
// 返す state: 'unsaved'（まだ一度も保存していない＝ファイルなし）/ 'unmanaged'（days が null）/ 'saved'。
// unsaved と unmanaged は calendar が null（逆算は土日休みで数えて知らせる）。
// 中身が壊れている・知らない形 → エラーにする（違う休みで計算しない）。
const fs = require('node:fs');

const SCHEMA = 'luna-oms-calendar/1';
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
  !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().startsWith(s);
const bad = (why) => { throw new Error('カレンダー設定が読めない: ' + why); };

function parseDays(days) {
  if (!days || typeof days !== 'object') bad('days がない');
  const weekly = days.weekly;
  if (!Array.isArray(weekly) || !weekly.every((w) => Number.isInteger(w) && w >= 0 && w <= 6)) bad('weekly は 0〜6 の一覧');
  if (new Set(weekly).size >= 7) bad('毎週すべての曜日が休み');
  const dates = (key) => {
    const list = days[key] ?? [];
    if (!Array.isArray(list) || !list.every(isDate)) bad(`${key} に日付でない値`);
    return list;
  };
  const long = days.long ?? [];
  if (!Array.isArray(long)) bad('long は一覧');
  for (const l of long) {
    if (!l || typeof l !== 'object') bad('long の中身');
    // OMSで期間を入れている途中の長期休暇は空欄のことがある（判定では使わない）
    for (const v of [l.from, l.to]) if (v && !isDate(v)) bad('長期休暇の日付');
  }
  return { weekly, on: dates('on'), off: dates('off'), am: dates('am'), long };
}

function parseCalendarFile(text) {
  let data;
  try { data = JSON.parse(text); } catch { bad('JSONでない'); }
  if (data?.schema !== SCHEMA) bad(`形が違う（${data?.schema}）`);
  if (!Number.isInteger(data.revision) || data.revision < 1) bad('revision がない');
  if (!('days' in data)) bad('days がない');
  return {
    state: data.days === null ? 'unmanaged' : 'saved',
    calendar: data.days === null ? null : parseDays(data.days),
    revision: data.revision,
    updatedAt: data.updatedAt || '',
  };
}

function loadCalendar(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { state: 'unsaved', calendar: null, revision: 0, updatedAt: '' };
    throw error;
  }
  return parseCalendarFile(text);
}

module.exports = { loadCalendar, parseCalendarFile, SCHEMA };

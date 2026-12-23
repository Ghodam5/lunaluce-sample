// OMSの日時は、どこのパソコンで開いても日本時間（タイから開いても同じ表示）
process.env.TZ = 'Asia/Bangkok';
const test = require('node:test'), assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
const read = file => fs.readFileSync(require.resolve('../oms/js/' + file), 'utf8');
// 画面全体を読み込まずに、日時を整える関数だけを取り出す
const pick = (file, name) => vm.runInNewContext('(' + read(file).match(new RegExp('function ' + name + '\\([^]*?\\n    }'))[0] + ')', {Date});

test('作業ログの日時は日本時間', () => {
  assert.equal(pick('52-work-log.js', 'workTime')('2026-12-23T18:13:15.000Z'), '2026/12/24 03:13');
});
test('サイト反映の日時は日本時間', () => {
  assert.equal(pick('34-builder-reflect.js', 'reflectWhen')('2026-12-23T18:13:15.000Z'), '2026/12/24 03:13');
});
test('受注の直した記録は日本時間（受け口はUTCで返す）', () => {
  const ctx = vm.createContext({emit() {}, state: {}, escapeHtml: String});
  for (const file of ['89-welcart-orders.js', '89-welcart-corrections.js']) vm.runInContext(read(file), ctx);
  const content = {displayNumber: '1', amount: '0', lines: [], delivery: null, destination: null};
  const html = ctx.welcartCorrectionHtml({id: '1', changed: false, welcart: content, edits: {}, current: {...content, memo: ''},
    latest: null, digest: '', linesRevised: false, baseId: '1',
    history: [{field: 'memo', at: '2026-12-23T18:13:15', by: 'a', route: 'other', note: '', before: null, after: 'x'}]});
  assert.match(html, /2026\/12\/24 03:13（日本時間）/);
  assert.doesNotMatch(html, /UTC/);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const print = vm.createContext({});
vm.runInContext(fs.readFileSync(require.resolve('../oms/js/56-label-sheet.js'), 'utf8'), print);

const results = (lines, field = 'combined') =>
  Array.from(print.printSheetCopies(print.printSheetLines([{ lines }]), field, 'quantity'));
const line = (quantity, options) => ({ quantity, options });

test('legacy packed names and multiline free text are separated from checkout conditions', () => {
  const lines = [
    line(2, {'名入れのお名前': 'イニシャル：A ／ 生年月日：2000.01.02 ／ 体重（g）：3450 ／ お名前：試験 𠮷田'}),
    line(3, {'名入れのお名前': '数量確認：同意\nA/デザイン：見本\n自由文：ありがとう ＆ またね\n追伸：元気でね！\n配送先：県内'}),
    line(1, {'名入れのお名前': '試験 ルナ ／ ルーチェ'})
  ];
  const message = 'ありがとう ＆ またね\n追伸：元気でね！';
  assert.deepEqual(results(lines, 'name'), ['試験 𠮷田', '試験 𠮷田', '試験 ルナ ／ ルーチェ']);
  assert.deepEqual(results(lines, 'message'), [message, message, message]);
  assert.deepEqual(results(lines), ['試験 𠮷田', '試験 𠮷田', message, message, message, '試験 ルナ ／ ルーチェ']);
});

test('the combined choice places both values on one piece per unit', () => {
  const lines = [
    line(2, {'名入れのお名前': 'お名前（ひらがな・英字・漢字）※8文字まで：つき\n自由文をお選びの方（※20文字まで）：お祝い\n二行目', 'お急ぎサービス': '希望しない'}),
    line(1, {'お名前': 'べつの名前', '自由文': 'ありがとうございます', '名入れのお名前': 'お名前：べつの名前\n自由文：ありがとうございます'})
  ];
  assert.deepEqual(results(lines), ['つき\nお祝い\n二行目', 'つき\nお祝い\n二行目', 'べつの名前\nありがとうございます']);
});

test('checkout controls and unclassified fields never become standalone print choices', () => {
  const lines = [
    line(1, {'名入れのお名前': 'お名入れ入力欄はお客様にて文字数カウントが必要です。：確認した\nB.四字熟語：おめでとう'}),
    line(1, {'メッセージ選択': 'ブライダル1', 'メッセージ（定型文選択）': 'ブライダル2', '有料包装': '選択しました'}),
    line(1, {'名入れのお名前': '同意する'})
  ];
  assert.deepEqual(results(lines), []);
});

test('the content of versioned orders is kept as entered even with slashes and colons', () => {
  const value = 'お名前：ルナ ／ B：ルーチェ\n同意した。という言葉';
  const lines = [line(1, {'名入れのお名前': value, '刺繍受付版': '1234567890abcdef'})];
  assert.deepEqual(results(lines, 'other'), [value]);
  assert.deepEqual(results(lines), [value]);
  assert.deepEqual(results(lines, 'name'), []);
});

test('Welcart fallback values and native OMS orders still print names and messages', () => {
  const lines = print.printSheetLines([
    { lines: [{ quantity: 2, options: {'名入れのお名前': ' '}, personalization: '以前の名前'}] },
    { qty: 1, coupleNames: '新郎新婦', headerMsg: 'ありがとう', weddingDate: '2000-01-01' }
  ]);
  assert.deepEqual(Array.from(print.printSheetCopies(lines, 'combined', 'quantity')),
    ['以前の名前', '以前の名前', '新郎新婦\nありがとう']);
});


function presetRuntime(savedEntries) {
  const context = vm.createContext({
    PRINT_FONT_FAMILIES: ['Yu Mincho'],
    localStorage: {
      getItem(key) { return savedEntries.get(key) ?? null; },
      setItem(key, value) { savedEntries.set(key, value); }
    }
  });
  vm.runInContext(fs.readFileSync(require.resolve('../oms/js/56-label-sheet.js'), 'utf8'), context);
  return context;
}

const sealPreset = {
  paper: 'A4', family: 'sans', field: 'combined', copies: 'quantity', heading: '',
  values: { cols: 4, rows: 3, width: 36, height: 25, left: 9.5, top: 13, gapX: 5, gapY: 4, size: 10 }
};
const cardPreset = {
  paper: 'A5', family: 'Yu Mincho', field: 'name', copies: 'quantity', heading: 'いつもありがとうございます',
  values: { cols: 1, rows: 3, width: 91, height: 55, left: 15, top: 8, gapX: 4, gapY: 3, size: 11 }
};
const plain = value => JSON.parse(JSON.stringify(value));

test('print presets survive a reload and keep each print type independent', () => {
  const storage = new Map();
  const first = presetRuntime(storage);
  first.savePrintSheetPreset('seal', {...sealPreset, orders: ['test-order']});
  first.savePrintSheetPreset('card', cardPreset);
  const reloaded = presetRuntime(storage);
  assert.deepEqual(plain(reloaded.readPrintSheetPreset('seal')), sealPreset);
  assert.deepEqual(plain(reloaded.readPrintSheetPreset('card')), cardPreset);
  reloaded.savePrintSheetPreset('seal', {...sealPreset, field: 'message'});
  assert.equal(reloaded.readPrintSheetPreset('seal').field, 'message');
  assert.deepEqual(plain(reloaded.readPrintSheetPreset('card')), cardPreset);
  assert.ok([...storage.values()].every(value => !value.includes('test-order')));
});

test('bad geometry and malformed presets do not overwrite the other settings', () => {
  const storage = new Map();
  const printPresets = presetRuntime(storage);
  printPresets.savePrintSheetPreset('seal', sealPreset);
  assert.throws(() => printPresets.savePrintSheetPreset('seal', {...sealPreset, paper: 'A5'}), /用紙に収まる/);
  assert.deepEqual(plain(printPresets.readPrintSheetPreset('seal')), sealPreset);
  storage.set('luna-oms-print-sheet-v1:card', '{broken');
  assert.equal(printPresets.readPrintSheetPreset('card'), null);
  assert.deepEqual(plain(printPresets.readPrintSheetPreset('seal')), sealPreset);
});

test('browser storage failure is reported and does not simulate a saved preset', () => {
  const storage = new Map();
  const printPresets = presetRuntime(storage);
  printPresets.localStorage.setItem = () => { throw new Error('blocked'); };
  assert.throws(() => printPresets.savePrintSheetPreset('card', cardPreset), /保存できません/);
  assert.equal(printPresets.readPrintSheetPreset('card'), null);
});


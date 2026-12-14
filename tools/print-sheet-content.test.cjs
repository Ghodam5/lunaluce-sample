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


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

test('a production correction changes only the edited line and keeps the assignment baseline', () => {
  const sameSku = { sku: 'SAME', quantity: 2, options: {'お名前': '試験 花子'} };
  const corrected = {...sameSku, production: {quantity:3,parts:[{kind:'name',text:'検証更新 花子'}]}};
  const other = {...sameSku, quantity:1, options:{'お名前':'試験 太郎'}};
  const order = {lines:[corrected,other]};
  assert.deepEqual(results(order.lines,'name'), ['検証更新 花子','検証更新 花子','検証更新 花子','試験 太郎']);
  const assignedBase = print.printSheetLines([order], {original:true});
  assert.deepEqual(Array.from(print.printSheetCopies(assignedBase,'name','quantity')), ['試験 花子','試験 花子','試験 太郎']);
});


function presetRuntime(mocks = {}) {
  const context = vm.createContext({ PRINT_FONT_FAMILIES: ['Yu Mincho'], AbortSignal, ...mocks });
  vm.runInContext(fs.readFileSync(require.resolve('../oms/js/56-label-sheet.js'), 'utf8'), context);
  return context;
}

const storedSettings = {
  paper: 'A5', family: 'Yu Mincho', field: 'name', copies: 'quantity', heading: 'ありがとうございます',
  values: { cols: 1, rows: 3, width: 91, height: 55, left: 15, top: 8, gapX: 4, gapY: 3, size: 11 }
};

test('old browser settings can be read for migration without changing either local entry', () => {
  const keys = [];
  const printPresets = presetRuntime({
    localStorage: { getItem(key) { keys.push(key); return key.endsWith(':card') ? JSON.stringify(storedSettings) : '{broken'; } }
  });
  assert.deepEqual(JSON.parse(JSON.stringify(printPresets.readBrowserPrintPreset('card'))), storedSettings);
  assert.equal(printPresets.readBrowserPrintPreset('seal'), null);
  assert.deepEqual(keys, ['luna-oms-print-sheet-v1:card', 'luna-oms-print-sheet-v1:seal']);
});

test('OMS save goes through a same-origin session and migration uses an empty revision', async () => {
  const calls = [];
  const printPresets = presetRuntime({ fetch: async (url, request) => {
    calls.push({ url, request });
    return {ok: true, json: async () => ({ok: true, presets: {
      seal: [],
      card: [
        {id:'previous', name:'A5 台紙', revision:'8d73588a-77b4-4876-92be-61b7854e750d', settings:storedSettings},
        {id:'249a052e-0b82-47df-9cd8-fdb89d79ca3e', name:'A4 台紙', revision:'0a012bc2-864f-4ae6-966d-07d19ac09d34', settings:{...storedSettings, paper:'A4'}}
      ]
    }, management: {seal:{preferred:null,archived:[]}, card:{preferred:'previous',archived:[]}} })};
  } });
  const settings = printPresets.validatePrintSheetPreset('card', {...storedSettings, orderNumbers:['fixture']});
  const result = await printPresets.requestPrintPresets({kind:'card', revision:null, settings});
  assert.equal(calls[0].url,'/work-api/print-presets?format=named');
  assert.equal(calls[0].request.credentials,'same-origin');
  assert.equal(calls[0].request.method,'POST');
  assert.equal(JSON.parse(calls[0].request.body).revision,null);
  assert.ok(!calls[0].request.body.includes('fixture'));
  assert.equal(result.card[0].settings.paper,'A5');
  assert.equal(result.card[1].settings.paper,'A4');
  assert.equal(result.management.card.preferred,'previous');
  assert.equal(result.management.card.archived.length,0);
  await printPresets.requestPrintPresets();
  assert.equal(calls[1].request.method,undefined);
});

test('a rejected server update does not return a successful preset', async () => {
  const printPresets = presetRuntime({ fetch: async () => ({
    ok:false, json:async () => ({ok:false, error:'別の画面で印刷設定が更新されました'})
  }) });
  await assert.rejects(printPresets.requestPrintPresets(), /別の画面で/);
  assert.throws(() => printPresets.validatePrintSheetPreset('card',{
    ...storedSettings, values:{...storedSettings.values, left:100}
  }), /用紙に収まる/);
});

test('the team selector reads the shared library and identifies read-only accounts', async () => {
  const calls = [];
  const printPresets = presetRuntime({ fetch: async (url, request) => {
    calls.push([url, request.credentials]);
    return {ok:true, json:async () => ({ok:true, scope:'team', writable:false,
      presets:{seal:[],card:[{id:'previous',name:'共通 A5',revision:'8d73588a-77b4-4876-92be-61b7854e750d',settings:storedSettings}]},
      management:{seal:{preferred:null,archived:[]},card:{preferred:'previous',archived:[],initialized:true}}})};
  }});
  const team = await printPresets.requestPrintPresets(null, 'team');
  assert.deepEqual(calls,[['/work-api/print-presets?format=named&scope=team','same-origin']]);
  assert.equal(team.writable,false);
  assert.equal(team.card[0].name,'共通 A5');
  assert.equal(team.management.card.preferred,'previous');
});


test('regression: a labelled contact field following a name is not printed', () => {
  const raw = 'お名前：TEST-NAME\n住所：DUMMY-ADDRESS\n電話番号：DUMMY-PHONE\n自由文：TEST-MESSAGE';
  assert.deepEqual(results([line(1,{'名入れのお名前':raw})]), ['TEST-NAME\nTEST-MESSAGE']);
});

function previewMock() {
  const classes = new Set(), events = [], calls = [];
  let button, main, status;
  const doc = {
    open() {
      button = {disabled:true,addEventListener(type,listener){this.click=listener;}};
      main = {removed:false,replaceChildren(){this.removed=true;}};
      status = {textContent:''}; classes.clear();
    }, write(html){calls.push(html);}, close(){},
    createElement(){return {};}, head:{appendChild(style){events.push(style.textContent);}},
    body:{classList:{add:v=>classes.add(v),remove:v=>classes.delete(v)}},
    querySelector(s){return s==='button'?button:s==='main'?main:status;},
    querySelectorAll(){return [];}, fonts:{ready:Promise.resolve()}
  };
  const win={document:doc,print(){events.push(classes.has('oms-print-authorized')?'authorized-print':'unprotected-print');}};
  return {win,events,calls,get button(){return button;},get main(){return main;},get status(){return status;},classes};
}
test('regression: revoked or failed live refresh disables output and removes stale preview', async () => {
  const mock = previewMock();
  print.printSheetPreview({html:'OLD'},mock.win,async()=>{throw Error('担当解除');});
  await Promise.resolve();
  await mock.button.click();
  assert.equal(mock.button.disabled,true);
  assert.equal(mock.main.removed,true);
  assert.match(mock.status.textContent,/担当解除/);
  assert.ok(!mock.events.includes('authorized-print'));
  assert.match(mock.events[0], /@media print.*oms-print-authorized/);
});
test('regression: changed preview requires another confirmation, then authorizes only that print', async () => {
  const mock=previewMock();
  let count=0;
  print.printSheetPreview({html:'OLD'},mock.win,async()=>++count===1?{html:'NEW'}:null);
  await Promise.resolve();
  await mock.button.click();
  await Promise.resolve();
  assert.deepEqual(mock.calls,['OLD','NEW']);
  assert.ok(!mock.events.includes('authorized-print'));
  await mock.button.click();
  assert.equal(mock.events.filter(v=>v==='authorized-print').length,1);
  assert.equal(mock.classes.size,0);
});
test('regression: concurrent refresh cannot trigger another print while pending', async () => {
  const mock=previewMock();
  let finish, count=0;
  print.printSheetPreview({html:'CURRENT'},mock.win,()=>{count++;return new Promise(r=>{finish=r;});});
  await Promise.resolve();
  const pending=mock.button.click();
  await mock.button.click();
  assert.equal(count,1);
  finish(null); await pending;
  assert.equal(mock.events.filter(v=>v==='authorized-print').length,1);
});
test('regression: staff fetches latest edit by line ID and rejects missing response', async () => {
  const order={id:'1',number:'910003',lines:[{id:'A',quantity:1},{id:'B',quantity:2}]};
  const edit={number:order.number,version:2,lineIds:['B','A'],changed:['A'],
    order:{lines:[{quantity:99,parts:[]},{quantity:3,parts:[{kind:'name',text:'NEW'}]}]}};
  let response=[edit], calls=0;
  const ctx=vm.createContext({state:{},workApi:async()=>{calls++;return {edits:response};}});
  vm.runInContext(fs.readFileSync(require.resolve('../oms/js/89-welcart-orders.js'),'utf8'),ctx);
  const result=await ctx.freshWelcartOrders([order]);
  assert.equal(result[0].lines[0].production.quantity,3);
  assert.equal(result[0].lines[1].production,undefined);
  assert.equal((await ctx.freshWelcartOrders([])).length,0);
  assert.equal(calls,1);
  response=[];
  await assert.rejects(ctx.freshWelcartOrders([order]),/最新の制作内容/);
});

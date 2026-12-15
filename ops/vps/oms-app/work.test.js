'use strict';
// oms-work の確かめ: 作業カード（住所・電話・メールを持たない）・工程の完了と取り消し・コメント・作業ログの検索・5年で消す・作業員にできないこと
// 使い方: node --test ops/vps/oms-app/work.test.js
const test = require('node:test'), a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), cp = require('node:child_process');
const W = require('./work.js');
const { randomUUID } = require('node:crypto');

function start(dir) {
  const port = 18900 + Math.floor(Math.random() * 300);
  fs.writeFileSync(path.join(dir, 'auth.json'), JSON.stringify({ users: [
    { name: 'tanaka', display: '田中', role: 'worker', createdAt: '2026-12-14T00:00:00Z' },
    { name: 'sato', display: '佐藤', role: 'worker' },
    { name: 'boss', display: '林', role: 'admin' }
  ] }));
  const p = cp.spawn(process.execPath, [path.join(__dirname, 'work.js')], { env: Object.assign({}, process.env, { WORK_PORT: String(port), AUTH_DIR: dir }), stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise(ok => p.stdout.once('data', () => ok({ p, url: 'http://127.0.0.1:' + port })));
}
function as(base, user, role) {
  const h = { 'content-type': 'application/json', 'x-oms-user': user, 'x-oms-role': role, 'x-forwarded-host': 'oms.test', origin: 'https://oms.test' };
  const go = async (method, p, b) => { const r = await fetch(base + '/work-api' + p, { method, headers: h, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
  return { get: p => go('GET', p), post: (p, b) => go('POST', p, b) };
}
const CARD = {
  id: 'RK-1-2026', productName: 'リングピロー「Étoile」', sku: 'LL-RP-014-BRS', qty: 1, coupleNames: 'Koji ♡ Rika', customerName: '山本 梨花',
  address: '大阪府大阪市中央区南船場2-4-12', phone: '090-1234-5678', email: 'x@example.com', postalCode: '542-0081',
  texts: [['お名前', 'Koji ♡ Rika'], ['電話番号', '090-1234-5678'], ['メール', 'x@example.com']],
  steps: [{ id: 'pick', label: 'ピッキング', note: 'そろえた' }, { id: 'laser', label: 'レーザー彫刻', note: '彫刻した' }]
};

test('あいまい検索: 全角半角・カナかな・空白記号・1文字ちがい', () => {
  a.equal(W.fold('ＬＬ－ＲＰ ０１４'), 'llrp014');
  a.equal(W.fold('タカハシ'), 'たかはし');
  a.ok(W.fuzzyMatch('高橋 拓也 LL-WB-001-GLD', 'll wb001'));
  a.ok(W.fuzzyMatch('Takuya & Misaki', 'misaki takuya'));
  a.ok(W.fuzzyMatch('ウェルカムボード', 'うぇるかむ'));
  a.ok(W.fuzzyMatch('Takuya & Misaki', 'misaky'), '1文字ちがい');
  a.ok(!W.fuzzyMatch('Takuya & Misaki', 'mai'));
  a.ok(!W.fuzzyMatch('Takuya', 'koji'));
});

test('作業カードは決めた項目だけ残し、住所・電話・メールは捨てる', () => {
  const c = W.cleanCard(CARD);
  const s = JSON.stringify(c);
  a.ok(!s.includes('南船場') && !s.includes('090-1234') && !s.includes('example.com') && !s.includes('542-0081'), s);
  a.equal(c.texts.length, 1);
  a.equal(c.steps.length, 2);
  a.throws(() => W.cleanCard({ id: '../x', steps: CARD.steps }), /注文番号/);
});

test('工程を終える・取り消す・コメント・ログ検索・作業員にできないこと', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oms-work-'));
  const s = await start(dir);
  try {
    const boss = as(s.url, 'boss', 'admin'), w = as(s.url, 'tanaka', 'staff');
    const restricted = as(s.url, 'tanaka', 'worker');
    a.equal((await fetch(s.url + '/work-api/me')).status, 401, '名前の見出しがなければ断る');
    a.equal((await restricted.post('/card', { card: CARD })).status, 403, '作業員はカードを作れない');
    a.equal((await w.post('/step', { id: CARD.id, step: 'pick', done: true })).status, 404, 'カードが無いうちは工程を押せない');
    const made = await boss.post('/card', { card: CARD });
    a.equal(made.status, 200);
    const r1 = await w.post('/step', { id: CARD.id, step: 'pick', done: true, comment: '部品OK' });
    a.equal(r1.status, 200);
    a.equal(r1.body.state.steps.pick.display, '田中');
    a.equal((await w.post('/step', { id: CARD.id, step: 'nope', done: true })).status, 400);
    await w.post('/step', { id: CARD.id, step: 'pick', done: false });
    await w.post('/comment', { id: CARD.id, step: 'laser', text: '彫刻機の調子が悪い' });
    a.equal((await restricted.post('/status', { id: CARD.id, from: 'a', to: 'b' })).status, 403);
    await boss.post('/status', { id: CARD.id, from: '名入れ確認中', to: '製造・レーザー加工' });

    const view = await w.get('/order?id=' + CARD.id);
    a.equal(view.body.log.length, 5, 'カード作成・完了・取り消し・コメント・段階');
    a.deepEqual(view.body.log.map(e => e.action), ['status', 'comment', 'step-undo', 'step-done', 'card']);
    a.ok(!view.body.state.steps.pick);

    const byWorker = await boss.get('/log?user=' + encodeURIComponent('田中'));
    a.equal(byWorker.body.entries.length, 3);
    a.equal((await boss.get('/log?q=' + encodeURIComponent('ちょうし'))).body.entries.length, 0, '漢字の読みまでは拾わない');
    a.equal((await boss.get('/log?q=' + encodeURIComponent('調子 レーザー'))).body.entries.length, 1);
    a.equal((await boss.get('/log?customer=' + encodeURIComponent('やまもと'))).body.entries.length, 0);
    a.equal((await boss.get('/log?customer=' + encodeURIComponent('山本'))).body.entries.length, 5);
    a.equal((await boss.get('/log?sku=llrp014')).body.entries.length, 5);
    a.equal((await boss.get('/log?couple=rika')).body.entries.length, 5);
    a.equal((await boss.get('/log?step=laser')).body.entries.length, 1);
    a.equal((await boss.get('/log?from=2000-01-01&to=2000-12-31')).body.entries.length, 0);
    a.equal((await boss.get('/suggest?q=' + encodeURIComponent('エトワール'))).body.items.length, 0);
    a.equal((await boss.get('/suggest?q=etoile')).body.items[0].id, CARD.id, 'é も e で拾う');
    const st = (await boss.get('/states')).body.states[CARD.id];
    a.deepEqual([st.done, st.total], [0, 2]);

    // 保存した中身に住所・電話・メールが無い
    const all = fs.readdirSync(path.join(dir, 'work', 'log')).map(f => fs.readFileSync(path.join(dir, 'work', 'log', f), 'utf8')).join('') + fs.readFileSync(path.join(dir, 'work', 'cards.json'), 'utf8');
    a.ok(!/南船場|090-1234|example\.com/.test(all));
  } finally { s.p.kill(); }
});

test('管理者から指定した作業員へ印刷に必要な情報だけを期限付きで渡す', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oms-print-queue-'));
  const s = await start(dir);
  try {
    const admin = as(s.url, 'boss', 'admin');
    const worker = as(s.url, 'tanaka', 'worker');
    const other = as(s.url, 'sato', 'worker');
    const endpoint = '/print-queue';
    const orders = [{number:'00001004', address:'共有しない住所', lines:[
      {quantity:2, phone:'共有しない電話', parts:[{kind:'name', text:'試験 花子', delivery:'共有しない配送情報'}]},
      {quantity:1, parts:[{kind:'name', text:'試験 太郎'}]}
    ]}];
    a.equal((await fetch(s.url + '/work-api' + endpoint)).status, 401);
    a.equal((await worker.post(endpoint,{worker:'sato',orders})).status,403);
    a.equal((await admin.post(endpoint,{worker:'boss',orders})).status,400);
    a.equal((await admin.post(endpoint,{worker:'tanaka',orders:[...orders,...orders]})).status,400);
    a.equal((await admin.post(endpoint,{worker:'tanaka',orders})).body.count,1);
    a.equal((await other.get(endpoint)).status,403);
    a.equal((await worker.get(endpoint)).status,403);
  } finally { s.p.kill(); }
});

test('Welcartの印刷担当は注文ごとに保持し、再割当と解除で元の作業員には出さない', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oms-print-assigned-'));
  let s = await start(dir);
  const order = (number, text) => ({number, lineIds:['1'], address:'住所を渡さない', lines:[
    {quantity:2,phone:'電話を渡さない',parts:[{kind:'name',text}]}
  ]});
  const route = '/print-assignments';
  const a1 = order('00001009','試験 A');
  const a2 = order('00001004','試験 B');
  const selected = orders => route + '?orders=' + orders.map(item => item.number).join(',');
  try {
    const owner = as(s.url,'boss','admin');
    let worker = as(s.url,'tanaka','worker');
    const other = as(s.url,'sato','worker');
    const expected = async orders => (await owner.get(selected(orders))).body.assignments;
    const assign = async (worker,orders) => owner.post(route,{action:'assign',worker,orders,expected:await expected(orders)});
    a.equal((await fetch(s.url+'/work-api'+route)).status,401);
    a.equal((await worker.post(route,{action:'assign',worker:'tanaka'})).status,403);
    a.deepEqual((await worker.get(route)).body.orders,[]);
    a.equal((await owner.post('/print-queue',{worker:'tanaka',orders:[a1]})).status,200);
    const first = {action:'assign',worker:'tanaka',orders:[a1],expected:await expected([a1])};
    a.equal((await owner.post(route,first)).status,200);
    a.equal((await owner.post(route,first)).status,200,'同じ割当の再送で重複しない');
    a.equal((await assign('tanaka',[a2])).status,200);
    a.deepEqual((await worker.get(route)).body.orders.map(item=>item.number),[a1.number,a2.number]);
    a.equal((await worker.get(route)).body.orders[0].lines[0].parts[0].text,'試験 A');
    a.doesNotMatch(JSON.stringify((await worker.get(route)).body), /住所|電話|address|phone/);
    a.deepEqual((await other.get(route)).body.orders,[]);
    a.equal((await worker.get('/print-queue')).status,403);
    a.equal((await assign('sato',[a1])).status,200);
    a.equal((await owner.post(route,first)).status,409,'古い管理画面からの再割当を止める');
    a.deepEqual((await worker.get(route)).body.orders.map(item=>item.number),[a2.number]);
    a.deepEqual((await other.get(route)).body.orders.map(item=>item.number),[a1.number]);
    a.equal((await owner.post(route,{action:'release',expected:await expected([a1])})).status,200);
    a.deepEqual((await other.get(route)).body.orders,[]);
    a.equal((await worker.get('/print-queue')).status,403,'解除後も以前の1時間共有は復活しない');
    s.p.kill();
    s = await start(dir);
    worker = as(s.url,'tanaka','worker');
    a.deepEqual((await worker.get(route)).body.orders.map(item=>item.number),[a2.number],'サービス再起動後も割当を保持');
    const file = path.join(dir,'auth.json');
    const auth = JSON.parse(fs.readFileSync(file,'utf8'));
    auth.users.find(user=>user.name==='tanaka').createdAt='2026-12-15T00:00:00Z';
    fs.writeFileSync(file,JSON.stringify(auth));
    a.deepEqual((await worker.get(route)).body.orders,[],'同じ名前で再作成したアカウントへは引き継がない');
  } finally { s.p.kill(); }
});

test('OMSの明細修正は担当を変えずに作業員の印刷へ反映し、原本へ戻せる', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oms-print-edits-'));
  let s = await start(dir);
  const number = '00001004';
  const assignments = '/print-assignments';
  const endpoint = '/print-order-edits';
  const original = [
    {quantity:2,parts:[{kind:'name',text:'試験 花子'}]},
    {quantity:1,parts:[{kind:'name',text:'試験 太郎'}]}
  ];
  const modified = [
    {id:'12',quantity:3,parts:[{kind:'name',text:'検証更新 花子'}],address:'入れない住所'},
    {id:'19',...original[1]}
  ];
  try {
    const admin = as(s.url,'boss','admin');
    let worker = as(s.url,'tanaka','worker');
    const other = as(s.url,'sato','worker');
    const metadata = assignments + '?orders=' + number;
    a.equal((await admin.post(assignments,{action:'assign',worker:'tanaka',expected:[{number,revision:null}],orders:[{number,lineIds:['12','19'],lines:original}]})).status,200);
    const assigned = (await admin.get(metadata)).body.assignments;
    const draft = {number,action:'save',version:0,lines:modified,changed:['12']};
    a.equal((await worker.get(endpoint+'?orders='+number)).status,403);
    a.equal((await worker.post(endpoint,draft)).status,403);
    a.equal((await admin.post(endpoint,{...draft,changed:['13']})).status,400);
    const edit = (await admin.post(endpoint,draft)).body.edit;
    a.equal(edit.version,1);
    a.deepEqual(edit.lineIds,['12','19']);
    a.deepEqual(edit.changed,['12']);
    a.doesNotMatch(JSON.stringify(edit), /入れない住所|address/);
    const printed = (await worker.get(assignments)).body.orders[0];
    a.deepEqual(printed.lines,[
      {quantity:3,parts:[{kind:'name',text:'検証更新 花子'}]},original[1]
    ]);
    a.deepEqual((await other.get(assignments)).body.orders,[]);
    a.deepEqual((await admin.get(metadata)).body.assignments,assigned);
    a.equal((await admin.post(endpoint,{number,action:'reset',version:0})).status,409);
    s.p.kill();
    s = await start(dir);
    const reopened = as(s.url,'boss','admin');
    worker = as(s.url,'tanaka','worker');
    a.deepEqual((await worker.get(assignments)).body.orders[0],printed);
    a.equal((await reopened.post(endpoint,{number,action:'reset',version:1})).body.edit.version,2);
    a.deepEqual((await worker.get(assignments)).body.orders[0].lines,original);
    a.deepEqual((await reopened.get(metadata)).body.assignments,assigned);
  } finally { s.p.kill(); }
});

test('5年より古い月の作業ログを消す', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oms-work-prune-'));
  const log = path.join(dir, 'work', 'log');
  fs.mkdirSync(log, { recursive: true });
  for (const m of ['2021-10', '2021-11', '2021-12', '2026-11']) fs.writeFileSync(path.join(log, m + '.jsonl'), '{}\n');
  const env = process.env.AUTH_DIR;
  process.env.AUTH_DIR = dir;
  delete require.cache[require.resolve('./work.js')];
  const W2 = require('./work.js');
  const gone = W2.prune(Date.parse('2026-11-23T00:00:00Z'));
  process.env.AUTH_DIR = env;
  a.deepEqual(gone.sort(), ['2021-10.jsonl']);
  a.deepEqual(fs.readdirSync(log).sort(), ['2021-11.jsonl', '2021-12.jsonl', '2026-11.jsonl']);
});

test('印刷設定はログインごとに保存し、同時上書きを止め、再起動後も復元する', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oms-presets-'));
  let s = await start(dir);
  const preset = { paper: 'A4', family: 'sans', field: 'combined', copies: 'quantity', heading: '',
    values: { cols: 5, rows: 10, width: 36, height: 25, left: 7, top: 10, gapX: 4, gapY: 3, size: 10 } };
  try {
    const owner = as(s.url, 'boss', 'admin');
    const other = as(s.url, 'tanaka', 'worker');
    const endpoint = '/print-presets';
    a.equal((await fetch(s.url + '/work-api' + endpoint)).status, 401);
    a.equal((await fetch(s.url + '/work-api' + endpoint, {
      method: 'POST', body: JSON.stringify({kind:'seal', revision:null, settings:preset}),
      headers: {'content-type':'application/json', origin:'https://other.test', 'x-forwarded-host':'oms.test',
        'x-oms-user':'boss', 'x-oms-role':'admin'}
    })).status, 415);
    a.deepEqual((await owner.get(endpoint)).body.presets, {});
    const saved = await owner.post(endpoint, { kind:'seal', revision:null, settings:{...preset, orderId:'fixture-order'} });
    a.equal(saved.status, 200);
    a.deepEqual(saved.body.presets.seal.settings, preset);
    a.deepEqual((await other.get(endpoint)).body.presets, {});
    a.equal((await owner.post(endpoint, { kind:'seal', revision:null, settings:preset })).status, 200);
    a.equal((await owner.post(endpoint, { kind:'seal', revision:null, settings:{...preset, field:'name'} })).status, 409);
    a.equal((await owner.post(endpoint, { kind:'seal', revision:saved.body.presets.seal.revision,
      settings:{...preset, values:{...preset.values, left:90}} })).status, 400);
    const card = { ...preset, paper:'A5', family:'serif', field:'name', heading:'ありがとう',
      values:{cols:1, rows:3, width:91, height:55, left:15, top:8, gapX:4, gapY:3, size:11} };
    a.equal((await owner.post(endpoint, { kind:'card', revision:null, settings:card })).status, 200);
    a.deepEqual((await owner.get(endpoint)).body.presets.seal.settings, preset);
    const named = endpoint + '?format=named';
    const inherited = (await owner.get(named)).body.presets;
    a.deepEqual(inherited.seal[0], { id:'previous', name:'A4・5列×10行（引き継ぎ）',
      revision:saved.body.presets.seal.revision, settings:preset });
    a.deepEqual(inherited.card[0].settings, card);
    const secondSeal = { id:randomUUID(), kind:'seal', name:'  A5 台紙  ', revision:null,
      settings:{...preset, paper:'A5', values:{...preset.values, cols:3, rows:7}} };
    const secondCard = { id:randomUUID(), kind:'card', name:'A4 台紙', revision:null,
      settings:{...card, paper:'A4', values:{...card.values, cols:2, rows:2}} };
    const writes = await Promise.all([owner.post(named, secondSeal), owner.post(named, secondCard)]);
    a.deepEqual(writes.map(response => response.status), [200, 200]);
    a.equal((await owner.post(named, secondSeal)).body.presets.seal.length, 2, '同じ送信を再実行しても増やさない');
    a.equal((await owner.post(named, {...secondSeal, id:randomUUID(), name:'Ａ５ 台紙'})).status, 409);
    a.equal((await owner.post(named, {...secondSeal, id:randomUUID(), name:'別の保存', requireEmpty:true})).status, 409);
    a.deepEqual((await other.get(named)).body.presets, { seal:[], card:[] });
    const beforeEdit = (await owner.get(named)).body.presets.seal[1];
    const change = {...secondSeal, revision:beforeEdit.revision, settings:{...secondSeal.settings, field:'name'} };
    a.equal((await owner.post(named, change)).status, 200);
    a.equal((await owner.post(named, {...change, settings:secondSeal.settings})).status, 409);
    a.deepEqual((await owner.get(named)).body.presets.seal[0], inherited.seal[0]);
    const oldChange = { kind:'seal', revision:saved.body.presets.seal.revision, settings:{...preset, family:'serif'} };
    a.equal((await owner.post(endpoint, oldChange)).status, 200);
    a.equal((await owner.get(named)).body.presets.seal[1].settings.field, 'name', '古い画面で更新しても追加の設定は残る');
    let current = (await owner.get(named)).body;
    const seal = current.presets.seal[1];
    const cardAddition = current.presets.card[1];
    const command = (kind, record, action, extra = {}) =>
      owner.post(named, { kind, id:record.id, revision:record.revision, action, ...extra });
    a.equal((await command('seal', seal, 'rename', {name:current.presets.seal[0].name})).status, 409);
    const renamed = (await command('seal', seal, 'rename', {name:'A5 よく使う台紙'})).body.presets.seal[1];
    a.equal(renamed.name, 'A5 よく使う台紙');
    a.deepEqual(renamed.settings, seal.settings);
    a.equal((await command('seal', seal, 'archive')).status, 409, '古い版で削除しない');
    a.equal((await command('seal', renamed, 'prefer', {expectedPreferred:null})).body.management.seal.preferred, seal.id);
    a.equal((await command('card', cardAddition, 'prefer', {expectedPreferred:null})).body.management.card.preferred, cardAddition.id);
    a.equal((await command('seal', current.presets.seal[0], 'prefer', {expectedPreferred:null})).status, 409);
    const removed = (await command('seal', renamed, 'archive')).body;
    a.equal(removed.presets.seal.length, 1);
    a.equal(removed.management.seal.preferred, null);
    a.equal(removed.management.card.preferred, cardAddition.id);
    a.equal(removed.management.seal.archived[0].id, seal.id);
    a.equal((await command('seal', renamed, 'archive')).status, 200);
    a.equal((await owner.post(named, { ...secondSeal, name:'古い再送' })).status, 409);
    const restored = (await command('seal', removed.management.seal.archived[0], 'restore')).body;
    a.equal(restored.management.seal.archived.length, 0);
    a.equal(restored.presets.seal[1].name, renamed.name);
    a.deepEqual(restored.presets.seal[1].settings, renamed.settings);
    a.equal((await command('seal', restored.presets.seal[1], 'prefer', {expectedPreferred:null})).status, 200);
    const deletedPrimary = (await command('card', current.presets.card[0], 'archive')).body;
    a.deepEqual(deletedPrimary.presets.card.map(record => record.id), [cardAddition.id]);
    a.deepEqual((await owner.get(endpoint)).body.presets.card.settings, secondCard.settings);
    const deletedLast = (await command('card', cardAddition, 'archive')).body;
    a.equal(deletedLast.presets.card.length, 0);
    a.equal(deletedLast.management.card.archived.length, 2);
    a.equal((await owner.get(endpoint)).body.presets.card, undefined);
    for (const record of deletedLast.management.card.archived.slice().reverse()) {
      a.equal((await command('card', record, 'restore')).status, 200);
    }
    a.equal((await command('card', (await owner.get(named)).body.presets.card[1], 'prefer', {expectedPreferred:null})).status, 200);
    a.equal((await other.get(named)).body.management.seal.preferred, null);
    const team = named + '&scope=team';
    a.equal((await fetch(s.url + '/work-api' + team)).status, 401);
    const importSeal = {kind:'seal', revision:null, action:'import'};
    a.equal((await other.post(team, importSeal)).status, 403);
    a.equal((await owner.post(team, importSeal)).status, 200);
    a.equal((await owner.post(team, {...importSeal,kind:'card'})).status, 200);
    const publicView = (await other.get(team)).body;
    a.equal(publicView.scope,'team');
    a.equal(publicView.writable,false);
    a.equal(publicView.management.seal.preferred,seal.id);
    a.equal(publicView.management.card.preferred,cardAddition.id);
    a.equal(publicView.presets.seal[1].name,renamed.name);
    a.deepEqual(publicView.presets.card[1].settings,secondCard.settings);
    a.deepEqual((await other.get(named)).body.presets, {seal:[],card:[]},'担当者の自分用設定は空のまま');
    const teamRename = {kind:'seal',action:'rename',id:seal.id,revision:publicView.presets.seal[1].revision,
      name:'チームの A5 台紙'};
    a.equal((await other.post(team, teamRename)).status,403);
    a.equal((await owner.post(team, teamRename)).status,200);
    a.equal((await owner.post(team, importSeal)).body.presets.seal[1].name,teamRename.name,'再送で共有設定を上書きしない');
    a.equal((await owner.get(named)).body.presets.seal[1].name,renamed.name,'個人設定と共通設定は独立');
    const teamCard = publicView.presets.card[0];
    const removedTeamCard = (await owner.post(team,{kind:'card',action:'archive',id:teamCard.id,revision:teamCard.revision})).body;
    a.equal(removedTeamCard.management.card.archived.length,1);
    a.equal((await other.get(team)).body.management.card.archived.length,0);
    const archivedTeamCard = removedTeamCard.management.card.archived[0];
    a.equal((await owner.post(team,{kind:'card',action:'restore',id:archivedTeamCard.id,revision:archivedTeamCard.revision})).status,200);
    s.p.kill();
    s = await start(dir);
    const reopened = await as(s.url, 'boss', 'admin').get(endpoint);
    a.deepEqual(reopened.body.presets.card.settings, card);
    a.deepEqual(reopened.body.presets.seal.settings, oldChange.settings);
    const reopenedNamed = (await as(s.url, 'boss', 'admin').get(named)).body;
    a.deepEqual(reopenedNamed.presets.card.map(record => record.settings), [card, secondCard.settings]);
    a.deepEqual(reopenedNamed.presets.seal.map(record => record.settings), [oldChange.settings, change.settings]);
    a.equal(reopenedNamed.management.seal.preferred, seal.id);
    a.equal(reopenedNamed.management.card.preferred, cardAddition.id);
    const reopenedTeam = (await as(s.url, 'tanaka', 'worker').get(team)).body;
    a.equal(reopenedTeam.presets.seal[1].name, teamRename.name);
    a.equal(reopenedTeam.management.seal.preferred, seal.id);
    a.equal(reopenedTeam.management.card.preferred, cardAddition.id);
  } finally {
    s.p.kill();
  }
});

test('回帰: 明細IDで修正を適用し未修正明細は担当登録時の原本を維持する', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oms-merge-regression-'));
  const s = await start(dir);
  const route = '/print-assignments', number = '910001';
  const line = (text, quantity = 1) => ({quantity, parts:[{kind:'name',text}]});
  const original = [line('TEST-A'), line('TEST-B',2)];
  const admin = as(s.url, 'boss', 'admin'), worker = as(s.url, 'tanaka', 'worker');
  const other = as(s.url,'sato','worker');
  try {
    a.equal((await admin.post(route,{action:'assign',worker:'tanaka',
      expected:[{number,revision:null}],orders:[{number,lineIds:['id-A','id-B'],lines:original}]})).status,200);
    // reversed order, and deliberately outdated text on the unchanged row
    a.equal((await admin.post('/print-order-edits',{number,action:'save',version:0,changed:['id-A'],
      lines:[{id:'id-B',...line('STALE-B',99)}, {id:'id-A',...line('NEW-A',3)}]})).status,200);
    a.deepEqual((await worker.get(route)).body.orders[0].lines,[line('NEW-A',3),original[1]]);
    a.deepEqual((await other.get(route+'?orders='+number)).body.orders,[]);
    a.equal((await worker.get('/print-order-edits?orders='+number)).status,403);
    // Legacy assignment (persisted before the patch): block ambiguous edited rows.
    const f = path.join(dir,'work','print-assignments.json');
    const saved = JSON.parse(fs.readFileSync(f,'utf8'));
    delete saved[number].lineIds;
    fs.writeFileSync(f,JSON.stringify(saved));
    const blocked = await worker.get(route);
    a.deepEqual(blocked.body.orders,[]);
    a.equal(blocked.body.blocked,1);
    const expected = (await admin.get(route+'?orders='+number)).body.assignments;
    a.equal(expected[0].needsRefresh,true);
    a.equal((await admin.post(route,{action:'assign',worker:'tanaka',expected,
      orders:[{number,lineIds:['id-A','id-B'],lines:original}]})).status,200);
    a.deepEqual((await worker.get(route)).body.orders[0].lines,[line('NEW-A',3),original[1]]);
    const revised = (await admin.get(route+'?orders='+number)).body.assignments;
    a.equal((await admin.post(route,{action:'release',expected:revised})).status,200);
    a.deepEqual((await worker.get(route)).body.orders,[]);
  } finally { s.p.kill(); }
});

test('回帰: 明示的な連絡先ラベルを含む制作テキストは共有・修正に保存しない', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'oms-contact-regression-'));
  const s = await start(dir);
  try {
    const admin = as(s.url,'boss','admin'), worker = as(s.url,'tanaka','worker');
    const number = '910002', route = '/print-assignments';
    const bad = {quantity:1,parts:[{kind:'message',text:'TEST\n電話番号：DUMMY-PHONE'}]};
    a.equal((await admin.post(route,{action:'assign',worker:'tanaka',
      expected:[{number,revision:null}],orders:[{number,lineIds:['1'],lines:[bad]}]})).status,400);
    a.equal((await admin.post('/print-order-edits',{number,action:'save',version:0,
      changed:['1'],lines:[{id:'1',...bad}]})).status,400);
    a.deepEqual((await worker.get(route)).body.orders,[]);
  } finally { s.p.kill(); }
});

test('QRの担当割当・再割当・解除・アカウント再作成は検索、工程、コメントも制限する', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'oms-qr-assigned-'));
  let s = await start(dir);
  try {
    let admin = as(s.url,'boss','admin'), worker = as(s.url,'tanaka','worker'), other = as(s.url,'sato','worker');
    const card = {id:'TEST-NATIVE',productName:'TEST-A',customerName:'TEST-CUSTOMER',
      warning:'電話番号：090-1234-5678',steps:[{id:'pick',label:'TEST'}]};
    const unrelated = {...card,id:'TEST-OTHER',productName:'TEST-B', customerName:'TEST-OTHER-CUSTOMER'};
    const encoded = encodeURIComponent(card.id), path1 = '/order?id='+encoded;
    const step = {id:card.id,step:'pick',done:true};
    a.equal((await admin.post('/card',{card})).status,200);
    a.equal((await admin.post('/card',{card:unrelated})).status,200);
    a.equal((await worker.get(path1)).status,403);
    a.equal((await worker.post('/step',step)).status,403);
    a.equal((await worker.post('/comment',{id:card.id,text:'TEST'})).status,403);
    a.deepEqual((await worker.get('/log')).body.entries,[]);
    a.deepEqual((await worker.get('/suggest?q=TEST')).body.items,[]);
    a.deepEqual((await worker.get('/states')).body.states,{});
    a.equal((await worker.get('/print-queue')).status,403);
    const route='/qr-assignments';
    a.deepEqual((await worker.get(route)).body.ids,[]);
    const expected=async ()=>(await admin.get(route+'?ids='+encoded)).body.assignments;
    let rev=await expected();
    a.equal((await worker.post(route,{action:'assign',worker:'tanaka',expected:rev})).status,403);
    a.equal((await admin.post(route,{action:'assign',worker:'tanaka',expected:rev})).status,200);
    a.equal((await admin.post(route,{action:'assign',worker:'sato',expected:rev})).status,409);
    a.deepEqual((await worker.get(route)).body.ids,[card.id]);
    a.equal((await worker.get(path1)).status,200);
    a.doesNotMatch(JSON.stringify((await worker.get(path1)).body),/090-1234/);
    a.equal((await other.get(path1)).status,403);
    a.equal((await worker.get('/order?id='+unrelated.id)).status,403);
    a.deepEqual((await worker.get('/suggest?q=TEST')).body.items.map(x=>x.id),[card.id]);
    a.equal((await worker.post('/step',step)).status,200);
    a.equal((await worker.post('/comment',{id:card.id,text:'作業完了'})).status,200);
    a.equal((await worker.post('/comment',{id:card.id,text:'メール：x@example.com'})).status,400);
    a.ok((await worker.get('/log')).body.entries.every(e=>e.order===card.id));
    a.deepEqual(Object.keys((await worker.get('/states')).body.states),[card.id]);
    await admin.post('/qr-assignments',{action:'assign',worker:'sato',expected:await expected()});
    a.equal((await worker.get(path1)).status,403);
    a.equal((await worker.post('/step',{...step,done:false})).status,403);
    a.equal((await other.get(path1)).status,200);
    a.deepEqual((await worker.get('/log')).body.entries,[]);
    a.deepEqual((await worker.get('/states')).body.states,{});
    a.deepEqual((await worker.get('/suggest?q=TEST')).body.items,[]);
    a.equal((await admin.post(route,{action:'release',expected:await expected()})).status,200);
    a.equal((await other.get(path1)).status,403);
    a.equal((await admin.post(route,{action:'assign',worker:'tanaka',expected:await expected()})).status,200);
    s.p.kill(); s=await start(dir);
    worker=as(s.url,'tanaka','worker');
    a.equal((await worker.get(path1)).status,200,'再起動後も担当保持');
    const f=path.join(dir,'auth.json'), data=JSON.parse(fs.readFileSync(f));
    data.users.find(u=>u.name==='tanaka').createdAt='2026-12-15T00:00:00Z';
    fs.writeFileSync(f,JSON.stringify(data));
    a.equal((await worker.get(path1)).status,403,'同名で再作成したアカウントに引き継がない');
    a.equal((await worker.get('/print-assignments')).status,200);
  } finally { s.p.kill(); fs.rmSync(dir,{recursive:true,force:true}); }
});

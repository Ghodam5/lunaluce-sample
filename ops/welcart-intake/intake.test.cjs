'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {makeServer, normalize, save, listOrders, listShipments, listHolds,
  orderDetail, applyCorrection} = require('./intake.cjs');

const token = 'a'.repeat(64);
const delivery = {date: '2026-12-27', time: '16時〜18時'};
const shipment = {postalCode: '100-0001', name: '検証 宛先', address: '東京都試験町', building: '試験棟', phone: '000-0000-0000'};
const order = {
  version: 1, source: 'methodic-ivory-capybara-47.hostingersite.com',
  orderId: '987650', displayNumber: '00987650', placedAt: '2026-01-02T00:00:00.000Z',
  currency: 'JPY', amount: '540.00',
  lines: [
    {id: '7', productId: '14', productCode: 'test-item', sku: 'test-sku',
      name: '検証品', quantity: 1, unitPrice: '270.00', options: {'名入れのお名前': ' 名入れ・𠮷田\n'}},
    {id: '8', productId: '14', productCode: 'test-item', sku: 'test-sku',
      name: '検証品', quantity: 1, unitPrice: '270.00', options: {'名入れのお名前': '別の名前'}}
  ]
};

test('HTTPSゲートの転送先は認証と受注形式を検証し、原文を保持する', async t => {
  let received;
  const server = makeServer(token, async data => { received = data; return 'created'; });
  t.after(() => server.close());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/welcart-intake/v1/orders';
  const send = (body, key) => fetch(url, {method: 'POST',
    headers: {'content-type': 'application/json', authorization: 'Bearer ' + key},
    body: JSON.stringify(body)});
  assert.equal((await send(order, 'bad')).status, 401);
  assert.equal((await send({...order, source: 'renewal-test.luna-luce.info'}, token)).status, 400);
  assert.equal((await send({...order, lines: [order.lines[0], order.lines[0]]}, token)).status, 400);
  assert.equal((await send({...order, delivery: {...delivery, date: '2026-02-30'}}, token)).status, 400);
  assert.equal((await send({...order, delivery, shipment}, token)).status, 201);
  assert.equal(received.displayNumber, '00987650');
  assert.deepEqual(received.lines, order.lines);
  assert.deepEqual(received.delivery, delivery);
  assert.deepEqual(received.shipment, shipment);
  assert.equal(normalize(order).delivery, undefined);
  assert.equal(normalize({...order, delivery: {date: null, time: null}}).delivery, undefined);
  assert.deepEqual(normalize({...order, delivery: {time: delivery.time}}).delivery, {date: null, time: delivery.time});
});

test('MySQLで同時再送・変更の競合・明細失敗時のロールバックを検査', {skip: !process.env.OMS_TEST_MYSQL}, async t => {
  const mysql = require('mysql2/promise');
  const url = new URL(process.env.OMS_TEST_MYSQL);
  assert.match(url.pathname, /^\/oms_intake_test_[a-z0-9_]+$/);
  const pool = mysql.createPool(process.env.OMS_TEST_MYSQL);
  t.after(() => pool.end());
  const [sizes] = await pool.query('SELECT COUNT(*) AS n FROM orders');
  assert.equal(sizes[0].n, 0);
  const data = normalize(order);
  const answers = await Promise.all([save(pool, data), save(pool, data)]);
  assert.deepEqual(answers.sort(), ['created', 'duplicate']);
  assert.equal((await listOrders(pool))[0].delivery, null);
  const withDelivery = normalize({...order, delivery, shipment});
  assert.equal(await save(pool, {...withDelivery, amount: '541.00'}), 'conflict');
  assert.equal((await listOrders(pool))[0].delivery, null);
  assert.deepEqual(await Promise.all([save(pool, withDelivery), save(pool, withDelivery)]), ['duplicate', 'duplicate']);
  assert.equal(await save(pool, data), 'duplicate');
  assert.equal(await save(pool, {...data, amount: '541.00'}), 'conflict');
  assert.equal(await save(pool, {...withDelivery, delivery: {...delivery, time: '18時〜20時'}}), 'conflict');
  assert.equal(await save(pool, {...withDelivery, shipment: {...shipment, address: '変更した住所'}}), 'conflict');
  const [items] = await pool.query('SELECT source_sku, quantity, options FROM order_items ORDER BY source_line_id');
  assert.deepEqual(items.map(row => [row.source_sku, row.quantity, row.options['名入れのお名前']]),
    order.lines.map(line => [line.sku, line.quantity, line.options['名入れのお名前']]));
  await assert.rejects(save(pool, {...withDelivery, orderId: '987651', lines: [data.lines[0], {...data.lines[1], quantity: 0}]}));
  const [orders] = await pool.query('SELECT channel_order_id, amount FROM orders');
  assert.deepEqual(orders, [{channel_order_id: '987650', amount: '540.00'}]);
  const listing = await listOrders(pool);
  assert.equal(listing.length, 1);
  assert.equal(listing[0].number, order.displayNumber);
  assert.deepEqual(listing[0].delivery, delivery);
  assert.equal(listing[0].shipment, undefined);
  const [[shippingRow]] = await pool.query('SELECT destination FROM welcart_order_shipment');
  assert.deepEqual(shippingRow.destination, shipment);
  assert.deepEqual(listing[0].lines.map(line => [line.sku, line.quantity, line.personalization]),
    order.lines.map(line => [line.sku, line.quantity, line.options['名入れのお名前']]));
  assert.equal(await save(pool, {...withDelivery, orderId: '987652', displayNumber: '00987652'}), 'created');
  assert.deepEqual((await listOrders(pool))[0].delivery, delivery);
});

test('OMSの既存ログインで認可された利用者にだけ受注原文を返す', async t => {
  const stored = [{id: '1002', number: '00001002', lines: [
    {sku: 'test-sku', name: '検証品', quantity: 1, personalization: '試験・𠮷田'}
  ]}];
  let queries = 0;
  const server = makeServer(token, async () => 'created', async () => {
    queries++;
    return stored;
  }, async cookie => cookie === 'oms_s=test-staff', async ids => ids.map(id => ({id, destination: shipment})));
  t.after(() => server.close());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/welcart-intake/v1/orders';
  assert.equal((await fetch(url)).status, 403);
  assert.equal((await fetch(url, {headers: {cookie: 'oms_s=test-worker'}})).status, 403);
  assert.equal(queries, 0);
  const answer = await fetch(url, {headers: {cookie: 'oms_s=test-staff'}});
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await answer.json(), {result: 'ok', orders: stored});
  const shippingUrl = url + '?shipping=1002';
  assert.equal((await fetch(shippingUrl)).status, 403);
  assert.equal((await fetch(shippingUrl, {headers: {cookie: 'oms_s=test-worker'}})).status, 403);
  const staff = {headers: {cookie: 'oms_s=test-staff'}};
  assert.equal((await fetch(url + '?shipping=1002,bad', staff)).status, 400);
  assert.deepEqual(await (await fetch(shippingUrl, staff)).json(), {result: 'ok', shipments: [{id: '1002', destination: shipment}]});
  assert.equal(queries, 1);
});

test('取り込みの失敗は、注文番号と理由を記録し、受注の中身は記録しない', async t => {
  const lines = [];
  t.mock.method(console, 'error', line => lines.push(line));
  const token = 'a'.repeat(64);
  let mode = 'down';
  const server = makeServer(token, async () => {
    if (mode === 'conflict') return 'conflict';
    throw Object.assign(new Error('secret detail'), {code: 'ECONNREFUSED'});
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const send = body => fetch(`http://127.0.0.1:${server.address().port}/welcart-intake/v1/orders`, {
    method: 'POST', headers: {authorization: 'Bearer ' + token, 'content-type': 'application/json'}, body
  });
  const bad = {...order, lines: [{...order.lines[0], sku: ''}]};
  assert.equal((await send(JSON.stringify(bad))).status, 400);
  assert.equal((await send(JSON.stringify(order))).status, 503);
  mode = 'conflict';
  assert.equal((await send(JSON.stringify(order))).status, 409);
  assert.equal((await send('{"name":"山田太郎"')).status, 400);
  assert.deepEqual(lines.map(JSON.parse).map(({time, ...rest}) => rest), [
    {event: 'intake_failed', status: 400, orderId: order.orderId, reason: 'Invalid field: sku'},
    {event: 'intake_failed', status: 503, orderId: order.orderId, reason: 'ECONNREFUSED'},
    {event: 'intake_failed', status: 409, orderId: order.orderId, reason: 'conflict'},
    {event: 'intake_failed', status: 400, orderId: null, reason: 'unreadable body'}
  ]);
});

const state = {paymentMethod: '銀行振込（前払い）', payment: 'unpaid', cancelled: false, note: '', overseas: null};

test('MySQL: 入金・取消・備考・海外は更新でき、内容の訂正には印が付く', {skip: !process.env.OMS_TEST_MYSQL}, async t => {
  const pool = require('mysql2/promise').createPool(process.env.OMS_TEST_MYSQL);
  t.after(() => pool.end());
  const one = async id => (await listOrders(pool)).find(item => item.id === id);
  const base = {...order, orderId: '990001', displayNumber: '00990001', delivery, shipment};
  const send = extra => save(pool, normalize({...base, ...extra}));
  assert.equal(await send({}), 'created');
  assert.equal((await one('990001')).state, null);
  assert.equal(await send({state}), 'duplicate');
  assert.deepEqual((await one('990001')).state, {...state, changed: false});
  assert.equal(await send({state: {...state, payment: 'received', note: '午後に電話ください\n2行目', overseas: 'US'}}), 'duplicate');
  assert.deepEqual((await one('990001')).state,
    {...state, payment: 'received', note: '午後に電話ください\n2行目', overseas: 'US', changed: false});
  assert.equal(await send({state: {...state, cancelled: true}}), 'duplicate');
  assert.equal((await one('990001')).state.cancelled, true);
  assert.equal(await send({amount: '541.00', state}), 'conflict');
  assert.equal((await one('990001')).state.changed, true);
  assert.equal(await send({state}), 'duplicate');
  assert.equal((await one('990001')).state.changed, true);
  assert.equal(await save(pool, normalize({...base, shipment: {...shipment, address: '変更'}, state})), 'conflict');
  assert.equal((await listShipments(pool, ['990001']))[0].state.changed, true);
});

test('MySQL: Welcartで削除した注文は取消になり、未取込なら何も作らない', {skip: !process.env.OMS_TEST_MYSQL}, async t => {
  const pool = require('mysql2/promise').createPool(process.env.OMS_TEST_MYSQL);
  t.after(() => pool.end());
  const gone = id => normalize({version: 1, source: order.source, orderId: id, deleted: true});
  assert.equal(await save(pool, normalize({...order, orderId: '990002', displayNumber: '00990002'})), 'created');
  assert.equal(await save(pool, gone('990002')), 'duplicate');
  assert.equal((await listOrders(pool)).find(item => item.id === '990002').state.cancelled, true);
  assert.equal(await save(pool, gone('990003')), 'duplicate');
  assert.equal((await listOrders(pool)).some(item => item.id === '990003'), false);
});

test('入金などの情報は形を検査する', () => {
  assert.equal(normalize(order).state, undefined);
  for (const bad of [{payment: 'paid'}, {cancelled: 'no'}, {note: 'x'.repeat(4001)}, {overseas: 'x'.repeat(11)}]) {
    assert.throws(() => normalize({...order, state: {...state, ...bad}}), /Invalid/);
  }
});

test('保存済みハッシュが壊れている再送は、競合にせずエラーにする', async () => {
  for (const source_hash of [null, Buffer.alloc(31)]) {
    let rolledBack = false;
    const db = {
      beginTransaction: async () => {}, commit: async () => {}, release: () => {},
      rollback: async () => { rolledBack = true; },
      execute: async sql => {
        if (sql.includes('INSERT INTO orders')) throw Object.assign(new Error('dup'), {code: 'ER_DUP_ENTRY'});
        return [[{id: 1, source_hash}]];
      }
    };
    await assert.rejects(save({getConnection: async () => db}, normalize(order)), /Invalid stored order hash/);
    assert.equal(rolledBack, true);
  }
});

test('受注一覧の明細は、稼働中の版と同じく商品の選択内容をそのまま返す', async () => {
  const pool = {execute: async () => [[{
    channel_order_id: '1002', display_number: '00001002', placed_at: '2026-12-16T00:00:00.000Z',
    source_line_id: '1', source_sku: 'ASD5-C', product_name: '検証品', quantity: 1,
    options: '{"注文欄の受付版":"test-version"}'
  }]]};
  const [result] = await listOrders(pool);
  assert.deepEqual(result.lines[0].options, {'注文欄の受付版': 'test-version'});
});

test('作業員向けの確認は、止める理由の印だけを返し、個人情報を返さない', async t => {
  const asked = [];
  const server = makeServer('a'.repeat(64), async () => 'created', async () => ['all'], async () => false,
    async () => [], async numbers => { asked.push(numbers); return [{number: numbers[0], known: true, cancelled: true, changed: false, unpaid: false}]; },
    async cookie => cookie === 's=worker');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/welcart-intake/v1/orders`;
  const get = (query, cookie) => fetch(url + query, {headers: {cookie}});
  const ok = await get('?holds=00001015', 's=worker');
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json()).holds, [{number: '00001015', known: true, cancelled: true, changed: false, unpaid: false}]);
  assert.equal((await get('?holds=00001015', 's=none')).status, 403);
  assert.equal((await get('?holds=abc', 's=worker')).status, 400);
  assert.equal((await get('', 's=worker')).status, 403);
  assert.equal((await get('?shipping=1015', 's=worker')).status, 403);
  assert.deepEqual(asked, [['00001015']]);
});

test('MySQL: 注文番号ごとの取消・訂正・未入金を返す', {skip: !process.env.OMS_TEST_MYSQL}, async t => {
  const pool = require('mysql2/promise').createPool(process.env.OMS_TEST_MYSQL);
  t.after(() => pool.end());
  const put = (id, extra) => save(pool, normalize({...order, orderId: id, displayNumber: '00' + id, ...extra}));
  await put('990011', {state: {...state, cancelled: true}});
  await put('990012', {state: {...state, payment: 'received'}});
  await put('990013', {});
  const rows = await listHolds(pool, ['00990011', '00990012', '00990013', '00999999']);
  assert.deepEqual(rows.sort((a, b) => a.number.localeCompare(b.number)), [
    {number: '00990011', known: true, cancelled: true, changed: false, unpaid: true, revised: false},
    {number: '00990012', known: true, cancelled: false, changed: false, unpaid: false, revised: false},
    {number: '00990013', known: false, cancelled: false, changed: false, unpaid: false, revised: false}
  ]);
});

const staff = {name: 'staff1', role: 'staff'};
async function corrections(t) {
  const pool = require('mysql2/promise').createPool(process.env.OMS_TEST_MYSQL);
  t.after(() => pool.end());
  return pool;
}

test('MySQL: 訂正で届いた内容は保存し、確認して反映するまで元の内容のまま止める', {skip: !process.env.OMS_TEST_MYSQL}, async t => {
  const pool = await corrections(t);
  const one = async () => (await listOrders(pool)).find(item => item.id === '990101');
  const base = {...order, orderId: '990101', displayNumber: '00990101', delivery, shipment, state};
  const send = extra => save(pool, normalize({...base, ...extra}));
  const revisedLines = [{...order.lines[0], options: {'名入れのお名前': 'さくら子'}}, order.lines[1]];
  const revised = {lines: revisedLines, shipment: {...shipment, address: '大阪府訂正町'}};
  assert.equal(await send({}), 'created');
  assert.equal(await send(revised), 'conflict');
  assert.equal((await one()).state.changed, true);
  assert.equal((await one()).lines[0].options['名入れのお名前'], order.lines[0].options['名入れのお名前']);
  const detail = await orderDetail(pool, '990101');
  assert.equal(detail.changed, true);
  assert.equal(detail.current.destination.address, shipment.address);
  assert.equal(detail.latest.destination.address, '大阪府訂正町');
  assert.equal(detail.latest.lines[0].options['名入れのお名前'], 'さくら子');
  await assert.rejects(applyCorrection(pool, {action: 'confirm', id: '990101', digest: '0'.repeat(64)}, staff), /newer/);
  await applyCorrection(pool, {action: 'confirm', id: '990101', digest: detail.digest}, staff);
  assert.equal((await one()).state.changed, false);
  assert.equal((await one()).lines[0].options['名入れのお名前'], 'さくら子');
  assert.equal((await listShipments(pool, ['990101']))[0].destination.address, '大阪府訂正町');
  assert.equal((await listHolds(pool, ['00990101']))[0].revised, true);
  assert.equal(await send(revised), 'duplicate');
  assert.equal((await one()).state.changed, false);
  assert.equal(await send({}), 'conflict');
  assert.equal((await one()).state.changed, true);
  const [[first]] = await pool.query(
    "SELECT i.options FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.channel_order_id = '990101' ORDER BY i.source_line_id LIMIT 1");
  assert.deepEqual(first.options, order.lines[0].options);
});

test('MySQL: 電話・メールの修正は履歴を残して重ね、Welcartの訂正と重なったら選べる', {skip: !process.env.OMS_TEST_MYSQL}, async t => {
  const pool = await corrections(t);
  const one = async () => (await listOrders(pool)).find(item => item.id === '990102');
  const dest = async () => (await listShipments(pool, ['990102']))[0].destination;
  const base = {...order, orderId: '990102', displayNumber: '00990102', delivery, shipment, state};
  assert.equal(await save(pool, normalize(base)), 'created');
  const edit = (field, value, baseId) => applyCorrection(pool,
    {action: 'edit', id: '990102', field, value, route: 'phone', note: '電話で訂正', baseId}, staff);
  await edit('destination', {...shipment, address: '京都府電話町'}, 0);
  await assert.rejects(edit('memo', '古い画面', 0), /newer/);
  let detail = await orderDetail(pool, '990102');
  await edit('delivery', {date: '2027-01-10', time: '午前中'}, detail.baseId);
  detail = await orderDetail(pool, '990102');
  await edit('memo', '箱は別にしてほしい', detail.baseId);
  assert.equal((await dest()).address, '京都府電話町');
  assert.deepEqual((await one()).delivery, {date: '2027-01-10', time: '午前中'});
  assert.equal((await one()).memo, '箱は別にしてほしい');
  detail = await orderDetail(pool, '990102');
  assert.equal(detail.history.length, 3);
  assert.deepEqual([detail.history[0].field, detail.history[0].by, detail.history[0].route,
    detail.history[0].before.address, detail.history[0].after.address],
  ['destination', 'staff1', 'phone', shipment.address, '京都府電話町']);
  await assert.rejects(edit('destination', {...shipment, postalCode: 'x'}, detail.baseId), /postalCode/);
  await assert.rejects(edit('amount', '1', detail.baseId), /Invalid/);
  assert.equal(await save(pool, normalize({...base, shipment: {...shipment, address: '奈良県訂正町'}})), 'conflict');
  detail = await orderDetail(pool, '990102');
  await applyCorrection(pool, {action: 'confirm', id: '990102', digest: detail.digest}, staff);
  assert.equal((await dest()).address, '京都府電話町');
  assert.equal(await save(pool, normalize({...base, shipment: {...shipment, address: '兵庫県訂正町'}})), 'conflict');
  detail = await orderDetail(pool, '990102');
  await applyCorrection(pool, {action: 'confirm', id: '990102', digest: detail.digest, useWelcart: ['destination']}, staff);
  assert.equal((await dest()).address, '兵庫県訂正町');
});

test('修正の受け口は、OMSの管理者・スタッフのログインとJSONだけを受ける', async t => {
  const seen = [];
  const server = makeServer(token, async () => 'created', async () => [], async () => false, undefined,
    undefined, undefined, {
      user: async cookie => cookie === 'oms_s=staff' ? staff : null,
      detail: async id => ({id}), apply: async (body, user) => { seen.push([body, user.name]); }
    });
  t.after(() => server.close());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/welcart-intake/v1/orders';
  const put = (cookie, type = 'application/json', body = '{"action":"confirm","id":"1002"}') =>
    fetch(url, {method: 'PUT', headers: {cookie, 'content-type': type}, body});
  assert.equal((await put('oms_s=worker')).status, 403);
  assert.equal((await put('oms_s=staff', 'text/plain')).status, 415);
  assert.equal((await put('oms_s=staff', 'application/json', '{')).status, 400);
  assert.equal(seen.length, 0);
  assert.equal((await put('oms_s=staff')).status, 200);
  assert.equal(seen[0][1], 'staff1');
  assert.equal((await fetch(url + '?detail=1002')).status, 403);
  const answer = await fetch(url + '?detail=1002', {headers: {cookie: 'oms_s=staff'}});
  assert.deepEqual(await answer.json(), {result: 'ok', detail: {id: '1002'}});
});

test('MySQL: 同じ画面の状態から2人が同時に直したら、片方は保存せず知らせる', {skip: !process.env.OMS_TEST_MYSQL}, async t => {
  const pool = await corrections(t);
  for (let i = 0; i < 5; i++) {
    const id = String(990201 + i);
    await save(pool, normalize({...order, orderId: id, displayNumber: '00' + id, delivery, shipment, state}));
    const edit = value => applyCorrection(pool, {action: 'edit', id, field: 'memo', value, route: 'phone', baseId: '0'}, staff);
    const results = await Promise.allSettled([edit('一人目'), edit('二人目')]);
    assert.deepEqual(results.map(result => result.status).sort(), ['fulfilled', 'rejected']);
    assert.match(String(results.find(result => result.status === 'rejected').reason.message), /newer/);
  }
});

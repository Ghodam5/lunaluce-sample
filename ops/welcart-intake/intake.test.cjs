'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {makeServer, normalize, save, listOrders} = require('./intake.cjs');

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
test('Welcart明細の一覧は、保存した受注単価を精度を維持して返す', async () => {
  const priceRows = ['19160.00', '19460.00', '0.00', null];
  const pool = {execute: async sql => {
    assert.match(sql, /CAST\(i\.unit_price AS CHAR\) AS unit_price/);
    return [priceRows.map((unit_price, index) => ({
      channel_order_id: '1002', display_number: '00001002', placed_at: '2026-12-16T00:00:00.000Z',
      source_line_id: String(index + 1), source_sku: 'ASD5-C', product_name: '検証 ベビープー',
      quantity: 1, options: '{"注文欄の受付版":"test-version"}', unit_price
    }))];
  }};
  const [result] = await listOrders(pool);
  assert.deepEqual(result.lines.map(line => line.unitPrice), priceRows);
  assert.equal(result.lines[0].options['注文欄の受付版'], 'test-version');
});

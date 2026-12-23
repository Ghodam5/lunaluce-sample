'use strict';

const {createHash, timingSafeEqual} = require('node:crypto');
const {createServer} = require('node:http');
const {readFileSync} = require('node:fs');

const source = 'methodic-ivory-capybara-47.hostingersite.com';
const intakePath = '/welcart-intake/v1/orders';
const maxBody = 256 * 1024;

class InvalidOrder extends Error {}

// Failures are recorded with the order number and a reason only, never the order contents.
function logFailure(status, orderId, reason) {
  console.error(JSON.stringify({time: new Date().toISOString(), event: 'intake_failed', status, orderId, reason}));
}

function checkedText(value, max, pattern, field = '') {
  if (typeof value !== 'string' || Array.from(value).length > max ||
      !pattern.test(value) || Buffer.from(value).toString() !== value) {
    throw new InvalidOrder(field ? `Invalid field: ${field}` : 'Invalid field');
  }
  return value;
}

function normalizeDelivery(delivery) {
  if (delivery === undefined) return;
  if (!delivery || typeof delivery !== 'object' || Array.isArray(delivery)) {
    throw new InvalidOrder('Invalid delivery preference');
  }
  const {date = null, time = null} = delivery;
  if (date !== null) {
    checkedText(date, 10, /^[1-9]\d{3}-\d{2}-\d{2}$/);
    if (new Date(date).toISOString().slice(0, 10) !== date) throw new InvalidOrder('Invalid delivery date');
  }
  if (time !== null) checkedText(time, 64, /^(?=.*[^\s])[^\p{Cc}]+$/u);
  if (date !== null || time !== null) return {date, time};
}

function normalizeShipment(shipment) {
  if (shipment == null) return;
  const field = /^[^\p{Cc}]+$/u;
  return {
    postalCode: checkedText(shipment.postalCode, 8, /^\d{3}-?\d{4}$/, 'postalCode'),
    name: checkedText(shipment.name, 150, field, 'shipmentName'),
    address: checkedText(shipment.address, 250, field, 'address'),
    building: checkedText(shipment.building ?? '', 150, /^[^\p{Cc}]*$/u, 'building'),
    phone: checkedText(shipment.phone, 40, field, 'phone')
  };
}

function normalizeState(state) {
  if (state == null) return;
  const {paymentMethod, payment, cancelled, note, overseas} = state;
  if (!['none', 'unpaid', 'pending', 'received'].includes(payment) || typeof cancelled !== 'boolean') {
    throw new InvalidOrder('Invalid field: state');
  }
  return {
    paymentMethod: checkedText(paymentMethod, 100, /^[^\p{Cc}]*$/u, 'paymentMethod'),
    payment, cancelled,
    note: checkedText(note, 4000, /^/u, 'note'),
    overseas: overseas === null ? null : checkedText(overseas, 10, /^[^\p{Cc}]+$/u, 'overseas')
  };
}

function normalize(input) {
  const digits = /^[0-9]+$/;
  const positiveId = /^[1-9][0-9]*$/;
  const nonEmpty = /[^\s]/u;
  const money = /^[0-9]{1,12}\.[0-9]{2}$/;
  if (input.version !== 1 || input.source !== source) throw new InvalidOrder('Invalid source or version');
  // An order deleted in Welcart can no longer be read, so only its number arrives.
  if (input.deleted === true) {
    return {source, orderId: checkedText(input.orderId, 20, positiveId, 'orderId'), deleted: true};
  }
  if (input.currency !== 'JPY') throw new InvalidOrder('Invalid source or version');
  const placedAt = checkedText(input.placedAt, 24, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.000Z$/);
  if (new Date(placedAt).toISOString() !== placedAt || placedAt < '2000-') {
    throw new InvalidOrder('Invalid date');
  }
  if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 100) {
    throw new InvalidOrder('Invalid lines');
  }
  const seen = new Set();
  const lines = input.lines.map(line => {
    const id = checkedText(line.id, 20, positiveId, 'lineId');
    if (seen.has(id) || !Number.isInteger(line.quantity) ||
        line.quantity < 1 || line.quantity > 1_000_000) {
      throw new InvalidOrder('Invalid line ID or quantity');
    }
    seen.add(id);
    if (!line.options || typeof line.options !== 'object' || Array.isArray(line.options)) {
      throw new InvalidOrder('Invalid options');
    }
    const options = Object.entries(line.options);
    if (options.length > 100) throw new InvalidOrder('Too many options');
    const exactOptions = Object.fromEntries(options.sort(([a], [b]) => (a > b) - (a < b)).map(
      ([key, value]) => [checkedText(key, 255, nonEmpty, 'optionName'), checkedText(value, 4096, /^/u, 'optionValue')]
    ));
    return {
      id, productId: checkedText(line.productId, 20, positiveId, 'productId'),
      productCode: checkedText(line.productCode, 100, nonEmpty, 'productCode'),
      sku: checkedText(line.sku, 100, nonEmpty, 'sku'),
      name: checkedText(line.name, 250, nonEmpty, 'name'), quantity: line.quantity,
      unitPrice: checkedText(line.unitPrice, 15, money, 'unitPrice'), options: exactOptions
    };
  });
  lines.sort((a, b) => (a.id > b.id) - (a.id < b.id));
  return {
    source, orderId: checkedText(input.orderId, 20, positiveId, 'orderId'),
    displayNumber: checkedText(input.displayNumber, 64, digits, 'displayNumber'),
    placedAt, currency: 'JPY', amount: checkedText(input.amount, 15, money, 'amount'), lines,
    delivery: normalizeDelivery(input.delivery), shipment: normalizeShipment(input.shipment),
    state: normalizeState(input.state)
  };
}

async function saveDelivery(db, orderId, delivery) {
  if (!delivery) return true;
  try {
    await db.execute(
      'INSERT INTO welcart_order_delivery (order_id, requested_date, requested_time) VALUES (?, ?, ?)',
      [orderId, delivery.date, delivery.time]
    );
    return true;
  } catch (error) {
    if (error.code !== 'ER_DUP_ENTRY') throw error;
    const [[saved]] = await db.execute(`
      SELECT DATE_FORMAT(requested_date, '%Y-%m-%d') AS date, requested_time AS time
      FROM welcart_order_delivery WHERE order_id = ? FOR SHARE`, [orderId]);
    if (!saved) throw error;
    return saved.date === delivery.date && saved.time === delivery.time;
  }
}

async function saveShipment(db, orderId, shipment) {
  if (!shipment) return true;
  try {
    await db.execute('INSERT INTO welcart_order_shipment (order_id, destination) VALUES (?, ?)',
      [orderId, JSON.stringify(shipment)]);
    return true;
  } catch (error) {
    if (error.code !== 'ER_DUP_ENTRY') throw error;
    const [[saved]] = await db.execute(
      'SELECT destination FROM welcart_order_shipment WHERE order_id = ? FOR SHARE', [orderId]);
    if (!saved) throw error;
    const destination = typeof saved.destination === 'string' ? JSON.parse(saved.destination) : saved.destination;
    return Object.keys(shipment).every(key => destination[key] === shipment[key]);
  }
}

async function saveState(db, orderId, state, changed) {
  if (!state && !changed) return;
  const value = state || {paymentMethod: '', payment: 'none', cancelled: false, note: '', overseas: null};
  // Once an order has been flagged as changed it stays flagged.
  const update = state
    ? `payment_method = VALUES(payment_method), payment = VALUES(payment), cancelled = VALUES(cancelled),
       note = VALUES(note), overseas = VALUES(overseas), changed = changed OR VALUES(changed)`
    : 'changed = TRUE';
  await db.execute(
    `INSERT INTO welcart_order_state (order_id, payment_method, payment, cancelled, changed, note, overseas)
     VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE ${update}`,
    [orderId, value.paymentMethod, value.payment, value.cancelled, changed, value.note, value.overseas]
  );
}

async function markDeleted(pool, order) {
  await pool.execute(
    `INSERT INTO welcart_order_state (order_id, cancelled, note)
     SELECT id, TRUE, '' FROM orders WHERE channel = 'WELCART' AND source_site = ? AND channel_order_id = ?
     ON DUPLICATE KEY UPDATE cancelled = TRUE`,
    [order.source, order.orderId]
  );
  return 'duplicate';
}

async function save(pool, order) {
  if (order.deleted) return markDeleted(pool, order);
  const {delivery, shipment, state, ...snapshot} = order;
  // Keep the snapshot hash for orders imported before delivery preferences were sent.
  const digest = createHash('sha256').update(JSON.stringify(snapshot)).digest();
  const key = [order.source, order.orderId];
  const db = await pool.getConnection();
  try {
    await db.beginTransaction();
    let inserted;
    try {
      [inserted] = await db.execute(
        `INSERT INTO orders (channel, source_site, channel_order_id, display_number,
          placed_at_utc, currency, amount, source_hash) VALUES ('WELCART', ?, ?, ?, ?, ?, ?, ?)`,
        [...key, order.displayNumber, order.placedAt.slice(0, 19).replace('T', ' '), order.currency, order.amount, digest]
      );
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error;
      const [rows] = await db.execute(
        "SELECT id, source_hash FROM orders WHERE channel = 'WELCART' AND source_site = ? AND channel_order_id = ?", key);
      if (rows.length !== 1) throw error;
      const storedHash = rows[0].source_hash;
      if (!(storedHash instanceof Uint8Array) || storedHash.length !== digest.length) {
        throw new TypeError('Invalid stored order hash');
      }
      if (!digest.equals(storedHash) ||
          !await saveDelivery(db, rows[0].id, delivery) || !await saveShipment(db, rows[0].id, shipment)) {
        await db.rollback();
        // The first snapshot is kept, but staff must see that Welcart now says something else.
        await saveState(db, rows[0].id, state, true);
        return 'conflict';
      }
      await saveState(db, rows[0].id, state, false);
      await db.commit();
      return 'duplicate';
    }
    for (const line of order.lines) {
      await db.execute(
        `INSERT INTO order_items (order_id, source_line_id, source_product_id, source_product_code,
          source_sku, product_name, quantity, unit_price, options) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [inserted.insertId, line.id, line.productId, line.productCode, line.sku, line.name,
          line.quantity, line.unitPrice, JSON.stringify(line.options)]
      );
    }
    await saveDelivery(db, inserted.insertId, delivery);
    await saveShipment(db, inserted.insertId, shipment);
    await saveState(db, inserted.insertId, state, false);
    await db.commit();
    return 'created';
  } catch (error) {
    await db.rollback();
    throw error;
  } finally {
    db.release();
  }
}

function readState(row) {
  return row.payment == null ? null : {
    paymentMethod: row.payment_method, payment: row.payment, cancelled: Boolean(row.cancelled),
    note: row.note, overseas: row.overseas, changed: Boolean(row.changed)
  };
}

const stateColumns = 'w.payment_method, w.payment, w.cancelled, w.changed, w.note, w.overseas';

async function listOrders(pool) {
  const [rows] = await pool.execute(`
    SELECT o.channel_order_id, o.display_number,
      DATE_FORMAT(o.placed_at_utc, '%Y-%m-%dT%H:%i:%s.000Z') AS placed_at,
      DATE_FORMAT(d.requested_date, '%Y-%m-%d') AS requested_date, d.requested_time,
      i.source_line_id, i.source_sku, i.product_name, i.quantity, i.options, ${stateColumns}
    FROM (SELECT id, channel_order_id, display_number, placed_at_utc FROM orders
          WHERE channel = 'WELCART' AND source_site = ?
          ORDER BY id DESC LIMIT 100) AS o
    JOIN order_items i ON i.order_id = o.id
    LEFT JOIN welcart_order_delivery d ON d.order_id = o.id
    LEFT JOIN welcart_order_state w ON w.order_id = o.id
    ORDER BY o.id DESC, i.source_line_id`, [source]);
  const orders = new Map();
  for (const row of rows) {
    if (!orders.has(row.channel_order_id)) {
      orders.set(row.channel_order_id, {
        id: row.channel_order_id, number: row.display_number, placedAt: row.placed_at,
        delivery: row.requested_date || row.requested_time
          ? {date: row.requested_date, time: row.requested_time} : null,
        state: readState(row),
        lines: []
      });
    }
    const options = typeof row.options === 'string' ? JSON.parse(row.options) : row.options;
    orders.get(row.channel_order_id).lines.push({
      id: row.source_line_id, sku: row.source_sku, name: row.product_name, quantity: row.quantity, options,
      personalization: Object.hasOwn(options, '名入れのお名前') ? options['名入れのお名前'] : ''
    });
  }
  return Array.from(orders.values());
}

async function listShipments(pool, ids) {
  const [rows] = await pool.execute(`
    SELECT o.channel_order_id, s.destination, ${stateColumns}
    FROM orders o JOIN welcart_order_shipment s ON s.order_id = o.id
    LEFT JOIN welcart_order_state w ON w.order_id = o.id
    WHERE o.channel = 'WELCART' AND o.source_site = ?
      AND o.channel_order_id IN (${ids.map(() => '?').join(',')})`, [source, ...ids]);
  return rows.map(row => ({id: row.channel_order_id, destination: row.destination, state: readState(row)}));
}

// Only the flags that stop production: no names, addresses or notes, so workers may read them.
async function listHolds(pool, numbers) {
  const [rows] = await pool.execute(`
    SELECT o.display_number, w.payment, w.cancelled, w.changed
    FROM orders o LEFT JOIN welcart_order_state w ON w.order_id = o.id
    WHERE o.channel = 'WELCART' AND o.source_site = ?
      AND o.display_number IN (${numbers.map(() => '?').join(',')})`, [source, ...numbers]);
  return rows.map(row => ({
    number: row.display_number, known: row.payment != null, cancelled: Boolean(row.cancelled),
    changed: Boolean(row.changed), unpaid: ['unpaid', 'pending'].includes(row.payment)
  }));
}

async function loggedInRole(cookie) {
  if (!cookie) return null;
  const response = await fetch('http://oms-v2-app-1:8080/auth/api/me', {
    headers: {cookie}, redirect: 'manual', signal: AbortSignal.timeout(4000)
  });
  if (!response.ok) return null;
  const auth = await response.json();
  return auth.ok === true && auth.me?.active === true ? auth.me.role : null;
}

async function canViewOrders(cookie) {
  return ['admin', 'staff'].includes(await loggedInRole(cookie));
}

async function canViewHolds(cookie) {
  return ['admin', 'staff', 'worker'].includes(await loggedInRole(cookie));
}

function makeServer(token, persist, viewOrders, authorize = canViewOrders, viewShipments,
  viewHolds, authorizeHolds = canViewHolds) {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('Invalid intake token configuration');
  const secret = createHash('sha256').update('Bearer ' + token).digest();
  return createServer({requestTimeout: 15000, headersTimeout: 8000}, async (req, res) => {
    function reply(status, result, orders, shipments, holds) {
      res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
      res.end(JSON.stringify({result, orders, shipments, holds}));
    }
    const [path, query] = req.url.split('?');
    if (path !== intakePath || (query !== undefined && req.method !== 'GET')) return reply(404, 'not_found');
    if (req.method === 'GET' && viewOrders) {
      try {
        const numbers = new URLSearchParams(query || '').get('holds')?.split(',');
        if (numbers) {
          if (!viewHolds) return reply(404, 'not_found');
          if (!await authorizeHolds(req.headers.cookie)) return reply(403, 'forbidden');
          if (numbers.length > 100 || numbers.some(number => !/^\d{1,20}$/.test(number))) {
            return reply(400, 'invalid_order_ids');
          }
          return reply(200, 'ok', undefined, undefined, await viewHolds(numbers));
        }
        if (!await authorize(req.headers.cookie)) return reply(403, 'forbidden');
        if (query !== undefined) {
          if (!viewShipments) return reply(404, 'not_found');
          const ids = new URLSearchParams(query).get('shipping')?.split(',');
          if (!ids?.length || ids.length > 100 || ids.some(id => !/^[1-9]\d{0,19}$/.test(id))) {
            return reply(400, 'invalid_order_ids');
          }
          return reply(200, 'ok', undefined, await viewShipments(ids));
        }
        return reply(200, 'ok', await viewOrders());
      } catch {
        return reply(503, 'retry_later');
      }
    }
    if (req.method !== 'POST') return reply(405, 'method_not_allowed');
    const supplied = createHash('sha256').update(req.headers.authorization || '').digest();
    if (!timingSafeEqual(secret, supplied)) return reply(401, 'unauthorized');
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
      return reply(415, 'unsupported_media_type');
    }
    let order, input;
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > maxBody) return reply(413, 'too_large');
        chunks.push(chunk);
      }
      const body = new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(chunks));
      input = JSON.parse(body);
      order = normalize(input);
    } catch (error) {
      const id = /^[1-9][0-9]{0,19}$/.test(input?.orderId) ? input.orderId : null;
      logFailure(400, id, error instanceof InvalidOrder ? error.message : 'unreadable body');
      return reply(400, 'invalid_order');
    }
    if (BigInt(order.orderId) < 1001n) {
      return reply(422, 'order_outside_trial');
    }
    try {
      const result = await persist(order);
      if (result === 'conflict') logFailure(409, order.orderId, 'conflict');
      return reply({created: 201, duplicate: 200, conflict: 409}[result], result);
    } catch (error) {
      logFailure(503, order.orderId, error.code || 'unknown');
      return reply(503, 'retry_later');
    }
  });
}

if (require.main === module) {
  const pool = require('mysql2/promise').createPool({
    host: 'oms-v2-db-1', user: 'welcart_intake',
    password: readFileSync('/run/secrets/db_password', 'utf8').trim(),
    ssl: {ca: readFileSync("/run/oms-mysql-ca.pem", "utf8"), rejectUnauthorized: true},
    database: 'oms', charset: 'utf8mb4_bin', connectionLimit: 2,
    supportBigNumbers: true, bigNumberStrings: true, connectTimeout: 5000
  });
  const token = readFileSync('/run/secrets/intake_token', 'utf8').trim();
  makeServer(token, order => save(pool, order), () => listOrders(pool), canViewOrders,
    ids => listShipments(pool, ids), numbers => listHolds(pool, numbers)).listen(8080, '0.0.0.0');
}

module.exports = {makeServer, normalize, save, listOrders, listShipments, listHolds};

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createPlan } = require('../ordersplit/split.cjs');
const { startPolling, previewRun } = require('./worker.cjs');

const until = async (ok) => {
  for (let i = 0; i < 300 && !ok(); i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.ok(ok(), '時間内に起きなかった');
};

test('定期読み：番号が増えた回だけ1通作る。読めない回があっても続き、止めたら止まる', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ordermail-poll-'));
  const file = path.join(dir, 'labels.db');
  const out = path.join(dir, 'out');
  const order = { id: '1', number: '00000001', channel: 'shop', buyer: { name: '見本 花子', email: 'hanako@example.com' }, lines: [{ id: '1', name: '見本A', quantity: 1, options: {} }] };
  const config = { ...require('./config.json'), autoSince: '2026-01-01T00:00:00Z' };
  const confirmed = [];
  const run = previewRun({ file, site: 'fixture', config, dir: out, load: () => ({ orders: [order], plans: { 1: createPlan(order) }, confirmed }) });
  const results = [];

  const errors = [];
  const poll = startPolling(run, 10, (error, result) => (error ? errors.push(error) : results.push(result)));
  t.after(() => { poll.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

  await until(() => errors.length); // まだ台帳がない
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE b2_receipts(site TEXT, order_id TEXT, parcel INTEGER, control TEXT, snapshot TEXT, tracking TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP)');
  await until(() => results.length);
  db.exec("INSERT INTO b2_receipts(site,order_id,parcel,control,snapshot,tracking) VALUES('fixture','1',1,'W1P1','x','000000000001')");
  db.close();
  await until(() => results.some((r) => r.unconfirmed.length)); // 番号だけでは作らない
  assert.equal(results.flatMap((r) => r.created).length, 0);
  confirmed.push({ orderId: '1', no: 1, shippedAt: new Date().toISOString() });
  await until(() => results.some((r) => r.created.length));
  const seen = results.length;
  await until(() => results.length > seen + 3);
  assert.equal(results.flatMap((r) => r.created).length, 1);
  assert.deepEqual(fs.readdirSync(out), ['shipped-1-1.eml']);
  poll.stop();
  await new Promise((r) => setTimeout(r, 50));
  const stopped = results.length;
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(results.length, stopped);
  assert.throws(() => previewRun({ config: { ...config, mode: 'test' } }), /preview だけ/);
});

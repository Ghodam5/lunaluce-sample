'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkApproved, deleteApproved, plan } = require('./retention.cjs');

const NOW = new Date('2026-12-22T00:00:00Z');
const OLD = '2026-11-01T00:00:00Z';
const NEW = '2026-12-10T00:00:00Z';

const row = (folder, uid, date, mid = `<m${uid}@x>`) => ({ folder, uid, messageId: mid, internalDate: date, subject: 's' });

function fakeClient(rows) {
  const calls = { deleted: [] };
  return {
    calls,
    async list() { return [...new Set(rows.map((r) => r.folder))].filter((f) => f !== 'INBOX').map((path) => ({ path })); },
    async getMailboxLock(folder) {
      return {
        release() {},
      };
    },
    async *fetch(_range, _q) {
      // fetch runs per the currently locked folder; the fake returns all rows for simplicity
      for (const r of rows) yield { uid: r.uid, internalDate: new Date(r.internalDate), envelope: { messageId: r.messageId, subject: r.subject } };
    },
    async messageDelete(uids, opts) { calls.deleted.push({ uids, opts }); },
  };
}

test('plan lists only messages older than 30 days', async () => {
  const c = fakeClient([row('INBOX', 1, OLD), row('INBOX', 2, NEW)]);
  const p = await plan(c, NOW);
  assert.deepEqual(p.map((x) => x.uid), [1]);
});

test('checkApproved accepts only current, still-old entries', () => {
  const current = [row('INBOX', 1, OLD), row('INBOX', 2, NEW), row('INBOX.MailBridge.nameire', 1, OLD, '<c@x>')];
  const approved = [
    row('INBOX', 1, OLD),                       // ok
    row('INBOX', 2, NEW),                       // too new now
    row('INBOX', 9, OLD),                       // gone
    row('INBOX.MailBridge.nameire', 1, OLD, '<changed@x>'), // same uid, different message
  ];
  const { ok, rejected } = checkApproved(approved, current, NOW);
  assert.deepEqual(ok.map((e) => e.uid), [1]);
  assert.deepEqual(rejected.map((e) => e.reason), ['not older than retention', 'changed or gone', 'changed or gone']);
});

test('deleteApproved deletes nothing when the approved list is empty', async () => {
  const c = fakeClient([row('INBOX', 1, OLD)]);
  const r = await deleteApproved(c, [], NOW);
  assert.equal(r.deleted.length, 0);
  assert.equal(c.calls.deleted.length, 0);
});

test('deleteApproved deletes only the approved, still-valid uid per folder', async () => {
  const rows = [row('INBOX', 1, OLD), row('INBOX', 2, OLD)];
  const c = fakeClient(rows);
  const r = await deleteApproved(c, [row('INBOX', 1, OLD)], NOW);
  assert.equal(r.deleted.length, 1);
  assert.deepEqual(c.calls.deleted.map((d) => d.uids), ['1']);
  assert.equal(c.calls.deleted[0].opts.uid, true);
});

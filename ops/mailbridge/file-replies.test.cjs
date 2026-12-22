'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fileNewReplies } = require('./file-replies.cjs');

const STORE = 'mailbridge@luna-luce.jp';

function fakeClient(messages) {
  const calls = { appended: [], flagged: [], created: [] };
  const folders = new Set(['INBOX']);
  return {
    calls,
    async search() { return messages.filter((m) => !m.seen).map((m) => m.uid); },
    async fetchOne(uid) { return { source: Buffer.from(messages.find((m) => m.uid === uid).raw, 'utf8') }; },
    async list() { return [...folders].map((p) => ({ path: p })); },
    async mailboxCreate(p) { folders.add(p); calls.created.push(p); },
    async append(p, raw, flags) { calls.appended.push({ p, raw, flags }); },
    async messageFlagsAdd(uid, flags) { calls.flagged.push({ uid, flags }); },
  };
}

const raw = (subject, body, from = 'Buyer <buyer@example.com>') =>
  `From: ${from}\nSubject: ${subject}\nContent-Type: text/plain; charset=utf-8\n\n${body}\n`;

test('dry run writes nothing', async () => {
  const c = fakeClient([{ uid: 1, raw: raw('Name change', 'Can I change the spelling?') }]);
  const rows = await fileNewReplies(c, { write: false, storeAddress: STORE });
  assert.equal(rows[0].category, 'nameire');
  assert.equal(rows[0].filed, false);
  assert.equal(c.calls.appended.length, 0);
  assert.equal(c.calls.flagged.length, 0);
});

test('write files into the category folder, creates it once, and marks the original read', async () => {
  const c = fakeClient([
    { uid: 1, raw: raw('Name change', 'Can I change the spelling?') },
    { uid: 2, raw: raw('Broken box', 'The box arrived broken') },
    { uid: 3, raw: raw('Old', 'x'), seen: true },
  ]);
  const rows = await fileNewReplies(c, { write: true, storeAddress: STORE, now: new Date('2026-12-22T00:00:00Z') });
  assert.deepEqual(rows.map((r) => r.folder), ['INBOX.MailBridge.nameire', 'INBOX.MailBridge.complaint']);
  assert.equal(c.calls.appended.length, 2);
  assert.deepEqual(c.calls.appended[0].flags, ['\\Seen']);
  assert.deepEqual(c.calls.flagged.map((x) => x.uid), [1, 2]);
  assert.deepEqual(c.calls.created, ['INBOX.MailBridge', 'INBOX.MailBridge.nameire', 'INBOX.MailBridge.complaint']);
  assert.match(c.calls.appended[0].raw, /X-MailBridge-Category: nameire/);
});

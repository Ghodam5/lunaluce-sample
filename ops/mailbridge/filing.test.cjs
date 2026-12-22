'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const mb = require('./mailbridge.cjs');
const f = require('./filing.cjs');

const STORE = 'mailbridge@luna-luce.jp';

async function sample(body, subject, from) {
  return mb.processMessage({ subject, body, fromAddress: from, returnAddress: STORE, translator: null });
}

test('folder names follow the category', () => {
  assert.equal(f.folderFor('nameire'), 'INBOX.MailBridge.nameire');
  assert.equal(f.folderFor('complaint'), 'INBOX.MailBridge.complaint');
  assert.equal(f.folderFor('unknown-x'), 'INBOX.MailBridge.other');
});

test('raw return copy has tags, Reply-To to the customer, and an encoded Japanese subject', async () => {
  const r = await sample('Can I change the spelling?', 'Name change', 'Buyer <buyer@example.com>');
  const raw = f.buildRawReturn({ result: r, storeAddress: STORE, messageIdSeed: 7, now: new Date('2026-12-22T00:00:00Z') });
  assert.match(raw, /^From: mailbridge@luna-luce\.jp\r\n/m);
  assert.match(raw, /^Reply-To: buyer@example\.com\r$/m);
  assert.match(raw, /^X-MailBridge-Category: nameire\r$/m);
  assert.match(raw, /^Subject: =\?UTF-8\?B\?/m);
  assert.match(raw, /^Content-Transfer-Encoding: base64\r$/m);
  const bodyPart = raw.split('\r\n\r\n')[1].replace(/\r\n/g, '');
  assert.match(Buffer.from(bodyPart, 'base64').toString('utf8'), /原文/);
});

test('refuses a From that is not the store mailbox (no spoofing)', async () => {
  const r = await sample('hi', 'Q', 'buyer@example.com');
  r.mail.headers.From = 'buyer@example.com';
  assert.throws(() => f.buildRawReturn({ result: r, storeAddress: STORE, messageIdSeed: 1 }));
});

test('selectOld keeps messages within 30 days and returns only older ones', () => {
  const now = new Date('2026-12-22T00:00:00Z');
  const msgs = [
    { uid: 1, internalDate: new Date('2026-12-10T00:00:00Z') },
    { uid: 2, internalDate: new Date('2026-11-01T00:00:00Z') },
    { uid: 3, internalDate: null },
  ];
  assert.deepEqual(f.selectOld(msgs, now).map((m) => m.uid), [2]);
});

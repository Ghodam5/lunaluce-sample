'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parseRawMessage, decodeWords } = require('./parse.cjs');

test('reads from, subject and quoted-printable body', () => {
  const raw = fs.readFileSync(path.join(__dirname, 'fixtures', 'sample-en.eml'), 'utf8');
  const m = parseRawMessage(raw);
  assert.equal(m.from, 'Sample Buyer <buyer@example.com>');
  assert.equal(m.subject, 'Name change for my order');
  assert.match(m.body, /from Sample to Sample\?/);
});

test('decodes RFC 2047 base64 UTF-8 subject', () => {
  const b64 = Buffer.from('ご注文の確認', 'utf8').toString('base64');
  assert.equal(decodeWords(`=?UTF-8?B?${b64}?=`), 'ご注文の確認');
});

test('reads the text/plain part of a multipart message', () => {
  const raw = [
    'From: a@example.com', 'Subject: hi', 'Content-Type: multipart/alternative; boundary="XX"', '',
    '--XX', 'Content-Type: text/html', '', '<p>html</p>',
    '--XX', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '',
    Buffer.from('Can you help?', 'utf8').toString('base64'),
    '--XX--', '',
  ].join('\n');
  assert.equal(parseRawMessage(raw).body, 'Can you help?');
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const mb = require('./mailbridge.cjs');

test('detects Japanese, English and Thai', () => {
  assert.equal(mb.detectLanguage('ご注文ありがとうございます。名入れを変更できますか'), 'ja');
  assert.equal(mb.detectLanguage('Can I change the spelling of the name?'), 'en');
  assert.equal(mb.detectLanguage('สวัสดีครับ ขอเปลี่ยนชื่อได้ไหม'), 'th');
});

test('classifies by priority', () => {
  assert.equal(mb.classify('Name change', 'Can I change the spelling of the name?'), 'nameire');
  assert.equal(mb.classify('Broken box', 'The box arrived broken'), 'complaint');
  assert.equal(mb.classify('Where is my order', 'When will it be shipped?'), 'order');
  assert.equal(mb.classify('Question', 'How much is the small size?'), 'inquiry');
  assert.equal(mb.classify('Hello', 'Hi'), 'other');
});

test('masks personal data and restores it', () => {
  const text = 'Hi Ploy, write to ploy@example.com or call +66 81 234 5678. Postal 123-4567';
  const { masked, map } = mb.maskPersonal(text, ['Ploy']);
  assert.ok(!masked.includes('ploy@example.com'));
  assert.ok(!masked.includes('Ploy'));
  assert.ok(!masked.includes('234 5678'));
  assert.equal(mb.restorePersonal(masked, map), text);
});

test('return mail has tags, reply-to and original text, and never spoofs the customer', () => {
  const r = mb.buildReturnMail({
    returnAddress: 'return@mailbridge.example',
    customerAddress: 'buyer@example.com',
    subject: 'Name change',
    category: 'nameire',
    language: 'en',
    translatedBody: '名前の綴りを変えられますか。',
    originalBody: 'Can I change the spelling?',
  });
  assert.equal(r.headers.From, 'return@mailbridge.example');
  assert.equal(r.headers['Reply-To'], 'buyer@example.com');
  assert.equal(r.headers['X-MailBridge-Category'], 'nameire');
  assert.match(r.headers.Subject, /^【名入れ確認・info】Re: Name change/);
  assert.match(r.body, /日本語訳/);
  assert.match(r.body, /原文/);
  assert.throws(() => mb.buildReturnMail({ returnAddress: 'BUYER@example.com', customerAddress: 'buyer@example.com', category: 'other', language: 'en', originalBody: '' }));
});

test('pipeline translates foreign mail only, and sends masked text to the translator', async () => {
  const seen = [];
  const translator = async (text) => { seen.push(text); return '名前の綴りを変えられますか。 ' + '[[EMAIL_2]]'; };
  const res = await mb.processMessage({
    subject: 'Name change',
    body: 'Can I change the spelling of the name Ploy? Mail ploy@example.com',
    fromAddress: 'Ploy <ploy@example.com>',
    knownNames: ['Ploy'],
    returnAddress: 'return@mailbridge.example',
    translator,
  });
  assert.equal(res.language, 'en');
  assert.equal(res.category, 'nameire');
  assert.equal(res.translated, true);
  assert.ok(!seen[0].includes('Ploy'));
  assert.ok(!seen[0].includes('ploy@example.com'));
  assert.match(res.mail.body, /ploy@example\.com/);

  const ja = await mb.processMessage({ subject: '問い合わせ', body: '送料を教えてください', fromAddress: 'a@example.com', returnAddress: 'return@mailbridge.example', translator });
  assert.equal(ja.translated, false);
  assert.equal(ja.category, 'inquiry');
});

require('node:test').test('文にない名前は伏せ字の対応表に入れない', () => {
  const { maskPersonal } = require('./mailbridge.cjs');
  require('node:assert').deepStrictEqual(maskPersonal('こんにちは', ['山田']).map, {});
});

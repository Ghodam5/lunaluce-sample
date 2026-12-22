'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { readDraft, ownWords, unflow, cleanSubject, buildReply, splitMessage, Skip } = require('./reply-draft.cjs');
const { fixtureCopy, fixtureDraft, fakeTranslate } = require('./reply-fixtures.cjs');

const STORE = 'info@example.test';
const CHECK = 'mailbridge@example.test';
const body = (raw) => Buffer.from(splitMessage(raw).body.replace(/\s+/g, ''), 'base64').toString('utf8');
const build = async (draftOptions = {}, copyOptions = {}, translate = fakeTranslate()) => {
  const raw = fixtureDraft(draftOptions);
  return buildReply({ raw, draft: readDraft(raw), copyRaw: fixtureCopy(copyOptions), translate, storeAddress: STORE, checkAddress: CHECK });
};

test('unmarked drafts are ignored; HTML and other charsets are refused', () => {
  assert.equal(readDraft(fixtureDraft({ subject: 'Re: hello' })), null);
  assert.throws(() => readDraft(fixtureDraft({ type: 'text/html; charset=UTF-8' })), Skip);
  assert.throws(() => readDraft(fixtureDraft({ type: 'text/plain; charset=ISO-2022-JP' })), Skip);
});

test('flowed lines are joined, quotes and attribution dropped, signature kept apart', () => {
  assert.equal(unflow('ご注文 \nありがとう\n-- \n店', true), 'ご注文ありがとう\n-- \n店');
  assert.equal(unflow('Hello \nworld', false), 'Hello world');
  const { words, signature } = ownWords('承知しました。\n\n2026/12/22 17:00, MailBridge wrote:\n> ──── 原文 ────\n> Hi\n-- \nルナ・ルーチェ');
  assert.equal(words, '承知しました。');
  assert.equal(signature, '-- \nルナ・ルーチェ');
});

test('subject loses the mark and internal labels', () => {
  assert.equal(cleanSubject('【翻訳】Re: 【名入れ確認・info】Re: Name change'), 'Re: Name change');
});

test('reply: translated, protected words kept, threaded to the customer, no internal text', async () => {
  const made = await build();
  const headers = splitMessage(made.reply).headers;
  assert.equal(made.language, 'en');
  assert.equal(headers['in-reply-to'], '<customer-1@example.com>');
  assert.equal(headers.to, 'buyer@example.com');
  const text = body(made.reply);
  assert.match(text, /^<en>/);
  assert.match(text, /Emma & Liam/);
  assert.match(text, /staff@example\.test/);
  assert.match(text, /-- \nルナ・ルーチェ/);
  assert.doesNotMatch(text, /\{\{|原文|MailBridge/);
  const check = body(made.check);
  assert.match(check, /書いた日本語[\s\S]*訳し戻し[\s\S]*<ja>[\s\S]*送る下書きの訳文/);
});

test('refuses: wrong sender, wrong recipient, Japanese original, broken placeholder, unclosed braces', async () => {
  await assert.rejects(build({ from: CHECK }), /差出人/);
  await assert.rejects(build({ to: 'other@example.com' }), /宛先が、返信元/);
  await assert.rejects(build({ to: STORE }), /お店のアドレス/);
  await assert.rejects(build({}, {}, fakeTranslate({ detected: 'ja' })), /日本語なので/);
  await assert.rejects(build({}, {}, fakeTranslate({ breakMask: true })), /伏せ字が壊れた/);
  await assert.rejects(build({ text: '{{Emma を彫ります' }), /閉じ忘れ/);
});

test('"Re:" stays untranslated and no space is left before punctuation', async () => {
  const spaced = async (text, target) => ({ text: '<' + target + '> ' + text.replace(/\]\]/g, ']] '), detected: 'th' });
  const made = await build({ subject: '【翻訳】Re: ご相談', text: '{{Emma}}。' }, {}, spaced);
  assert.match(body(made.reply), /Emma。/);
  const subject = /^Subject: =\?UTF-8\?B\?(.+)\?=\r?$/m.exec(made.reply)[1];
  assert.equal(Buffer.from(subject, 'base64').toString(), 'Re: <th> ご相談');
});

'use strict';
// Fictional messages for tests. No real addresses or customers.
const { buildRawReturn } = require('./filing.cjs');

function fixtureCopy({ original = 'Hi, can you engrave our names?', from = 'buyer@example.com', seed = 1, now = new Date('2026-12-22T00:00:00Z') } = {}) {
  const storeAddress = 'mailbridge@example.test';
  const result = { mail: {
    headers: { From: storeAddress, 'Reply-To': from, Subject: '【名入れ確認・info】Re: Names', 'X-MailBridge-Category': 'nameire', 'X-MailBridge-Language': 'en', 'X-MailBridge-Original-From': from },
    body: `──── 日本語訳（MailBridge）────\n名前を彫れますか。\n──── 原文 ────\n${original}`,
  } };
  return buildRawReturn({ result, storeAddress, messageIdSeed: seed, originalMessageId: `<customer-${seed}@example.com>`, now });
}

const encode = (s) => `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`;

// Looks like a Thunderbird plain-text draft replying to the copy above.
function fixtureDraft({
  subject = '【翻訳】Re: 【名入れ確認・info】Re: Names',
  from = 'Luna <info@example.test>',
  to = 'buyer@example.com',
  type = 'text/plain; charset=UTF-8; format=flowed; delsp=yes',
  text = 'はい、承ります。 \nお名前は {{Emma & Liam}} で彫ります。\nご不明点は staff@example.test まで。\n\n2026/12/22 9:00, MailBridge wrote:\n> ──── 原文 ────\n> Hi, can you engrave our names?\n-- \nルナ・ルーチェ',
  copy = fixtureCopy(),
} = {}) {
  const parent = /^Message-ID: (.+)$/m.exec(copy)[1].trim();
  return [
    `From: ${from}`, `To: ${to}`, `Subject: ${encode(subject)}`,
    `In-Reply-To: ${parent}`, `References: ${parent}`,
    'X-Identity-Key: id1', 'MIME-Version: 1.0', `Content-Type: ${type}`, 'Content-Transfer-Encoding: 8bit',
  ].join('\r\n') + '\r\n\r\n' + text.replace(/\n/g, '\r\n') + '\r\n';
}

// Stands in for Google: tags the text with the target language and keeps placeholders.
function fakeTranslate({ detected = 'en', breakMask = false } = {}) {
  return async (text, target) => ({ text: `<${target}> ${breakMask ? text.replace(/\[\[[A-Z]+_\d+\]\]/g, '?') : text}`, detected });
}

module.exports = { fixtureCopy, fixtureDraft, fakeTranslate };

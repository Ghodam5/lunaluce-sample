'use strict';
// 見本を .eml にする（メールソフトで開いて見た目を確かめる用）。送らない。
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
// 件名は文字の途中で切らないように区切って符号化する。
const header = (s) => {
  const parts = [''];
  for (const ch of s) {
    if (Buffer.byteLength(parts.at(-1) + ch) > 45) parts.push('');
    parts[parts.length - 1] += ch;
  }
  return parts.map((p) => `=?UTF-8?B?${b64(p)}?=`).join('\r\n ');
};
const toEml = ({ from, replyTo, to, subject, body }) => [
  `From: ${from}`, `Reply-To: ${replyTo}`, `To: ${to}`, `Subject: ${header(subject)}`,
  'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
  ...b64(body.replace(/\n/g, '\r\n')).match(/.{1,76}/g), '',
].join('\r\n');
module.exports = { toEml };

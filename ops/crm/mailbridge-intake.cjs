'use strict';
// MailBridge が戻し用の箱に入れた「分類と訳を付けたコピー」を、対応記録の入力に変える。
const { splitMessage } = require('../mailbridge/reply-draft.cjs');
const { parseRawMessage, decodeWords } = require('../mailbridge/parse.cjs');

const CATEGORY = { complaint: 'クレーム', nameire: '名入れの文字の確認', order: '注文・発送', inquiry: '問い合わせ', other: 'その他' };

function fromMailBridgeCopy(raw) {
  const { headers } = splitMessage(raw);
  if (!headers['x-mailbridge-category']) return null;
  const parsed = parseRawMessage(raw);
  const between = (start, end) => {
    const from = parsed.body.indexOf(start);
    if (from < 0) return '';
    const rest = parsed.body.slice(from + start.length);
    const to = end ? rest.indexOf(end) : -1;
    return (to < 0 ? rest : rest.slice(0, to)).trim();
  };
  const originalRule = '──── 原文 ────';
  return {
    route: 'mail',
    externalId: headers['x-mailbridge-original-message-id'] || parsed.messageId,
    address: headers['x-mailbridge-original-from'] || '',
    subject: decodeWords(headers.subject || '').replace(/^【[^】]*】\s*Re:\s*/, ''),
    body: between(originalRule),
    ja: between('──── 日本語訳（MailBridge）────', originalRule),
    language: headers['x-mailbridge-language'] || '',
    category: CATEGORY[headers['x-mailbridge-category']] || 'その他',
  };
}

module.exports = { fromMailBridgeCopy, CATEGORY };

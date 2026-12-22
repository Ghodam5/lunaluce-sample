'use strict';
// Plan A: no sending. Each classified reply is written as a message into a folder of the
// MailBridge mailbox (IMAP APPEND). Pure functions here; the IMAP calls are in file-replies.cjs.

// The server uses '.' as the hierarchy delimiter under INBOX (checked 2026-12-22), so folders are INBOX.MailBridge.<name>.
const FOLDER_PREFIX = 'INBOX.MailBridge.';
const FOLDER_BY_CATEGORY = {
  nameire: 'nameire',
  order: 'order',
  inquiry: 'inquiry',
  complaint: 'complaint',
  other: 'other',
};
const RETENTION_DAYS = 30;

function folderFor(category) {
  return FOLDER_PREFIX + (FOLDER_BY_CATEGORY[category] || 'other');
}

const encodeWord = (s) => `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`;

// Build the raw RFC 822 text of the tagged copy. It is never sent; it is stored in a folder.
function buildRawReturn({ result, storeAddress, messageIdSeed, originalMessageId = '', now = new Date() }) {
  const h = result.mail.headers;
  if (h.From !== storeAddress) throw new Error('From must be the store mailbox');
  const bodyB64 = Buffer.from(result.mail.body, 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n').trimEnd();
  const lines = [
    `From: ${storeAddress}`,
    `To: ${storeAddress}`,
    h['Reply-To'] ? `Reply-To: ${h['Reply-To']}` : null,
    `Subject: ${encodeWord(h.Subject)}`,
    `Date: ${now.toUTCString()}`,
    `Message-ID: <mailbridge-${messageIdSeed}-${now.getTime()}@luna-luce.jp>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    originalMessageId ? `X-MailBridge-Original-Message-ID: ${originalMessageId}` : null,
    `X-MailBridge-Category: ${h['X-MailBridge-Category']}`,
    `X-MailBridge-Language: ${h['X-MailBridge-Language']}`,
    `X-MailBridge-Original-From: ${h['X-MailBridge-Original-From'] || ''}`,
  ].filter((l) => l !== null);
  return lines.filter((l) => l !== null).join('\r\n') + '\r\n\r\n' + bodyB64 + '\r\n';
}

// Messages (from a list with internalDate) older than the retention period. Count only; nothing is deleted here.
function selectOld(messages, now = new Date(), days = RETENTION_DAYS) {
  const cutoff = now.getTime() - days * 24 * 60 * 60 * 1000;
  return messages.filter((m) => m.internalDate && new Date(m.internalDate).getTime() < cutoff);
}

module.exports = { encodeWord, FOLDER_PREFIX, folderFor, buildRawReturn, selectOld, RETENTION_DAYS };

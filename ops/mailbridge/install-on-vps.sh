#!/bin/bash
# MailBridge をVPSに置く（繰り返し実行してよい）。パスワードは入れない。
# コードは /opt/mailbridge/code に置き直す。mailbridge.env は既にあれば上書きしない（パスワードを消さない）。
set -eu
ROOT=${MAILBRIDGE_ROOT:-/opt/mailbridge}
mkdir -p "$ROOT/code" "$ROOT/retention"
umask 077
cat > "$ROOT/code/package.json" <<'MBEOF_END'
{
  "name": "luna-luce-mailbridge",
  "private": true,
  "version": "0.1.0",
  "description": "MailBridge: classify and translate inbound mail, return a tagged copy. Sends nothing, stores nothing.",
  "scripts": {
    "test": "node --test"
  },
  "dependencies": {
    "imapflow": "^1.7.8"
  }
}
MBEOF_END
cat > "$ROOT/code/parse.cjs" <<'MBEOF_END'
'use strict';
// Minimal RFC 822 reader for inbound mail: headers, first text/plain part, base64 / quoted-printable.
// Pure functions. No network, no file writes. Multipart: uses the first text/plain part only.

function unfold(headerBlock) {
  return headerBlock.replace(/\r?\n[ \t]+/g, ' ');
}

function parseHeaders(block) {
  const headers = {};
  for (const line of unfold(block).split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const key = line.slice(0, i).trim().toLowerCase();
    if (!(key in headers)) headers[key] = line.slice(i + 1).trim();
  }
  return headers;
}

// Decode RFC 2047 encoded words in a header value (UTF-8 base64 'B' and quoted-printable 'Q').
function decodeWords(value = '') {
  return value.replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_, charset, enc, text) => {
    if (!/utf-?8|us-ascii/i.test(charset)) return text;
    if (enc.toUpperCase() === 'B') return Buffer.from(text, 'base64').toString('utf8');
    return decodeQP(text.replace(/_/g, ' '));
  }).replace(/\?=\s+=\?/g, '');
}

function decodeQP(text) {
  const bytes = [];
  const s = text.replace(/=\r?\n/g, '');
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(s.substr(i + 1, 2))) {
      bytes.push(parseInt(s.substr(i + 1, 2), 16));
      i += 2;
    } else {
      bytes.push(...Buffer.from(s[i], 'utf8'));
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

function decodeBody(body, encoding) {
  const enc = (encoding || '').toLowerCase();
  if (enc === 'base64') return Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8');
  if (enc === 'quoted-printable') return decodeQP(body);
  return body;
}

function parseContentType(value = '') {
  const [type, ...rest] = value.split(';');
  const params = {};
  for (const p of rest) {
    const m = p.match(/^\s*([^=]+)=\s*"?([^";]*)"?/);
    if (m) params[m[1].trim().toLowerCase()] = m[2];
  }
  return { type: type.trim().toLowerCase(), params };
}

// Returns { from, subject, body } with the sender address and the readable text.
function parseRawMessage(raw = '') {
  const split = raw.search(/\r?\n\r?\n/);
  const headerBlock = split < 0 ? raw : raw.slice(0, split);
  const rest = split < 0 ? '' : raw.slice(split).replace(/^\r?\n\r?\n/, '');
  const headers = parseHeaders(headerBlock);
  const from = decodeWords(headers.from || '');
  const subject = decodeWords(headers.subject || '');
  const ct = parseContentType(headers['content-type'] || 'text/plain');

  let body = '';
  if (ct.type.startsWith('multipart/') && ct.params.boundary) {
    const parts = rest.split('--' + ct.params.boundary);
    for (const part of parts) {
      const idx = part.search(/\r?\n\r?\n/);
      if (idx < 0) continue;
      const ph = parseHeaders(part.slice(0, idx));
      const pct = parseContentType(ph['content-type'] || 'text/plain');
      if (pct.type === 'text/plain') {
        body = decodeBody(part.slice(idx).replace(/^\r?\n\r?\n/, ''), ph['content-transfer-encoding']);
        break;
      }
    }
  } else {
    body = decodeBody(rest, headers['content-transfer-encoding']);
  }
  return { from, subject, body: body.replace(/\r\n/g, '\n').trim() };
}

module.exports = { parseRawMessage, decodeWords, decodeQP };
MBEOF_END
cat > "$ROOT/code/mailbridge.cjs" <<'MBEOF_END'
'use strict';
// MailBridge core: pure functions only. No network, no file writes, no storage.
// The translator is injected, so the same logic runs with a stub (tests) or a real API.

const CATEGORIES = {
  complaint: { label: 'クレーム', header: 'complaint' },
  nameire: { label: '名入れ確認', header: 'nameire' },
  order: { label: '注文・発送', header: 'order' },
  inquiry: { label: '問い合わせ', header: 'inquiry' },
  other: { label: 'その他', header: 'other' },
};

// Priority order: the first matching category wins.
const RULES = [
  ['complaint', /broken|damag|defect|late|not (?:yet )?(?:arrived|received)|refund|complain|disappoint|不良|破損|壊れ|遅れ|届かない|返金|クレーム/i],
  ['nameire', /\bname\b|spell|engrav|embroider|initial|名入れ|綴り|刺しゅう|刺繍|イニシャル|文字/i],
  ['order', /order|shipping|deliver|tracking|invoice|\bship|注文|発送|送り状|届く|配送/i],
  ['inquiry', /\?|question|how (?:do|can|much|long)|price|size|available|教えて|問い合わせ|質問|いくら|いつ/i],
];

function classify(subject = '', body = '') {
  const text = `${subject}\n${body}`;
  for (const [key, re] of RULES) {
    if (re.test(text)) return key;
  }
  return 'other';
}

// Language: 'ja' if Japanese script dominates, 'th' if Thai script is present, else 'foreign'.
function detectLanguage(text = '') {
  const jp = (text.match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/g) || []).length;
  const th = (text.match(/[\u0e00-\u0e7f]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  if (th > 0 && th >= jp) return 'th';
  if (jp > 0 && jp >= latin) return 'ja';
  if (latin > 0) return 'en';
  return jp > 0 ? 'ja' : 'unknown';
}

// Replace personal data with placeholders before any outside service sees the text.
// Returns the masked text and a map to restore the placeholders afterwards (kept in memory only).
function maskPersonal(text = '', knownNames = []) {
  const map = {};
  let n = 0;
  const put = (kind, value) => {
    n += 1;
    const key = `[[${kind}_${n}]]`;
    map[key] = value;
    return key;
  };
  let out = text;
  for (const name of knownNames.filter(Boolean)) {
    out = out.split(name).join(put('NAME', name));
  }
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => put('EMAIL', m));
  out = out.replace(/\+?\d[\d\s()-]{8,}\d/g, (m) => put('PHONE', m));
  out = out.replace(/〒?\d{3}-?\d{4}/g, (m) => put('POSTAL', m));
  return { masked: out, map };
}

function restorePersonal(text = '', map = {}) {
  let out = text;
  for (const [key, value] of Object.entries(map)) out = out.split(key).join(value);
  return out;
}

function extractAddress(value = '') {
  const m = String(value).match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  return m ? m[0] : '';
}

// Build the tagged copy that goes back to the store's return mailbox.
function buildReturnMail({ returnAddress, customerAddress, mailboxTag = 'info', subject, category, language, translatedBody, originalBody }) {
  if (!returnAddress) throw new Error('returnAddress is required');
  if (customerAddress && returnAddress.toLowerCase() === customerAddress.toLowerCase()) {
    throw new Error('return mail must not be sent from the customer address (spoofing risk)');
  }
  const cat = CATEGORIES[category] || CATEGORIES.other;
  const headers = {
    From: returnAddress,
    'Reply-To': customerAddress || '',
    Subject: `【${cat.label}・${mailboxTag}】Re: ${subject || ''}`.trim(),
    'X-MailBridge-Category': cat.header,
    'X-MailBridge-Language': language,
    'X-MailBridge-Original-From': customerAddress || '',
  };
  const lines = [];
  lines.push(`──── 元の差出人：${customerAddress || '不明'} ────`);
  if (language !== 'ja' && translatedBody) {
    lines.push('──── 日本語訳（MailBridge）────');
    lines.push(translatedBody);
  }
  lines.push('──── 原文 ────');
  lines.push(originalBody || '');
  return { headers, body: lines.join('\n') };
}

// Full pipeline for one message. `translator` is async (text, language) => japaneseText.
// Nothing is written anywhere; the caller decides what to do with the result.
async function processMessage({ subject = '', body = '', fromAddress = '', knownNames = [], returnAddress, translator, mailboxTag = 'info' }) {
  const language = detectLanguage(`${subject}\n${body}`);
  const category = classify(subject, body);
  let translatedBody = null;
  if (language !== 'ja' && translator) {
    const { masked, map } = maskPersonal(body, knownNames);
    const translatedMasked = await translator(masked, language);
    translatedBody = restorePersonal(translatedMasked, map);
  }
  const mail = buildReturnMail({
    returnAddress,
    customerAddress: extractAddress(fromAddress),
    mailboxTag,
    subject,
    category,
    language,
    translatedBody,
    originalBody: body,
  });
  return { language, category, translated: translatedBody !== null, mail };
}

module.exports = { CATEGORIES, classify, detectLanguage, maskPersonal, restorePersonal, extractAddress, buildReturnMail, processMessage };
MBEOF_END
cat > "$ROOT/code/translator.cjs" <<'MBEOF_END'
'use strict';
// Translation via the Anthropic Messages API. Needs ANTHROPIC_API_KEY in the environment; never prints it.
function makeAnthropicTranslator(apiKey, model) {
  return async (text, language) => {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        messages: [{ role: 'user', content: `Translate the following ${language} customer email into natural Japanese. Keep placeholders like [[EMAIL_1]] exactly as they are. Output only the translation.\n\n${text}` }],
      }),
    });
    if (!res.ok) throw new Error(`translation failed: HTTP ${res.status}`);
    const json = await res.json();
    return json.content.filter((c) => c.type === 'text').map((c) => c.text).join('');
  };
}

// Node gives each address only 250ms to connect before giving up. From the VPS, Google sometimes takes
// longer over IPv4 (and the container has no IPv6), so every request failed with ETIMEDOUT.
require('node:net').setDefaultAutoSelectFamilyAttemptTimeout(5000);

// Google Cloud Translation (v2). The key goes in a header so it never appears in a URL or log.
// HTML mode lets the masked placeholders be marked as "do not translate".
const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unescapeHtml = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
  return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
});

function makeGoogleTranslator(apiKey) {
  return async (text) => {
    const q = escapeHtml(text.replace(/\r\n?/g, '\n'))
      .replace(/\[\[[A-Z]+_\d+\]\]/g, '<span translate="no">$&</span>')
      .replace(/\n/g, '<br>');
    const res = await fetch('https://translation.googleapis.com/language/translate/v2', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ q, target: 'ja', format: 'html' }),
    });
    if (!res.ok) throw new Error(`translation failed: HTTP ${res.status}`);
    const out = (await res.json()).data.translations[0].translatedText;
    return unescapeHtml(out.replace(/\s*<br\s*\/?>\s*/gi, '\n').replace(/<\/?span[^>]*>/gi, ''));
  };
}

// Google if its key is set, otherwise Anthropic, otherwise no translation.
function translatorFromEnv(env = process.env) {
  if (env.GOOGLE_TRANSLATE_API_KEY) return makeGoogleTranslator(env.GOOGLE_TRANSLATE_API_KEY);
  if (env.ANTHROPIC_API_KEY) return makeAnthropicTranslator(env.ANTHROPIC_API_KEY, env.MAILBRIDGE_MODEL || 'claude-haiku-5-5');
  return null;
}

module.exports = { makeAnthropicTranslator, makeGoogleTranslator, translatorFromEnv };
MBEOF_END
cat > "$ROOT/code/dryrun.cjs" <<'MBEOF_END'
'use strict';
// Dry run: read one saved .eml file, classify it, and print the return mail to stdout.
// Sends nothing and writes no files. Translation runs only if GOOGLE_TRANSLATE_API_KEY or ANTHROPIC_API_KEY is set
// (the key is read from the environment and never printed).
const fs = require('fs');
const path = require('path');
const { parseRawMessage } = require('./parse.cjs');
const { processMessage } = require('./mailbridge.cjs');
const { translatorFromEnv } = require('./translator.cjs');

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error('usage: node dryrun.cjs <message.eml>');
  const parsed = parseRawMessage(fs.readFileSync(path.resolve(file), 'utf8'));
  const translator = translatorFromEnv();
  const result = await processMessage({
    subject: parsed.subject,
    body: parsed.body,
    fromAddress: parsed.from,
    knownNames: (process.env.MAILBRIDGE_KNOWN_NAMES || '').split(',').filter(Boolean),
    returnAddress: process.env.MAILBRIDGE_RETURN_ADDRESS || 'mailbridge@luna-luce.jp',
    translator,
  });
  const summary = { language: result.language, category: result.category, translated: result.translated, translator: translator ? 'api' : 'none (no key)' };
  console.log(JSON.stringify(summary, null, 2));
  console.log('---');
  console.log(Object.entries(result.mail.headers).map(([k, v]) => `${k}: ${v}`).join('\n'));
  console.log('');
  console.log(result.mail.body);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
MBEOF_END
cat > "$ROOT/code/inbox-check.cjs" <<'MBEOF_END'
'use strict';
// Reads unseen mail in the MailBridge inbox on the VPS, classifies it, and reports.
// READ ONLY: fetches with peek (no \Seen flag change), never deletes, moves or sends.
// Output: one summary line per message. Use --show to print the return mail (contains customer text).
// Credentials come only from environment variables; they are never printed.
const { ImapFlow } = require('imapflow');
const { parseRawMessage } = require('./parse.cjs');
const { processMessage } = require('./mailbridge.cjs');

function requireEnv(name) {
  const v = process.env[name];
  if (!v) throw new Error(`missing environment variable ${name}`);
  return v;
}

async function main() {
  const show = process.argv.includes('--show');
  const client = new ImapFlow({
    host: requireEnv('MAILBRIDGE_IMAP_HOST'),
    port: Number(process.env.MAILBRIDGE_IMAP_PORT || 993),
    secure: true,
    auth: { user: requireEnv('MAILBRIDGE_IMAP_USER'), pass: requireEnv('MAILBRIDGE_IMAP_PASS') },
    logger: false,
  });
  const returnAddress = process.env.MAILBRIDGE_RETURN_ADDRESS || 'mailbridge@luna-luce.jp';
  const knownNames = (process.env.MAILBRIDGE_KNOWN_NAMES || '').split(',').filter(Boolean);
  const translator = require('./translator.cjs').translatorFromEnv();

  await client.connect();
  const lock = await client.getMailboxLock('INBOX', { readOnly: true });
  try {
    const uids = await client.search({ seen: false }, { uid: true });
    console.log(JSON.stringify({ unseen: uids.length }));
    for (const uid of uids) {
      const msg = await client.fetchOne(uid, { source: true }, { uid: true });
      const parsed = parseRawMessage(msg.source.toString('utf8'));
      const result = await processMessage({
        subject: parsed.subject,
        body: parsed.body,
        fromAddress: parsed.from,
        knownNames,
        returnAddress,
        translator,
      });
      console.log(JSON.stringify({ uid, language: result.language, category: result.category, translated: result.translated }));
      if (show) {
        console.log(Object.entries(result.mail.headers).map(([k, v]) => `${k}: ${v}`).join('\n'));
        console.log(result.mail.body);
      }
    }
  } finally {
    lock.release();
    await client.logout();
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
MBEOF_END
cat > "$ROOT/code/filing.cjs" <<'MBEOF_END'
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
function buildRawReturn({ result, storeAddress, messageIdSeed, now = new Date() }) {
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
    `X-MailBridge-Category: ${h['X-MailBridge-Category']}`,
    `X-MailBridge-Language: ${h['X-MailBridge-Language']}`,
    `X-MailBridge-Original-From: ${h['X-MailBridge-Original-From'] || ''}`,
  ].filter((l) => l !== null);
  return lines.join('\r\n') + '\r\n\r\n' + bodyB64 + '\r\n';
}

// Messages (from a list with internalDate) older than the retention period. Count only; nothing is deleted here.
function selectOld(messages, now = new Date(), days = RETENTION_DAYS) {
  const cutoff = now.getTime() - days * 24 * 60 * 60 * 1000;
  return messages.filter((m) => m.internalDate && new Date(m.internalDate).getTime() < cutoff);
}

module.exports = { FOLDER_PREFIX, folderFor, buildRawReturn, selectOld, RETENTION_DAYS };
MBEOF_END
cat > "$ROOT/code/file-replies.cjs" <<'MBEOF_END'
'use strict';
// Plan A runner. Default is DRY RUN (reads and prints, writes nothing).
//   node file-replies.cjs            -> dry run: shows what would be filed and counts old originals
//   node file-replies.cjs --write    -> files each new reply into MailBridge/<category> and marks the original as read
// Never deletes anything. Retention deletion is a separate, later step after the owner confirms.
const { ImapFlow } = require('imapflow');
const { parseRawMessage } = require('./parse.cjs');
const { processMessage } = require('./mailbridge.cjs');
const { translatorFromEnv } = require('./translator.cjs');
const { folderFor, buildRawReturn, selectOld, FOLDER_PREFIX, RETENTION_DAYS } = require('./filing.cjs');

function requireEnv(name) {
  const v = process.env[name];
  if (!v) throw new Error(`missing environment variable ${name}`);
  return v;
}

// Core loop, separated from the connection so it can be tested with a fake client.
async function fileNewReplies(client, { write, storeAddress, knownNames = [], translator = null, now = new Date() }) {
  const uids = await client.search({ seen: false }, { uid: true });
  const report = [];
  for (const uid of uids) {
    const msg = await client.fetchOne(uid, { source: true }, { uid: true });
    const parsed = parseRawMessage(msg.source.toString('utf8'));
    const result = await processMessage({
      subject: parsed.subject, body: parsed.body, fromAddress: parsed.from,
      knownNames, returnAddress: storeAddress, translator,
    });
    const folder = folderFor(result.category);
    const row = { uid, category: result.category, language: result.language, folder, filed: false };
    if (write) {
      const raw = buildRawReturn({ result, storeAddress, messageIdSeed: uid, now });
      await ensureFolder(client, folder);
      await client.append(folder, raw, ['\\Seen'], now);
      await client.messageFlagsAdd(uid, ['\\Seen'], { uid: true });
      row.filed = true;
    }
    report.push(row);
  }
  return report;
}

// Creates the folder and any missing parents (e.g. INBOX.MailBridge before INBOX.MailBridge.nameire).
async function ensureFolder(client, path) {
  const have = new Set((await client.list()).map((f) => f.path));
  const parts = path.split('.');
  let cur = parts[0];
  for (let i = 1; i < parts.length; i++) {
    cur = cur + '.' + parts[i];
    if (!have.has(cur)) {
      await client.mailboxCreate(cur);
      have.add(cur);
    }
  }
}

// Count-only: lists old messages in INBOX and in MailBridge/* folders. Nothing is changed.
async function countOldOriginals(client, now = new Date()) {
  const counts = {};
  const folders = ['INBOX', ...(await client.list()).map((f) => f.path).filter((p) => p.startsWith(FOLDER_PREFIX))];
  for (const path of folders) {
    const lock = await client.getMailboxLock(path, { readOnly: true });
    try {
      const msgs = [];
      for await (const m of client.fetch('1:*', { uid: true, internalDate: true })) msgs.push({ uid: m.uid, internalDate: m.internalDate });
      counts[path] = { total: msgs.length, olderThanRetention: selectOld(msgs, now, RETENTION_DAYS).length };
    } finally {
      lock.release();
    }
  }
  return counts;
}

async function main() {
  const write = process.argv.includes('--write');
  const storeAddress = process.env.MAILBRIDGE_RETURN_ADDRESS || 'mailbridge@luna-luce.jp';
  const client = new ImapFlow({
    host: requireEnv('MAILBRIDGE_IMAP_HOST'), port: Number(process.env.MAILBRIDGE_IMAP_PORT || 993), secure: true,
    auth: { user: requireEnv('MAILBRIDGE_IMAP_USER'), pass: requireEnv('MAILBRIDGE_IMAP_PASS') }, logger: false,
  });
  const knownNames = (process.env.MAILBRIDGE_KNOWN_NAMES || '').split(',').filter(Boolean);
  const translator = translatorFromEnv();
  await client.connect();
  try {
    const lock = await client.getMailboxLock('INBOX', { readOnly: !write });
    let rows;
    try {
      rows = await fileNewReplies(client, { write, storeAddress, knownNames, translator });
    } finally {
      lock.release();
    }
    console.log(JSON.stringify({ mode: write ? 'write' : 'dry-run', newMessages: rows.length, items: rows }));
    console.log(JSON.stringify({ retentionCount: await countOldOriginals(client), retentionDays: RETENTION_DAYS, deleted: 0 }));
  } finally {
    await client.logout();
  }
}

if (require.main === module) {
  main().catch((e) => { console.error("ERROR", e.name, e.message, JSON.stringify(e.responseText || e.serverResponseCode || ""), e.stack); process.exit(1); });
}

module.exports = { fileNewReplies, countOldOriginals };
MBEOF_END
cat > "$ROOT/code/retention.cjs" <<'MBEOF_END'
'use strict';
// 30-day retention for original mail (and the filed copies, which also contain the original text).
// Default: LIST ONLY. Writes a candidate file and deletes nothing.
// Delete: only with --delete --approved <file>. It deletes just the entries in that approved file,
// and only if each one still matches (folder, uid, Message-ID) and is still older than the retention period.
const fs = require('fs');
const { ImapFlow } = require('imapflow');
const { selectOld, RETENTION_DAYS, FOLDER_PREFIX } = require('./filing.cjs');

// Pure: which approved entries are still safe to delete right now.
function checkApproved(approved, current, now = new Date(), days = RETENTION_DAYS) {
  const cutoff = now.getTime() - days * 24 * 60 * 60 * 1000;
  const key = (e) => `${e.folder}|${e.uid}|${e.messageId}`;
  const live = new Set(current.map(key));
  const ok = [];
  const rejected = [];
  for (const e of approved) {
    const t = new Date(e.internalDate).getTime();
    if (!live.has(key(e))) rejected.push({ ...e, reason: 'changed or gone' });
    else if (!(t < cutoff)) rejected.push({ ...e, reason: 'not older than retention' });
    else ok.push(e);
  }
  return { ok, rejected };
}

async function listFolders(client) {
  return ['INBOX', ...(await client.list()).map((f) => f.path).filter((p) => p.startsWith(FOLDER_PREFIX))];
}

// Collect messages (uid, Message-ID, internalDate, subject) per folder, read-only.
async function collect(client) {
  const rows = [];
  for (const folder of await listFolders(client)) {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      for await (const m of client.fetch('1:*', { uid: true, internalDate: true, envelope: true })) {
        rows.push({ folder, uid: m.uid, messageId: m.envelope.messageId || '', internalDate: m.internalDate, subject: m.envelope.subject || '' });
      }
    } finally {
      lock.release();
    }
  }
  return rows;
}

async function plan(client, now = new Date()) {
  const rows = await collect(client);
  const old = selectOld(rows.map((r) => ({ ...r, internalDate: r.internalDate })), now).map((r) => rows.find((x) => x.folder === r.folder && x.uid === r.uid));
  return old.map((r) => ({ folder: r.folder, uid: r.uid, messageId: r.messageId, internalDate: new Date(r.internalDate).toISOString(), subject: r.subject }));
}

async function deleteApproved(client, approved, now = new Date()) {
  const current = await collect(client);
  const { ok, rejected } = checkApproved(approved, current, now);
  const byFolder = new Map();
  for (const e of ok) byFolder.set(e.folder, [...(byFolder.get(e.folder) || []), e.uid]);
  const deleted = [];
  for (const [folder, uids] of byFolder) {
    const lock = await client.getMailboxLock(folder);
    try {
      await client.messageDelete(uids.join(','), { uid: true });
      deleted.push({ folder, count: uids.length });
    } finally {
      lock.release();
    }
  }
  return { deleted, rejected };
}

function connect() {
  const need = (n) => { if (!process.env[n]) throw new Error(`missing environment variable ${n}`); return process.env[n]; };
  return new ImapFlow({
    host: need('MAILBRIDGE_IMAP_HOST'), port: Number(process.env.MAILBRIDGE_IMAP_PORT || 993), secure: true,
    auth: { user: need('MAILBRIDGE_IMAP_USER'), pass: need('MAILBRIDGE_IMAP_PASS') }, logger: false,
  });
}

async function main() {
  const args = process.argv.slice(2);
  const client = connect();
  await client.connect();
  try {
    if (args[0] === '--delete') {
      const file = args[args.indexOf('--approved') + 1];
      if (!file || file.startsWith('--')) throw new Error('usage: --delete --approved <file>');
      const approved = JSON.parse(fs.readFileSync(file, 'utf8'));
      const result = await deleteApproved(client, approved);
      console.log(JSON.stringify({ mode: 'delete', approvedCount: approved.length, deleted: result.deleted, rejectedCount: result.rejected.length, rejected: result.rejected.map((r) => ({ folder: r.folder, uid: r.uid, reason: r.reason })) }));
    } else {
      const candidates = await plan(client);
      const out = process.env.MAILBRIDGE_RETENTION_OUT || '/opt/mailbridge/retention/candidates.json';
      fs.mkdirSync(require('path').dirname(out), { recursive: true });
      fs.writeFileSync(out, JSON.stringify(candidates, null, 2));
      fs.chmodSync(out, 0o600);
      const byFolder = {};
      for (const c of candidates) byFolder[c.folder] = (byFolder[c.folder] || 0) + 1;
      console.log(JSON.stringify({ mode: 'list-only', deleted: 0, retentionDays: RETENTION_DAYS, candidateCount: candidates.length, byFolder, candidateFile: out }));
    }
  } finally {
    await client.logout();
  }
}

if (require.main === module) {
  main().catch((e) => { console.error('ERROR', e.message); process.exit(1); });
}

module.exports = { checkApproved, plan, deleteApproved };
MBEOF_END
if [ ! -f "$ROOT/mailbridge.env" ]; then
cat > "$ROOT/mailbridge.env" <<'MBEOF_END'
MAILBRIDGE_IMAP_HOST=sv42.sixcore.ne.jp
MAILBRIDGE_IMAP_PORT=993
MAILBRIDGE_IMAP_USER=mailbridge@luna-luce.jp
MAILBRIDGE_IMAP_PASS=
MAILBRIDGE_RETURN_ADDRESS=mailbridge@luna-luce.jp
MAILBRIDGE_KNOWN_NAMES=
MBEOF_END
fi
chmod 600 "$ROOT/mailbridge.env"
echo "配置しました: $ROOT/code"

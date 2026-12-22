#!/bin/bash
# MailBridge をVPSに置く（一度だけ実行）。パスワードは入れない。
# 作るもの：/opt/mailbridge/code（コード）と /opt/mailbridge/mailbridge.env（設定。権限600。パスワードの行は空）
# 既に mailbridge.env がある場合は上書きしない。コードは毎回置き直す（読むだけの処理なので安全）。
set -eu
ROOT=${MAILBRIDGE_ROOT:-/opt/mailbridge}
mkdir -p "$ROOT/code"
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

module.exports = { makeAnthropicTranslator };
MBEOF_END
cat > "$ROOT/code/dryrun.cjs" <<'MBEOF_END'
'use strict';
// Dry run: read one saved .eml file, classify it, and print the return mail to stdout.
// Sends nothing and writes no files. Translation runs only if ANTHROPIC_API_KEY is set
// (the key is read from the environment and never printed).
const fs = require('fs');
const path = require('path');
const { parseRawMessage } = require('./parse.cjs');
const { processMessage } = require('./mailbridge.cjs');
const { makeAnthropicTranslator } = require('./translator.cjs');

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error('usage: node dryrun.cjs <message.eml>');
  const parsed = parseRawMessage(fs.readFileSync(path.resolve(file), 'utf8'));
  const key = process.env.ANTHROPIC_API_KEY;
  const translator = key ? makeAnthropicTranslator(key, process.env.MAILBRIDGE_MODEL || 'claude-haiku-5-5') : null;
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
  const translator = process.env.ANTHROPIC_API_KEY
    ? require('./translator.cjs').makeAnthropicTranslator(process.env.ANTHROPIC_API_KEY, process.env.MAILBRIDGE_MODEL || 'claude-haiku-5-5')
    : null;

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
echo "配置しました: $ROOT/code と $ROOT/mailbridge.env（権限600）"
echo "次は、パスワードを1行入れるコマンドを実行してください。"

'use strict';
// Reply drafts: turn a staff member's Japanese draft into a draft in the customer's language.
// Pure functions plus an injected translate(text, target) -> { text, detected }. Nothing here sends mail.
const crypto = require('node:crypto');
const { decodeWords, decodeQP } = require('./parse.cjs');
const { maskPersonal, restorePersonal, extractAddress } = require('./mailbridge.cjs');
const { encodeWord } = require('./filing.cjs');

const MARK = '【翻訳】';
const ORIGINAL_RULE = '──── 原文 ────';

class Skip extends Error {}
const skip = (reason) => { throw new Skip(reason); };

function splitMessage(raw) {
  const at = raw.search(/\r?\n\r?\n/);
  const head = (at < 0 ? raw : raw.slice(0, at)).replace(/\r?\n[ \t]+/g, ' ');
  const headers = {};
  for (const line of head.split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] ??= line.slice(i + 1).trim();
  }
  return { headers, body: at < 0 ? '' : raw.slice(at).replace(/^\r?\n\r?\n/, '') };
}

function decodeText(body, encoding = '') {
  const enc = encoding.toLowerCase();
  if (enc === 'base64') return Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8');
  if (enc === 'quoted-printable') return decodeQP(body);
  return body;
}

// RFC 3676 "format=flowed" (Thunderbird's plain text): a trailing space means the line continues.
function unflow(text, delsp) {
  const out = [];
  let open = false;
  let openDepth = 0;
  for (let line of text.split('\n')) {
    const depth = /^>*/.exec(line)[0].length;
    line = line.slice(depth).replace(/^ /, '');
    const flowed = line.endsWith(' ') && line !== '-- ';
    const piece = flowed && delsp ? line.slice(0, -1) : line;
    if (open && depth === openDepth && line !== '-- ') out[out.length - 1] += piece;
    else out.push(depth ? '>'.repeat(depth) + ' ' + piece : piece);
    open = flowed;
    openDepth = depth;
  }
  return out.join('\n');
}

// Is this draft one we may translate? Returns null for drafts without the mark (leave them alone).
function readDraft(raw) {
  const { headers, body } = splitMessage(raw);
  const subject = decodeWords(headers.subject || '').trim();
  if (!subject.startsWith(MARK)) return null;
  const type = headers['content-type'] || 'text/plain';
  if (!/^\s*text\/plain/i.test(type)) skip('テキスト形式ではない（HTMLまたは添付あり）');
  const charset = /charset="?([^";\s]+)/i.exec(type)?.[1] || 'us-ascii';
  if (!/^(utf-8|us-ascii)$/i.test(charset)) skip(`文字コードがUTF-8ではない（${charset}）`);
  let text = decodeText(body, headers['content-transfer-encoding']).replace(/\r\n?/g, '\n');
  if (/format="?flowed/i.test(type)) text = unflow(text, /delsp="?yes/i.test(type));
  return { headers, subject, text };
}

// Split into the staff member's own words and the signature. Quoted text is dropped:
// a quote of the MailBridge copy contains internal labels and the Japanese translation.
function ownWords(text) {
  const lines = text.split('\n');
  const sigAt = lines.findIndex((l) => l === '-- ');
  const signature = sigAt < 0 ? '' : lines.slice(sigAt).filter((l) => !l.startsWith('>')).join('\n').trimEnd();
  let main = sigAt < 0 ? lines : lines.slice(0, sigAt);
  const cut = main.findIndex((l) => /^-{3,}\s*(Original Message|元のメッセージ|転送|Forwarded)/i.test(l));
  if (cut >= 0) main = main.slice(0, cut);
  const kept = [];
  for (let i = 0; i < main.length; i++) {
    if (main[i].startsWith('>')) continue;
    const next = main.slice(i + 1).find((l) => l.trim() !== '');
    if (next?.startsWith('>') && /(wrote|書きました|さんは書きました)\s*[:：]?\s*$|^On .+[:：]\s*$|^\d{4}[/年].+[:：]\s*$/.test(main[i])) continue;
    kept.push(main[i]);
  }
  const words = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (words.includes(ORIGINAL_RULE) || words.includes('（MailBridge）')) skip('社内用のコピーの文が本文に混じっている');
  return { words, signature };
}

// Hide {{keep as is}} words and personal data, translate, put them back. Losing any of them is an error.
async function translateProtected(translate, text, target, knownNames = []) {
  const keep = {};
  let n = 0;
  const marked = text.replace(/\{\{([\s\S]*?)\}\}/g, (_, value) => {
    const key = `[[KEEP_${++n}]]`;
    keep[key] = value;
    return key;
  });
  if (marked.includes('{{') || marked.includes('}}')) skip('{{ }} の閉じ忘れがある');
  const { masked, map } = maskPersonal(marked, knownNames);
  const got = await translate(masked, target);
  const all = { ...map, ...keep };
  for (const key of Object.keys(all)) {
    if (!got.text.includes(key)) skip('訳の中で伏せ字が壊れたため中止');
  }
  // Google leaves a space between a protected word and the punctuation that follows it.
  const tidied = got.text.replace(/(\]\]) +(?=[.,;:!?。、，！？])/g, '$1');
  return { text: restorePersonal(restorePersonal(tidied, map), keep), detected: got.detected };
}

// The customer's language, from the original text stored in the MailBridge copy.
async function customerLanguage(translate, copyRaw, knownNames = []) {
  const { headers, body } = splitMessage(copyRaw);
  const text = decodeText(body, headers['content-transfer-encoding']).replace(/\r\n?/g, '\n');
  const at = text.indexOf(ORIGINAL_RULE);
  const original = at < 0 ? '' : text.slice(at + ORIGINAL_RULE.length).trim();
  if (!original) skip('お客様の原文が見つからない');
  const { masked } = maskPersonal(original.slice(0, 1000), knownNames);
  const { detected } = await translate(masked, 'ja');
  if (!detected || detected === 'und') skip('お客様の言語が分からない');
  if (detected === 'ja') skip('お客様の原文が日本語なので訳さない');
  return {
    language: detected,
    originalMessageId: headers['x-mailbridge-original-message-id'] || '',
    customer: extractAddress(headers['x-mailbridge-original-from'] || ''),
  };
}

// Drop the mark and the internal labels that a reply to a MailBridge copy carries.
function cleanSubject(subject) {
  return subject
    .replace(/【翻訳】|【[^】]*・info】/g, '')
    .replace(/^(\s*re\s*[:：])(\s*re\s*[:：])+/i, '$1')
    .trim();
}

const hasJapanese = (s) => /[\u3040-\u30ff\u3400-\u9fff]/.test(s);

const base64Body = (text) => Buffer.from(text, 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n').trimEnd();

function rawMessage(headers, body) {
  return [
    ...headers.filter(([, v]) => v).map(([k, v]) => `${k}: ${String(v).replace(/[\r\n]+/g, ' ')}`),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
  ].join('\r\n') + '\r\n\r\n' + base64Body(body) + '\r\n';
}

const sourceId = (raw) => crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24);

// Build the translated draft and the back-translation note for one marked draft.
async function buildReply({ raw, draft, copyRaw, translate, storeAddress, checkAddress, knownNames = [], now = new Date() }) {
  const h = draft.headers;
  if (extractAddress(h.from).toLowerCase() !== storeAddress.toLowerCase()) skip(`差出人が ${storeAddress} ではない`);
  const to = extractAddress(h.to || '').toLowerCase();
  if (!to) skip('宛先がない');
  if (to === storeAddress.toLowerCase() || to === checkAddress.toLowerCase()) skip('宛先がお店のアドレスになっている');
  const { words, signature } = ownWords(draft.text);
  if (!words) skip('本文がない');

  const { language, originalMessageId, customer } = await customerLanguage(translate, copyRaw, knownNames);
  if (customer && customer.toLowerCase() !== to) skip('宛先が、返信元のお客様と違う');

  const body = (await translateProtected(translate, words, language, knownNames)).text;
  let subject = cleanSubject(draft.subject);
  // Translate only what follows "Re:", which mail programs expect to stay as it is.
  const [, re = '', rest = subject] = /^(\s*re\s*[:：]\s*)?([\s\S]*)$/i.exec(subject) || [];
  if (hasJapanese(rest)) subject = re + (await translateProtected(translate, rest, language, knownNames)).text;
  const back = (await translateProtected(translate, body, 'ja', knownNames)).text;

  const source = sourceId(raw);
  const domain = storeAddress.split('@')[1];
  const reply = rawMessage([
    ['From', h.from], ['To', h.to], ['Cc', h.cc], ['Bcc', h.bcc],
    ['Subject', encodeWord(subject)],
    ['Date', now.toUTCString()],
    ['Message-ID', `<mailbridge-draft-${source}@${domain}>`],
    ['In-Reply-To', originalMessageId], ['References', originalMessageId],
    ['X-Identity-Key', h['x-identity-key']], ['X-Account-Key', h['x-account-key']],
    ['X-Mozilla-Draft-Info', h['x-mozilla-draft-info']],
    ['X-MailBridge-Source', source],
  ], signature ? `${body}\n\n${signature}\n` : `${body}\n`);

  const check = rawMessage([
    ['From', checkAddress], ['To', checkAddress],
    ['Subject', encodeWord(`【訳し戻し・${language}】${subject}`)],
    ['Date', now.toUTCString()],
    ['Message-ID', `<mailbridge-check-${source}@${domain}>`],
    ['X-MailBridge-Source', source],
  ], [
    `宛先：${to}`,
    `言語：${language}`,
    '意味がずれていないか、下の「訳し戻し」を「書いた日本語」と比べてください。',
    '', '──── 書いた日本語 ────', words,
    '', '──── 訳し戻し（機械翻訳） ────', back,
    '', '──── 送る下書きの訳文 ────', body,
  ].join('\n') + '\n');

  return { source, language, reply, check };
}

module.exports = { MARK, Skip, splitMessage, unflow, readDraft, ownWords, translateProtected, customerLanguage, cleanSubject, buildReply };

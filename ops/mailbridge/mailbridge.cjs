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
  ['complaint', /broken|damag|defect|\blate\b|not (?:yet )?(?:arrived|received)|refund|complain|disappoint|不良|破損|壊れ|遅れ|届かない|返金|クレーム/i],
  ['nameire', /\bname\b|spell|engrav|embroider|initial|名入れ|綴り|刺しゅう|刺繍|イニシャル|文字/i],
  ['order', /order|shipping|deliver|tracking|invoice|\bship|注文|発送|送り状|届く|配送/i],
  ['inquiry', /\?|？|question|how (?:do|can|much|long)|price|size|available|教えて|問い合わせ|質問|いくら|いつ/i],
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
  // 仮名が1文字もない漢字の文は中国語とみて、訳に回す。
  const japanese = /[\u3040-\u30ff]/.test(text) ? 'ja' : 'zh';
  if (th > 0 && th >= jp) return 'th';
  if (jp > 0 && jp >= latin) return japanese;
  if (latin > 0) return 'en';
  return jp > 0 ? japanese : 'unknown';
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
    if (!out.includes(name)) continue; // 文にない名前の伏せ字は作らない（訳のあと「壊れた」と誤判定するため）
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

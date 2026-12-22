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
  const messageId = /<[^<>\s]+>/.exec(headers['message-id'] || '')?.[0] || '';
  return { from, subject, messageId, body: body.replace(/\r\n/g, '\n').trim() };
}

module.exports = { parseRawMessage, decodeWords, decodeQP };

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

function makeGoogleClient(apiKey) {
  return async (text, target) => {
    const q = escapeHtml(text.replace(/\r\n?/g, '\n'))
      .replace(/\[\[[A-Z]+_\d+\]\]/g, '<span translate="no">$&</span>')
      .replace(/\n/g, '<br>');
    const res = await fetch('https://translation.googleapis.com/language/translate/v2', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ q, target, format: 'html' }),
    });
    if (!res.ok) throw new Error(`translation failed: HTTP ${res.status}`);
    const got = (await res.json()).data.translations[0];
    return {
      text: unescapeHtml(got.translatedText.replace(/\s*<br\s*\/?>\s*/gi, '\n').replace(/<\/?span[^>]*>/gi, '')),
      detected: got.detectedSourceLanguage || null,
    };
  };
}

function makeGoogleTranslator(apiKey) {
  const google = makeGoogleClient(apiKey);
  return async (text) => (await google(text, 'ja')).text;
}

// Google if its key is set, otherwise Anthropic, otherwise no translation.
function translatorFromEnv(env = process.env) {
  if (env.GOOGLE_TRANSLATE_API_KEY) return makeGoogleTranslator(env.GOOGLE_TRANSLATE_API_KEY);
  if (env.ANTHROPIC_API_KEY) return makeAnthropicTranslator(env.ANTHROPIC_API_KEY, env.MAILBRIDGE_MODEL || 'claude-haiku-5-5');
  return null;
}

module.exports = { makeAnthropicTranslator, makeGoogleClient, makeGoogleTranslator, translatorFromEnv };

'use strict';
// Dry run: read one saved .eml file, classify it, and print the return mail to stdout.
// Sends nothing and writes no files. Translation runs only if ANTHROPIC_API_KEY is set
// (the key is read from the environment and never printed).
const fs = require('fs');
const path = require('path');
const { parseRawMessage } = require('./parse.cjs');
const { processMessage } = require('./mailbridge.cjs');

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

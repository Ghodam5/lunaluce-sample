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

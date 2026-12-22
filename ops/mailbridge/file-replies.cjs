'use strict';
// Plan A runner. Default is DRY RUN (reads and prints, writes nothing).
//   node file-replies.cjs            -> dry run: shows what would be filed and counts old originals
//   node file-replies.cjs --write    -> files each new reply into MailBridge/<category> and marks the original as read
// Never deletes anything. Retention deletion is a separate, later step after the owner confirms.
const { ImapFlow } = require('imapflow');
const { parseRawMessage } = require('./parse.cjs');
const { processMessage } = require('./mailbridge.cjs');
const { makeAnthropicTranslator } = require('./translator.cjs');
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
  const translator = process.env.ANTHROPIC_API_KEY
    ? makeAnthropicTranslator(process.env.ANTHROPIC_API_KEY, process.env.MAILBRIDGE_MODEL || 'claude-haiku-5-5') : null;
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

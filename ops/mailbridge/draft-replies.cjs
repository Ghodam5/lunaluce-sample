'use strict';
// Runner for reply drafts. Default is a dry run (reads only, translates nothing, writes nothing).
//   node draft-replies.cjs          -> counts marked drafts
//   node draft-replies.cjs --write  -> creates translated drafts and moves the Japanese ones aside
// Touches only the Drafts folder (and one subfolder of it) on the store account. Sends nothing, deletes nothing.
const { MARK, Skip, readDraft, buildReply, splitMessage } = require('./reply-draft.cjs');
const { FOLDER_PREFIX } = require('./filing.cjs');
const { makeGoogleClient } = require('./translator.cjs');

const BACKUP_NAME = 'MailBridge-JA';
const CHECK_FOLDER = FOLDER_PREFIX + 'check';
const MIN_AGE_MS = 60 * 1000;

async function withMailbox(client, path, readOnly, fn) {
  const lock = await client.getMailboxLock(path, { readOnly });
  try { return await fn(); } finally { lock.release(); }
}

async function findDrafts(client) {
  const box = (await client.list()).find((f) => f.specialUse === '\\Drafts');
  if (!box) throw new Error('下書きフォルダーが見つからない');
  return box;
}

// The MailBridge copy that the draft replies to (looked up by Message-ID).
async function findCopy(check, draftHeaders) {
  const ids = `${draftHeaders['in-reply-to'] || ''} ${draftHeaders.references || ''}`.match(/<mailbridge-\d+-\d+@[^<>\s]+>/g);
  if (!ids) return null;
  const folders = (await check.list()).map((f) => f.path).filter((p) => p.startsWith(FOLDER_PREFIX) && p !== CHECK_FOLDER);
  for (const path of folders) {
    const found = await withMailbox(check, path, true, async () => {
      const uids = await check.search({ header: { 'message-id': ids.at(-1) } }, { uid: true });
      return uids?.length ? (await check.fetchOne(uids[0], { source: true }, { uid: true })).source.toString('utf8') : null;
    });
    if (found) return found;
  }
  return null;
}

async function appendOnce(client, path, source, raw, flags, now) {
  const exists = () => withMailbox(client, path, true, async () =>
    (await client.search({ header: { 'x-mailbridge-source': source }, deleted: false }, { uid: true }))?.length > 0);
  if (await exists()) return false;
  // Open the folder for writing first: with a read-only folder selected, imapflow silently drops the flags.
  await withMailbox(client, path, false, () => client.append(path, raw, flags, now));
  if (!(await exists())) throw new Error(`書き込みを読み戻せない：${path}`);
  return true;
}

// Move one draft aside without ever losing it. Without the MOVE command, imapflow's own fallback removes
// the original even when the copy failed, so copy, read the copy back, and only then remove the original.
async function moveAside(client, from, to, uid, raw) {
  if (client.capabilities.has('MOVE')) {
    const moved = await withMailbox(client, from, false, () => client.messageMove(uid, to, { uid: true }));
    if (!moved) throw new Error('控えへの移動に失敗');
    return;
  }
  const kept = () => withMailbox(client, to, true, async () => {
    if (!client.mailbox.exists) return false;
    let found = false;
    for await (const m of client.fetch('1:*', { source: true })) found ||= m.source.toString('utf8') === raw;
    return found;
  });
  if (!(await kept())) {
    await withMailbox(client, from, false, () => client.messageCopy(uid, to, { uid: true }));
    if (!(await kept())) throw new Error('控えへの複写を確認できないので、元の下書きは残す');
  }
  const removed = await withMailbox(client, from, false, () => client.messageDelete(uid, { uid: true }));
  if (!removed) throw new Error('控えは作れたが、元の下書きを移せなかった');
}

// store = the account whose drafts are translated. check = the MailBridge account (copies and back-translations).
async function translateDrafts({ store, check, write, translate, storeAddress, checkAddress, knownNames = [], now = new Date(), minAgeMs = MIN_AGE_MS }) {
  const drafts = await findDrafts(store);
  const backup = drafts.path + drafts.delimiter + BACKUP_NAME;
  // Without MOVE or UIDPLUS a move would end in a plain EXPUNGE, which can remove other drafts.
  if (write && !store.capabilities.has('MOVE') && !store.capabilities.has('UIDPLUS')) {
    throw new Error('サーバーが安全な移動に対応していないので、何もしない');
  }

  const candidates = await withMailbox(store, drafts.path, true, async () => {
    const out = [];
    const uids = await store.search({ header: { subject: MARK }, deleted: false }, { uid: true });
    // Some servers cannot search non-ASCII headers, so fall back to reading every draft.
    for (const uid of uids?.length ? uids : (await store.search({ deleted: false }, { uid: true })) || []) {
      const msg = await store.fetchOne(uid, { source: true, internalDate: true }, { uid: true });
      out.push({ uid, raw: msg.source.toString('utf8'), date: msg.internalDate });
    }
    return out;
  });

  const report = [];
  for (const { uid, raw, date } of candidates) {
    const row = { uid, done: false };
    try {
      const draft = readDraft(raw);
      if (!draft) continue;
      report.push(row);
      if (now - new Date(date) < minAgeMs) throw new Skip('保存されたばかりなので次回');
      const copyRaw = await findCopy(check, splitMessage(raw).headers);
      if (!copyRaw) throw new Skip('返信元のMailBridgeのコピーが見つからない');
      if (!write) { row.reason = '対象（試し読みのため何もしない）'; continue; }

      const made = await buildReply({ raw, draft, copyRaw, translate, storeAddress, checkAddress, knownNames, now });
      row.language = made.language;
      const have = new Set((await check.list()).map((f) => f.path));
      if (!have.has(CHECK_FOLDER)) await check.mailboxCreate(CHECK_FOLDER);
      await appendOnce(check, CHECK_FOLDER, made.source, made.check, [], now);
      if (!(await store.list()).some((f) => f.path === backup)) await store.mailboxCreate(backup);
      await appendOnce(store, drafts.path, made.source, made.reply, ['\\Draft', '\\Seen'], now);
      await withMailbox(store, drafts.path, false, async () => {
        // Move only if the draft is still the one that was translated.
        const current = await store.fetchOne(uid, { source: true }, { uid: true });
        if (current?.source?.toString('utf8') !== raw) throw new Skip('訳している間に下書きが変わった');
      });
      await moveAside(store, drafts.path, backup, uid, raw);
      row.done = true;
    } catch (error) {
      if (!report.includes(row)) report.push(row);
      row.reason = error instanceof Skip ? error.message : `エラー：${error.message}`;
    }
  }
  return report;
}

async function main() {
  const { ImapFlow } = require('imapflow');
  const need = (name) => process.env[name] || (() => { throw new Error(`missing environment variable ${name}`); })();
  const write = process.argv.includes('--write');
  const storeUser = need('MAILBRIDGE_DRAFT_IMAP_USER');
  // The real store mailbox stays closed until the owner has confirmed it.
  if (/^info@/i.test(storeUser) && process.env.MAILBRIDGE_INFO_CONFIRMED !== 'yes') {
    throw new Error('info@ への接続はまだ許可されていない');
  }
  const connect = async (user, pass) => {
    const client = new ImapFlow({
      host: need('MAILBRIDGE_IMAP_HOST'), port: Number(process.env.MAILBRIDGE_IMAP_PORT || 993), secure: true,
      auth: { user, pass }, logger: false,
    });
    await client.connect();
    return client;
  };
  const store = await connect(storeUser, need('MAILBRIDGE_DRAFT_IMAP_PASS'));
  const check = await connect(need('MAILBRIDGE_IMAP_USER'), need('MAILBRIDGE_IMAP_PASS'));
  try {
    const rows = await translateDrafts({
      store, check, write, translate: makeGoogleClient(need('GOOGLE_TRANSLATE_API_KEY')),
      storeAddress: storeUser, checkAddress: process.env.MAILBRIDGE_IMAP_USER,
      knownNames: (process.env.MAILBRIDGE_KNOWN_NAMES || '').split(',').filter(Boolean),
    });
    console.log(JSON.stringify({ mode: write ? 'write' : 'dry-run', drafts: rows }));
  } finally {
    await store.logout();
    await check.logout();
  }
}

if (require.main === module) main().catch((e) => { console.error('ERROR', e.message); process.exit(1); });

module.exports = { translateDrafts, BACKUP_NAME, CHECK_FOLDER };

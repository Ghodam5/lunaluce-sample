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

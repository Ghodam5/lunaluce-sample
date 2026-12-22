'use strict';
// Stage 2: run the reply-draft flow against a throwaway IMAP server on this PC (fictional data only).
//   docker run -d --rm --name mb-testimap -p 127.0.0.1:11143:143 -v "<this dir>/dovecot.conf:/etc/dovecot/dovecot.conf:ro" dovecot/dovecot:2.3.21
//   node testimap/run.cjs
const assert = require('node:assert');
const { ImapFlow } = require('imapflow');
const { translateDrafts, CHECK_FOLDER } = require('../draft-replies.cjs');
const { fixtureCopy, fixtureDraft, fakeTranslate } = require('../reply-fixtures.cjs');

const STORE = 'info@example.test';
const CHECK = 'mailbridge@example.test';
const OLD = new Date(Date.now() - 3600e3);
const connect = async (user) => {
  const c = new ImapFlow({ host: '127.0.0.1', port: Number(process.env.TEST_IMAP_PORT || 11143), secure: false, auth: { user, pass: 'test-only' }, logger: false });
  await c.connect();
  return c;
};
const sources = async (c, path) => {
  const lock = await c.getMailboxLock(path, { readOnly: true });
  try {
    const out = [];
    if (c.mailbox.exists) for await (const m of c.fetch('1:*', { source: true, flags: true })) out.push({ raw: m.source.toString('utf8'), flags: m.flags });
    return out;
  } finally { lock.release(); }
};

(async () => {
  const run = Date.now();
  const store = await connect(`${run}-${STORE}`);
  const check = await connect(`${run}-${CHECK}`);
  const snapshot = async () => ({
    inbox: (await sources(store, 'INBOX')).map((m) => m.raw),
    sent: (await sources(store, 'INBOX.Sent')).map((m) => m.raw),
    drafts: (await sources(store, 'INBOX.Drafts')).length,
  });
  const args = { store, check, translate: fakeTranslate(), storeAddress: STORE, checkAddress: CHECK };
  // The store's server has UIDPLUS but no MOVE: TEST_NO_MOVE=1 exercises that fallback.
  if (process.env.TEST_NO_MOVE) store.capabilities.delete('MOVE');
  const step = (name) => console.log('ok -', name);
  try {
    await check.mailboxCreate('INBOX.MailBridge');
    await check.mailboxCreate('INBOX.MailBridge.nameire');
    const copy = fixtureCopy();
    await check.append('INBOX.MailBridge.nameire', copy, ['\\Seen'], OLD);
    await store.append('INBOX', 'Subject: keep me\r\n\r\ninbox\r\n', [], OLD);
    await store.append('INBOX.Sent', 'Subject: keep me\r\n\r\nsent\r\n', ['\\Seen'], OLD);
    await store.append('INBOX.Drafts', fixtureDraft({ copy }), ['\\Draft'], OLD);
    await store.append('INBOX.Drafts', fixtureDraft({ copy, subject: 'Re: 書きかけ' }), ['\\Draft'], OLD);
    await store.append('INBOX.Drafts', fixtureDraft({ copy, type: 'text/html; charset=UTF-8' }), ['\\Draft'], OLD);
    await store.append('INBOX.Drafts', fixtureDraft({ copy, text: 'ごみ箱行き' }), ['\\Draft', '\\Deleted'], OLD);

    const before = await snapshot();
    const dry = await translateDrafts({ ...args, write: false });
    assert.deepEqual(await snapshot(), before);
    assert.equal(dry.length, 2);
    step('dry run changes nothing and lists the 2 marked drafts');

    // Failure just before the move: nothing is lost, and the next run does not create a second copy.
    // With MOVE the move itself fails; without it, the copy silently fails (the dangerous case).
    const name = process.env.TEST_NO_MOVE ? 'messageCopy' : 'messageMove';
    const original = store[name].bind(store);
    store[name] = async () => false;
    const failed = await translateDrafts({ ...args, write: true });
    store[name] = original;
    assert.ok(failed.some((r) => /残す|失敗/.test(r.reason || '')));
    assert.equal((await sources(store, 'INBOX.Drafts')).length, before.drafts + 1);
    step('failure before the move keeps the Japanese draft');

    const done = await translateDrafts({ ...args, write: true });
    assert.equal(done.filter((r) => r.done).length, 1);
    assert.ok(done.some((r) => /テキスト形式ではない/.test(r.reason)));
    const drafts = await sources(store, 'INBOX.Drafts');
    const translated = drafts.filter((m) => /X-MailBridge-Source/.test(m.raw));
    assert.equal(translated.length, 1);
    assert.ok(translated[0].flags.has('\\Draft'));
    assert.equal((await sources(store, 'INBOX.Drafts.MailBridge-JA')).length, 1);
    assert.equal((await sources(check, CHECK_FOLDER)).length, 1);
    assert.equal(drafts.length, before.drafts); // one in, one moved out; the others stay
    assert.ok(drafts.some((m) => m.flags.has('\\Deleted')), 'another deleted draft was expunged');
    step('one translated draft, Japanese original moved aside, one back-translation, no duplicate');

    const again = await translateDrafts({ ...args, write: true });
    assert.equal(again.filter((r) => r.done).length, 0);
    assert.equal((await sources(store, 'INBOX.Drafts')).length, before.drafts);
    assert.equal((await sources(check, CHECK_FOLDER)).length, 1);
    const after = await snapshot();
    assert.deepEqual([after.inbox, after.sent], [before.inbox, before.sent]);
    step('second run does nothing; inbox and sent untouched');

    await store.append('INBOX.Drafts', fixtureDraft({ copy, text: 'すぐ保存した下書き' }), ['\\Draft'], new Date());
    const fresh = await translateDrafts({ ...args, write: true });
    assert.ok(fresh.some((r) => /保存されたばかり/.test(r.reason)));
    step('a draft saved seconds ago waits for the next run');
  } finally {
    await store.logout();
    await check.logout();
  }
})().catch((e) => { console.error('NG', e); process.exit(1); });

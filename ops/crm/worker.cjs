'use strict';
// 数分おきに、MailBridge の箱のコピーを対応記録にし、朝の知らせを出す。箱は読むだけ（既読にしない・移さない・消さない）。
const { fromMailBridgeCopy, CATEGORY } = require('./mailbridge-intake.cjs');
const { folderFor } = require('../mailbridge/filing.cjs');

// client は接続済みの ImapFlow。同じメールは何度読んでも1回しか記録されない。
async function readMailBridge({ client, cases, config, onError }) {
  let added = 0;
  for (const category of Object.keys(CATEGORY)) {
    const lock = await client.getMailboxLock(folderFor(category), { readOnly: true });
    const found = [];
    try {
      for await (const m of client.fetch('1:*', { source: true, internalDate: true })) found.push(m);
    } finally {
      lock.release();
    }
    for (const m of found) {
      try {
        const input = fromMailBridgeCopy(m.source.toString('utf8'));
        if (!input) continue;
        // autoSince が空のうちは、取り込んだ分に自動返信しない（古いメールに一斉に返さないため）。
        const result = await cases.intake({ ...input, receivedAt: new Date(m.internalDate).toISOString(), auto: !config.autoSince });
        if (!result.duplicate) added++;
      } catch (error) {
        onError(error); // 1通の失敗でほかを止めない
      }
    }
  }
  return added;
}

function startWorker({ tasks, minutes = 5, onError = console.error }) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    for (const task of tasks) await task().catch(onError);
    busy = false;
  };
  const timer = setInterval(tick, minutes * 60_000);
  tick();
  return () => clearInterval(timer);
}

module.exports = { readMailBridge, startWorker };

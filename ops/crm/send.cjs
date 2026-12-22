'use strict';
// 送信の差し替え口。transport(mail) を渡さない限り何も出ていかない。本番（全員に送る）モードはまだ作っていない。
// preview：送らない。test：testRecipients のあて先だけ transport に渡す。
function makeSender({ config, transport = null }) {
  if (!['preview', 'test'].includes(config.mode)) throw new Error('mode は preview か test だけです');
  const allowed = new Set(config.testRecipients.map((a) => a.toLowerCase()));
  return async (mail) => {
    if (config.mode !== 'test') return 'preview';
    if (!transport || !allowed.has(mail.to.toLowerCase())) return 'held';
    await transport({ from: config.from, ...mail });
    return 'sent';
  };
}

module.exports = { makeSender };

'use strict';
// ログインアカウントごとの「できる作業」。今は2段（スタッフ／訂正を確定できる人）。
// 増やす・減らすのは config.json の permissions.accounts に書くだけ（画面はまだない）。
const PERMISSIONS = {
  'production.record': '制作数と失敗の記録',
  'purchase.order': '発注ボタン',
  'purchase.confirm': '取り消した食品の発注の確認',
  'stock.receive': '入荷',
  'stock.count': '棚卸し',
  'master.edit': '材料・商品・お店のコードの登録',
  'correction.request': '訂正の申請',
  'correction.approve.stock': '在庫の訂正の確定（制作数・失敗の数）',
  'correction.approve.order': '発注記録の訂正の確定',
};
const APPROVE = ['correction.approve.stock', 'correction.approve.order'];
const STAFF = Object.keys(PERMISSIONS).filter((p) => !APPROVE.includes(p));

// settings = { owner: ログイン名, deputy: ログイン名か ""（代理は一人）, accounts: { ログイン名: { add: [], remove: [] } } }
function createPermissions(settings = {}) {
  const { owner = '', deputy = '', accounts = {} } = settings;
  if (typeof owner !== 'string' || typeof deputy !== 'string') throw new Error('owner と deputy はログイン名1つです');
  for (const change of Object.values(accounts)) {
    for (const p of [...(change.add || []), ...(change.remove || [])]) if (!PERMISSIONS[p]) throw new Error(`知らない権限です：${p}`);
  }
  const can = (user, permission) => {
    if (!user || !PERMISSIONS[permission]) return false;
    const change = Object.hasOwn(accounts, user) ? accounts[user] : {};
    if ((change.remove || []).includes(permission)) return false;
    return STAFF.includes(permission) || user === owner || user === deputy || (change.add || []).includes(permission);
  };
  // その権限を持つ、設定に名前が出てくる人。
  const holders = (permission) => [...new Set([owner, deputy, ...Object.keys(accounts)])].filter((u) => can(u, permission));
  return { can, holders };
}

module.exports = { createPermissions, PERMISSIONS };

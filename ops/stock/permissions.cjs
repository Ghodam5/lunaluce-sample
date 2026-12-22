'use strict';
// ログインアカウントごとの「できる作業」。全員が持つ基本の作業と、付けた人だけの訂正の確定。
// 人数や名前はここに書かない。増やす・減らすのは config.json の permissions.accounts（画面はまだない）。
// OMSの権限（管理者など）は見ない。管理者でも、付けていなければ確定できない。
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

// settings = { accounts: { ログイン名: { add: [], remove: [] } } }
function createPermissions(settings = {}) {
  const { accounts = {} } = settings;
  for (const change of Object.values(accounts)) {
    for (const p of [...(change.add || []), ...(change.remove || [])]) if (!PERMISSIONS[p]) throw new Error(`知らない権限です：${p}`);
  }
  const can = (user, permission) => {
    if (!user || !PERMISSIONS[permission]) return false;
    const change = Object.hasOwn(accounts, user) ? accounts[user] : {};
    if ((change.remove || []).includes(permission)) return false;
    return STAFF.includes(permission) || (change.add || []).includes(permission);
  };
  // その権限を持つ、設定に名前が出てくる人。
  const holders = (permission) => Object.keys(accounts).filter((u) => can(u, permission));
  return { can, holders };
}

module.exports = { createPermissions, PERMISSIONS };

'use strict';
// ログインアカウントごとの「できる作業」。全員が持つ基本の作業と、付けた人だけの確定。
// 人数や名前はここに書かない。付け外しできるのはOMSの権限が「管理者」の人だけで、すべて履歴に残る。
// 今の状態は、履歴のいちばん新しい行で決まる（行は消さない・直さない）。
const PERMISSIONS = {
  'production.record': '制作数と失敗の記録',
  'purchase.order': '発注ボタン',
  'purchase.confirm': '取り消した食品の発注の確認',
  'stock.receive': '入荷',
  'stock.count': '棚卸し（数えた結果を出す）',
  'master.edit': '材料・商品・お店のコードの登録',
  'correction.request': '訂正の申請',
  'stock.count.approve': '棚卸しの承認',
  'stock.receive.approve': '発注外の入荷の承認',
  'correction.approve.stock': '在庫の訂正の確定（制作数・失敗の数）',
  'correction.approve.order': '発注記録の訂正の確定',
};
const APPROVE = ['stock.count.approve', 'stock.receive.approve', 'correction.approve.stock', 'correction.approve.order'];
const STAFF = Object.keys(PERMISSIONS).filter((p) => !APPROVE.includes(p));
// OMSのログイン名の決まりに合わせる。
const NAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;

function createPermissions(db, { at, fail, tx }) {
  db.exec("CREATE TABLE IF NOT EXISTS permission_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, by TEXT NOT NULL, account TEXT NOT NULL, permission TEXT NOT NULL, action TEXT NOT NULL) STRICT;");
  const latest = (account, permission) => db.prepare('SELECT action FROM permission_log WHERE account = ? AND permission = ? ORDER BY id DESC LIMIT 1').get(account, permission)?.action;
  const can = (user, permission) => {
    if (!user || !Object.hasOwn(PERMISSIONS, permission)) return false;
    const action = latest(user, permission);
    return action ? action === 'add' : STAFF.includes(permission);
  };
  // by と role は OMS のログインから渡す。
  function change({ by, role, account, permission, action } = {}) {
    if (role !== 'admin' || !by) fail('権限を付けたり外したりできるのは、管理者だけです');
    const name = String(account ?? '').trim().toLowerCase();
    if (!NAME.test(name)) fail('ログイン名は英小文字・数字・. _ - で3〜32文字です');
    if (!Object.hasOwn(PERMISSIONS, permission)) fail(`知らない権限です：${permission}`);
    if (action !== 'add' && action !== 'remove') fail('付けるか外すかを選んでください');
    return tx(() => {
      if (can(name, permission) === (action === 'add')) return false; // 変わらない操作は残さない
      db.prepare('INSERT INTO permission_log(at, by, account, permission, action) VALUES (?,?,?,?,?)').run(at(), by, name, permission, action);
      return true;
    });
  }
  const history = () => db.prepare('SELECT at, by, account, permission, action FROM permission_log ORDER BY id DESC').all();
  // その権限を持つ、付け外しの履歴に出てくる人。
  const holders = (permission) => db.prepare('SELECT DISTINCT account FROM permission_log ORDER BY account').all().map((r) => r.account).filter((u) => can(u, permission));
  return { can, change, history, holders };
}

module.exports = { createPermissions, PERMISSIONS };

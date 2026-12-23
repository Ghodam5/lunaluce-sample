'use strict';
// ログインアカウントごとの「できる作業」。全員が持つ基本の作業で、アカウントごとに外せる。
// 承認と確定はここで決めない。OMSに「管理者」でログインした人（スーパーユーザー）がする。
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
};
// OMSのログイン名の決まりに合わせる。
const NAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;

function createPermissions(db, { at, fail, tx }) {
  db.exec("CREATE TABLE IF NOT EXISTS permission_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, by TEXT NOT NULL, account TEXT NOT NULL, permission TEXT NOT NULL, action TEXT NOT NULL) STRICT;");
  const latest = (account, permission) => db.prepare('SELECT action FROM permission_log WHERE account = ? AND permission = ? ORDER BY id DESC LIMIT 1').get(account, permission)?.action;
  const can = (user, permission) => {
    if (!user || !Object.hasOwn(PERMISSIONS, permission)) return false;
    const action = latest(user, permission);
    return action ? action === 'add' : true;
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
  return { can, change, history };
}

module.exports = { createPermissions, PERMISSIONS };

'use strict';
// 社内の人の画面と、OMSから呼ぶ入口。画面はOMSのログイン、入口は Bearer の合言葉。
const http = require('node:http');
const crypto = require('node:crypto');
const { UserError, CHANNELS } = require('./stock.cjs');
const { PERMISSIONS } = require('./permissions.cjs');

const escape = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const same = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());
const field = (label, name, value = '', extra = '') => `<label>${label} <input name="${name}" value="${escape(value)}" ${extra}></label>`;
const check = (label, name, value, on) => `<label class="c"><input type="checkbox" name="${name}" value="${escape(value)}"${on ? ' checked' : ''}> ${escape(label)}</label>`;
const form = (action, inner, button) => `<form method="post" action="${action}">${inner}<button>${button}</button></form>`;
const hidden = (name, value) => `<input type="hidden" name="${name}" value="${escape(value)}">`;
const num = (name, label, value = '') => `<input name="${name}" type="number" min="0" value="${escape(value)}" aria-label="${escape(label)}" style="width:6em">`;

const layout = (title, body, message = '') => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><style>
body{font-family:system-ui,sans-serif;margin:0 auto;max-width:960px;padding:12px;line-height:1.6}table{border-collapse:collapse;width:100%;display:block;overflow-x:auto}td,th{border:1px solid #ccc;padding:4px 8px;text-align:left}
.low{background:#fde2e2}label{display:block;margin:6px 0}label.c{display:inline-block;margin-right:12px}input,textarea,select{font:inherit;padding:4px}button{font:inherit;padding:4px 14px}.note{background:#fff0c2;padding:6px;margin:4px 0}details{margin:8px 0}</style></head><body>
<nav><a href="/">材料と発注</a>　<a href="/production">制作の記録</a> <a href="/corrections">訂正</a>　<a href="/count">棚卸し</a>　<a href="/products">商品・お店のコード</a>　<a href="/permissions">権限</a></nav><h1>${escape(title)}</h1>${message ? `<p class="note">${escape(message)}</p>` : ''}${body}</body></html>`;

const materialForm = (m = {}) => form('/material', `${field('材料の番号', 'code', m.code, `required maxlength="64"${m.code ? ' readonly' : ''}`)}${field('名前', 'name', m.name, 'required maxlength="60"')}
  <div>${check('食品（仕入れ先へ発注した明細は取り消さない）', 'food', '1', m.food)}${check('制作しない完成品・梱包箱（出荷確定で減らす）', 'deduct', 'ship', m.atShip)}${check('取り寄せ（注文が来てから発注。残りが0でも売り切れにしない）', 'mode', 'order', m.mode === 'order')}</div>
  ${m.code ? '' : field('今の数（別の管理者が承認すると反映）', 'stock', 0, 'type="number" min="0"')}${field('この数を切ったら発注', 'reorderPoint', m.reorderPoint ?? 0, 'type="number" min="0"')}${field('いつもの発注量（増やせるのは管理者だけ）', 'reorderQty', m.reorderQty ?? 0, 'type="number" min="0"')}
  ${field('仕入れ先', 'supplier', m.supplier, 'maxlength="60"')}${field('届くまでの日数', 'leadDays', m.leadDays ?? 0, 'type="number" min="0"')}`, '保存');

const PURCHASE = [['none', '未発注'], ['ordering', '発注中'], ['ordered', '発注済み'], ['failed', '発注失敗'], ['unknown', '分からない']];
function foodSection(store) {
  const lines = store.foodLines();
  if (!lines.length) return '';
  // 手で選ぶのは、取り消した注文で確かめる物だけ。ふだんは「発注した」ボタンで付く。
  const label = Object.fromEntries(PURCHASE);
  return `<h2>食品の仕入れ先への発注（明細ごと）</h2><p>上の「発注した」を押すと、待っている明細が発注済みになります。</p><table><tr><th>注文</th><th>商品</th><th>数</th><th>状態</th></tr>${lines.map((l) => `<tr><td>${escape(l.id)}${l.cancelled ? '（取り消し）' : ''}</td><td>${escape(l.name)}</td><td>${l.quantity}</td><td>${!l.cancelled || l.status === 'ordered' ? label[l.status]
    : `${label[l.status]}${form('/food', `${hidden('id', l.id)}${hidden('code', l.code)}<select name="status"><option value="none">発注していなかった（取り置きを外す）</option><option value="ordered">発注していた</option></select>`, '確認した')}`}</td></tr>`).join('')}</table>`;
}

const clock = (iso) => new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
// 発注外の入荷。承認待ちと、決まった物の記録。
function receiptSection(store, me) {
  const extra = store.receipts().filter((r) => r.extra);
  if (!extra.length) return '';
  const approver = me.role === 'admin';
  const what = (r) => `${escape(r.name)}：届いた ${r.ordered + r.extra}（発注の分 ${r.ordered} は追加済み、発注外 <strong>${r.extra}</strong>）／入れた人：${escape(r.by)}（${clock(r.at)}）${r.reason ? `／理由：${escape(r.reason)}` : ''}`;
  const decide = (r) => {
    const withdraw = form('/receive/decide', `${hidden('id', r.id)}${hidden('decision', 'reject')}`, '取り下げる');
    if (r.by === me.user) return `<p class="note">自分が入れた入荷は承認できません。別のスーパーユーザーの承認まで保留です。</p>${withdraw}`;
    if (!approver) return '<p>スーパーユーザーの承認を待っています。</p>';
    return form('/receive/decide', `${hidden('id', r.id)}<select name="decision"><option value="approve">承認して棚の数に足す</option><option value="reject">却下する</option></select>`, '実行');
  };
  const pending = extra.filter((r) => r.status === 'pending');
  const done = extra.filter((r) => r.status !== 'pending');
  return `<h2>発注外の入荷（承認待ち）</h2>${pending.map((r) => `<section><p>${what(r)}</p>${decide(r)}</section>`).join('') || '<p>ありません。</p>'}
    ${done.length ? `<details><summary>承認・却下の記録</summary>${done.map((r) => `<p>${r.status === 'approved' ? '承認' : '却下'} ${escape(r.decidedBy)}（${clock(r.decidedAt)}）／${what(r)}${r.note ? `<br>${escape(r.note)}` : ''}</p>`).join('')}</details>` : ''}`;
}

// いつもより多い発注。超えた分だけが承認待ち。
function orderSection(store, me) {
  const all = store.orderExtras();
  if (!all.length) return '';
  const what = (r) => `${escape(r.name)}：発注した ${r.within + r.extra}（${r.within} は記録済み、超える分 <strong>${r.extra}</strong>）／入れた人：${escape(r.by)}（${clock(r.at)}）`;
  const decide = (r) => {
    const withdraw = form('/ordered/decide', `${hidden('id', r.id)}${hidden('decision', 'reject')}`, '取り下げる');
    if (r.by === me.user) return `<p class="note">自分が入れた発注は承認できません。別のスーパーユーザーの承認まで保留です。</p>${withdraw}`;
    if (me.role !== 'admin') return '<p>スーパーユーザーの承認を待っています。</p>';
    return form('/ordered/decide', `${hidden('id', r.id)}<select name="decision"><option value="approve">承認して発注中にする</option><option value="reject">却下する</option></select>`, '実行');
  };
  const pending = all.filter((r) => r.status === 'pending');
  const done = all.filter((r) => r.status !== 'pending');
  return `<h2>いつもより多い発注（承認待ち）</h2><p>却下しても、仕入れ先への発注は取り消されません。</p>${pending.map((r) => `<section><p>${what(r)}</p>${decide(r)}</section>`).join('') || '<p>ありません。</p>'}
    ${done.length ? `<details><summary>承認・却下の記録</summary>${done.map((r) => `<p>${r.status === 'approved' ? '承認' : '却下'} ${escape(r.decidedBy)}（${clock(r.decidedAt)}）／${what(r)}</p>`).join('')}</details>` : ''}`;
}

function mainPage(store, message, me) {
  const list = store.reorderList();
  const low = new Set(list.map((m) => m.id));
  return layout('材料と発注', `${store.problems().map((p) => `<p class="note">${escape(p)}</p>`).join('')}
    <h2>発注するもの</h2>${list.length ? `<table><tr><th>材料</th><th>数</th><th>仕入れ先</th><th>届くまで</th><th>発注済み</th><th>発注した</th></tr>${list.map((m) =>
      `<tr><td>${escape(m.name)}</td><td>${m.qty || '未設定'}</td><td>${escape(m.supplier)}</td><td>${m.leadDays}日</td><td>${m.onOrder}</td><td>${form('/ordered', `${hidden('id', m.id)}${hidden('run', crypto.randomUUID())}${num('qty', '発注した数', m.qty)}`, '発注した')}</td></tr>`).join('')}</table>` : '<p>今はありません。</p>'}
    ${foodSection(store)}
    ${orderSection(store, me)}
    ${receiptSection(store, me)}
    <p>「届いた」に入れた数は、発注中の数まではそのまま足します。超える分と発注なしの分は、承認されるまで足しません。</p>
    <h2>材料</h2><table><tr><th>番号</th><th>名前</th><th>棚の数</th><th>注文の取り置き</th><th>使える数</th><th>発注中</th><th>届いた</th></tr>${store.materials().map((m) =>
      `<tr${low.has(m.id) ? ' class="low"' : ''}><td>${escape(m.code)}</td><td>${escape(m.name)}${m.food ? '（食品）' : ''}${m.mode === 'order' ? '（取り寄せ）' : ''}</td><td>${m.stock}</td><td>${m.reserved}</td><td>${m.available}</td><td>${m.onOrder}</td><td>${form('/receive', `${hidden('id', m.id)}${hidden('run', crypto.randomUUID())}${num('qty', '届いた数')} <input name="reason" maxlength="100" placeholder="発注外の理由（任意）" aria-label="発注外の理由">`, '入荷')}</td></tr>`).join('')}</table>
    ${store.materials().map((m) => `<details><summary>「${escape(m.name)}」を直す</summary>${materialForm(m)}</details>`).join('')}<details><summary>材料を足す</summary>${materialForm()}</details>`, message);
}

// 記録の番号は画面を開くたびに作る。同じ画面からの保存し直しは二重にならない。
// 失敗の記録は、承認されるまで棚の数が変わらない。
function spoilSection(store, me) {
  const all = store.spoils();
  if (!all.length) return '';
  const names = Object.fromEntries(store.materials().map((m) => [m.code, m.name]));
  const what = (r) => `注文 ${escape(r.orderId)}：${escape(names[r.material] || r.material)} <strong>${r.quantity}</strong>個（${escape(r.reason)}）／入れた人：${escape(r.by)}（${clock(r.at)}）`;
  const decide = (r) => {
    const withdraw = form('/spoil/decide', `${hidden('id', r.id)}${hidden('decision', 'reject')}`, '取り下げる');
    if (r.by === me.user) return `<p class="note">自分が入れた失敗の記録は承認できません。別のスーパーユーザーの承認まで保留です。</p>${withdraw}`;
    if (me.role !== 'admin') return '<p>スーパーユーザーの承認を待っています。</p>';
    return form('/spoil/decide', `${hidden('id', r.id)}<select name="decision"><option value="approve">承認して棚の数を減らす</option><option value="reject">却下する</option></select>`, '実行');
  };
  const pending = all.filter((r) => r.status === 'pending');
  const done = all.filter((r) => r.status !== 'pending');
  return `<h2>失敗の記録（承認待ち）</h2>${pending.map((r) => `<section><p>${what(r)}</p>${decide(r)}</section>`).join('') || '<p>ありません。</p>'}
    ${done.length ? `<details><summary>承認・却下の記録</summary>${done.map((r) => `<p>${r.status === 'approved' ? '承認' : '却下'} ${escape(r.decidedBy)}（${clock(r.decidedAt)}）／${what(r)}${r.note ? `<br>${escape(r.note)}` : ''}</p>`).join('')}</details>` : ''}`;
}

function productionPage(store, message, me) {
  const materials = store.materials();
  const card = (o) => {
    const open = o.lines.filter((l) => l.made < l.quantity);
    const none = o.lines.every((l) => !l.made);
    const status = !open.length ? '記録済み' : none ? '制作数が未記録です' : `残り${open.reduce((s, l) => s + l.quantity - l.made, 0)}個が未記録です`;
    return `<section><h2>注文 ${escape(o.id)}</h2><p class="${open.length ? 'note' : ''}">${status}${o.pressed && open.length ? '（工程は押されています）' : ''}</p>
      <table><tr><th>商品</th><th>注文の数</th><th>作った数の記録</th></tr>${o.lines.map((l) => `<tr><td>${escape(l.name)}</td><td>${l.quantity}</td><td>${l.made}</td></tr>`).join('')}</table>
      ${open.length ? form('/production', `${hidden('id', o.id)}${hidden('run', crypto.randomUUID())}${open.map((l) => `<label>今回作った数（${escape(l.name)}） ${num(`q_${l.code}`, `${l.name}の作った数`)}</label>`).join('')}`, '作った数を保存') : ''}
      <details><summary>失敗を記録する</summary>${form('/spoil', `${hidden('id', o.id)}${hidden('run', crypto.randomUUID())}<label>使えなくなった材料 <select name="material">${materials.map((m) => `<option value="${escape(m.code)}">${escape(m.name)}</option>`).join('')}</select></label>${field('数', 'quantity', '', 'type="number" min="1" required')}${field('理由', 'reason', '', 'required maxlength="100"')}`, '承認に回す')}</details>
      ${o.records.length ? `<ul>${o.records.map((r) => `<li>${r.kind === 'fail' ? `失敗：${escape(materials.find((m) => m.code === r.material)?.name || r.material)} ${r.quantity}個（${escape(r.reason)}）` : `制作：${Object.entries(r.products).map(([c, n]) => `${escape(o.lines.find((l) => l.code === c)?.name || c)} ${n}個`).join('、')}`}${r.by ? `　${escape(r.by)}` : ''}</li>`).join('')}</ul>` : ''}</section>`;
  };
  return layout('制作の記録', `<p>名入れ材料が減るのは、ここで保存したときだけです。工程の印や出荷では減りません（完成品・梱包箱は出荷確定で減ります）。</p>${spoilSection(store, me)}${store.productions().map(card).join('') || '<p>今はありません。</p>'}`, message);
}

const WARNING = '<p class="note"><strong>画面の記録を直しても、仕入れ先への発注は取り消されません。</strong>取り消しや数の変更は、仕入れ先に直接連絡してください。</p>';
const KIND = { made: '制作数', fail: '失敗の数', order: '数' };
function correctionsPage(store, message, me) {
  const names = Object.fromEntries(store.materials().map((m) => [m.code, m.name]));
  const productName = (code) => store.product(code)?.name || code;
  const show = (detail) => (detail.products ? Object.entries(detail.products).map(([c, n]) => `${productName(c)} ${n}個`).join('、') : `${names[detail.material] || detail.material} ${detail.quantity}`);
  const target = (owner) => (owner.startsWith('material:') ? '仕入れ先への発注' : `注文 ${owner}`);
  const time = (iso) => new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
  const all = store.corrections();
  const pending = all.filter((c) => c.status === 'pending');
  const open = new Set(pending.map((c) => `${c.owner} ${c.run}`));
  const approver = me.role === 'admin';
  return layout('打ち間違いの訂正', `<p>ログイン中：${escape(me.user)}。申請はログインした人なら誰でもできます。確定できるのはスーパーユーザー（OMSの管理者）だけです。元の記録は消えません。</p>
    <h2>確定待ち</h2>${pending.map((c) => `<section><p>${escape(target(c.owner))}の${KIND[c.kind]}：<strong>${escape(show(c.before))} → ${escape(show(c.after))}</strong><br>理由：${escape(c.reason)}／申請：${escape(c.requestedBy)}（${time(c.requestedAt)}）</p>${c.kind === 'order' ? WARNING : ''}
      ${approver && c.requestedBy === me.user
        ? `<p class="note">自分の申請は確定できません。別のスーパーユーザーの確定まで保留です。</p>${form('/corrections/decide', `${hidden('id', c.id)}${hidden('decision', 'reject')}`, '申請を取り下げる')}`
        : approver ? form('/corrections/decide', `${hidden('id', c.id)}<select name="decision"><option value="approve">確定する</option><option value="reject">却下する</option></select>`, '実行') : '<p>スーパーユーザーの確定を待っています。</p>'}</section>`).join('') || '<p>ありません。</p>'}
    <h2>訂正を申請する</h2>${store.correctable().filter((r) => !open.has(`${r.owner} ${r.run}`)).map((r) => `<details><summary>${escape(target(r.owner))}　${KIND[r.kind]}：${escape(show(r.current))}（${time(r.at)}${r.by ? `、${escape(r.by)}` : ''}）</summary>${r.kind === 'order' ? WARNING : ''}
      ${form('/corrections/request', `${hidden('owner', r.owner)}${hidden('run', r.run)}${r.current.products ? Object.entries(r.current.products).map(([c, n]) => `<label>直した後の数（${escape(productName(c))}） ${num(`q_${c}`, `${productName(c)}の直した後の数`, n)}</label>`).join('') : `<label>直した後の数 ${num('value', '直した後の数', r.current.quantity)}</label>`}${field('理由', 'reason', '', 'required maxlength="100"')}`, '申請する')}</details>`).join('') || '<p>ありません。</p>'}
    <h2>訂正の記録</h2>${all.filter((c) => c.status !== 'pending').map((c) => `<p>${c.status === 'approved' ? '確定' : '却下'}：${escape(target(c.owner))}の${KIND[c.kind]} ${escape(show(c.before))} → ${escape(show(c.after))}<br>理由：${escape(c.reason)}／申請：${escape(c.requestedBy)}／${c.status === 'approved' ? '確定' : '却下'}：${escape(c.decidedBy)}（${time(c.decidedAt)}）${c.note ? `<br>${escape(c.note)}` : ''}${c.kind === 'order' && c.status === 'approved' ? '<br>仕入れ先への発注は取り消されていません。' : ''}</p>`).join('') || '<p>ありません。</p>'}`, message);
}

function countPage(store, message, me) {
  const all = store.countRequests();
  const pending = all.filter((c) => c.status === 'pending');
  const approver = me.role === 'admin';
  const sign = (n) => (n > 0 ? `+${n}` : String(n));
  const table = (c) => `<table><tr><th>材料</th><th>数えた時の記録</th><th>数えた数</th><th>差</th></tr>${c.lines.map((l) => `<tr><td>${escape(l.name)}</td><td>${l.recorded}</td><td>${l.counted}</td><td>${sign(l.counted - l.recorded)}</td></tr>`).join('')}</table>`;
  const decide = (c) => {
    if (!approver) return '<p>スーパーユーザーの承認を待っています。</p>';
    if (c.by === me.user) return `<p class="note">自分が数えた結果は承認できません。別のスーパーユーザーの承認まで保留です。</p>${form('/count/decide', `${hidden('id', c.id)}${hidden('decision', 'reject')}`, '取り下げる')}`;
    return form('/count/decide', `${hidden('id', c.id)}<select name="decision"><option value="approve">承認して棚の数を変える</option><option value="reject">却下する</option></select>`, '実行');
  };
  return layout('棚卸し', `<p>数えた結果を出すと承認待ちになります。承認されるまで、棚の数は変わりません。</p>
    <p class="note">発送ボタンを押した箱の中身は、店内に残っていても数えないでください。その箱の出荷を取り消す時に、数えたかどうかを聞きます。</p>
    <h2>承認待ち</h2>${pending.map((c) => `<section><p>数えた人：${escape(c.by)}（${clock(c.countedAt)}）／理由：${escape(c.reason)}</p>${table(c)}${decide(c)}</section>`).join('') || '<p>ありません。</p>'}
    <h2>数えた結果を出す</h2><p>数えた材料だけ入れてください。空欄は出しません。</p>${form('/count', `<table><tr><th>番号</th><th>名前</th><th>今の記録</th><th>数えた数</th></tr>${store.materials().map((m) =>
      `<tr><td>${escape(m.code)}</td><td>${escape(m.name)}</td><td>${m.stock}</td><td>${num(`m${m.id}`, `${m.name}の数えた数`)}</td></tr>`).join('')}</table>${field('数えた理由（必須）', 'reason', '', 'required maxlength="100"')}`, '承認に回す')}
    <h2>棚卸しの記録</h2>${all.filter((c) => c.status !== 'pending').map((c) => `<p>${c.status === 'approved' ? '承認' : '却下'}：数えた人 ${escape(c.by)}／${c.status === 'approved' ? '承認' : '却下'} ${escape(c.decidedBy)}（${clock(c.decidedAt)}）／${c.lines.map((l) => `${escape(l.name)} ${sign(l.counted - l.recorded)}`).join('、')}</p>`).join('') || '<p>ありません。</p>'}`, message);
}

// 権限の付け外し。OMSの権限が管理者の人だけが見て、操作できる。
function permissionsPage(store, message, me) {
  if (me.role !== 'admin') return layout('権限', '<p>権限の付け外しは管理者だけができます。</p>', message);
  const history = store.permissionHistory();
  return layout('権限', `<p>付けたり外したりした内容は、すぐに反映されて、下の履歴に残ります。</p>
    ${form('/permissions', `${field('ログイン名', 'account', '', 'required maxlength="32"')}<label>作業 <select name="permission">${Object.entries(PERMISSIONS).map(([k, v]) => `<option value="${k}">${escape(v)}</option>`).join('')}</select></label><label>操作 <select name="permissionAction"><option value="add">付ける</option><option value="remove">外す</option></select></label>`, '変更する')}
    <h2>履歴</h2>${history.length ? `<table><tr><th>日時</th><th>誰が</th><th>誰に</th><th>何を</th><th>操作</th></tr>${history.map((h) => `<tr><td>${clock(h.at)}</td><td>${escape(h.by)}</td><td>${escape(h.account)}</td><td>${escape(PERMISSIONS[h.permission] || h.permission)}</td><td>${h.action === 'add' ? '付けた' : '外した'}</td></tr>`).join('')}</table>` : '<p>ありません。</p>'}`, message);
}

// 中身は1行に「材料の番号 数」か「商品:商品番号 数」。
const partsText = (parts) => parts.map((p) => `${p.product ? `商品:${p.product}` : p.material} ${p.qty}`).join('\n');
const parseParts = (value) => value.split(/\n/).map((s) => s.trim()).filter(Boolean).map((line) => {
  const [key, qty] = line.split(/[\s　]+/);
  return key.startsWith('商品:') ? { product: key.slice(3), qty: qty ?? 1 } : { material: key, qty: qty ?? 1 };
});
const productForm = (p = {}) => form('/product', `${field('商品番号（台帳の番号）', 'code', p.code, `required maxlength="64"${p.code ? ' readonly' : ''}`)}${field('商品名', 'name', p.name, 'required maxlength="80"')}
  <label>1つ作るのに使うもの（1行に「材料の番号 数」。セットは「商品:商品番号 数」）<br><textarea name="parts" rows="4" cols="40">${escape(partsText(p.parts || []))}</textarea></label>`, '保存');

// お店のコードのつなぎ先の変更（承認待ち）。
function codeChangeSection(store, me) {
  const all = store.codeChanges();
  const what = (c) => `${CHANNELS[c.channel]}の「${escape(c.sku)}」：${escape(c.before)} → <strong>${escape(c.after)}</strong>／理由：${escape(c.reason)}／申請：${escape(c.by)}（${clock(c.at)}）`;
  const decide = (c) => {
    const withdraw = form('/code/decide', `${hidden('id', c.id)}${hidden('decision', 'reject')}`, '取り下げる');
    if (c.by === me.user) return `<p class="note">自分の申請は承認できません。別のスーパーユーザーの承認まで保留です。</p>${withdraw}`;
    if (me.role !== 'admin') return '<p>スーパーユーザーの承認を待っています。</p>';
    return form('/code/decide', `${hidden('id', c.id)}<select name="decision"><option value="approve">承認してつなぎ先を変える</option><option value="reject">却下する</option></select>`, '実行');
  };
  if (!all.length) return '';
  return `<h2>お店のコードの変更（承認待ち）</h2>${all.filter((c) => c.status === 'pending').map((c) => `<section><p>${what(c)}</p>${decide(c)}</section>`).join('') || '<p>ありません。</p>'}
    <details><summary>承認・却下の記録</summary>${all.filter((c) => c.status !== 'pending').map((c) => `<p>${c.status === 'approved' ? '承認' : '却下'} ${escape(c.decidedBy)}（${clock(c.decidedAt)}）／${what(c)}</p>`).join('') || '<p>ありません。</p>'}</details>`;
}

function productsPage(store, message, me) {
  const codes = store.codes();
  return layout('商品・お店のコード', `${codeChangeSection(store, me)}${store.products().map((p) => {
    const q = store.quantities(p.code);
    return `<details><summary>${escape(p.code)}　${escape(p.name)}：${q ? Object.entries(q).map(([c, n]) => `${CHANNELS[c]} ${n}`).join('／') : '中身が未登録'}</summary>${productForm(p)}
      <p>お店のコード：${codes.filter((c) => c.product === p.code).map((c) => `${CHANNELS[c.channel]} ${escape(c.sku)}`).join('、')}</p>
      ${form('/code', `${hidden('product', p.code)}<label>お店 <select name="channel">${Object.entries(CHANNELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>${field('そのお店の商品コード', 'sku', '', 'required maxlength="100"')}`, 'コードを足す')}
      <details><summary>ほかの商品につながっているコードを、この商品に変える</summary>${form('/code/change', `${hidden('product', p.code)}<label>お店 <select name="channel">${Object.entries(CHANNELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>${field('そのお店の商品コード', 'sku', '', 'required maxlength="100"')}${field('変える理由', 'reason', '', 'required maxlength="100"')}`, '承認に回す')}</details>
      <p>お店ごとの割合（％）。全部空欄なら分けず、全店が同じ数。</p>${form('/ratios', `${hidden('product', p.code)}${Object.entries(CHANNELS).map(([k, v]) => `${v} ${num(k, `${v}の割合`, p.ratios?.[k] ?? '')}`).join('　')} `, '割合を保存')}</details>`;
  }).join('')}<details><summary>商品を足す</summary>${productForm()}</details>`, message);
}

// 画面を使う人は、OMSのログイン（Caddy の forward_auth が付ける X-OMS-User / X-OMS-Role）で決める。
// このヘッダーは Caddy の後ろでだけ信じられる。このサーバーを直接外に出さない。
function omsLogin(req) {
  const user = String(req.headers['x-oms-user'] || '').trim();
  const role = String(req.headers['x-oms-role'] || '').trim();
  return user && ['admin', 'staff', 'worker'].includes(role) ? { user, role } : null;
}

function makeServer({ store, adapters = {}, apiToken, identify = omsLogin, onError = () => {} }) {
  if (!apiToken || apiToken.length < 32) throw new Error('32文字以上の合言葉が必要です');
  const read = (req) => new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 200000) { reject(new UserError('大きすぎます')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
  const reply = (res, status, body, type = 'text/html; charset=utf-8', extra = {}) => {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', ...extra });
    res.end(body);
  };
  const json = (res, body) => reply(res, 200, JSON.stringify(body), 'application/json');
  // 画面の操作ごとに要る権限。承認と確定は管理者かどうかで、stock.cjs が確かめる。
  const NEEDS = { '/production': 'production.record', '/spoil': 'production.record', '/ordered': 'purchase.order', '/food': 'purchase.confirm', '/receive': 'stock.receive', '/count': 'stock.count',
    '/material': 'master.edit', '/product': 'master.edit', '/code': 'master.edit', '/code/change': 'master.edit', '/ratios': 'master.edit', '/corrections/request': 'correction.request' };
  const pages = { '/': mainPage, '/production': productionPage, '/corrections': correctionsPage, '/count': countPage, '/permissions': permissionsPage, '/products': productsPage };

  return http.createServer(async (req, res) => {
    const api = req.url.startsWith('/api/');
    try {
      const url = new URL(req.url, 'http://local');
      if (api) {
        if (!same((req.headers.authorization || '').replace(/^Bearer /, ''), apiToken)) return reply(res, 401, 'unauthorized', 'text/plain');
        if (req.method === 'GET' && url.pathname === '/api/reorder') return json(res, { items: store.reorderList() });
        if (req.method !== 'POST') return reply(res, 404, 'not found', 'text/plain');
        let data;
        try { data = JSON.parse(await read(req)); } catch { throw new UserError('JSONが読めません'); }
        if (url.pathname === '/api/orders') return json(res, store.order(data));
        if (url.pathname === '/api/use') return json(res, { changed: store.use(String(data.id), data) });
        if (url.pathname === '/api/spoil') return json(res, { changed: store.spoil(String(data.id), data) });
        if (url.pathname === '/api/food') return json(res, { changed: store.purchase(data.id, String(data.code), String(data.status)) });
        if (url.pathname === '/api/cancel') return json(res, { changed: store.cancel(String(data.id)) });
        if (url.pathname === '/api/imported') { store.markImported(data.channel); return json(res, { ok: true }); }
        if (url.pathname === '/api/sync') return json(res, { results: await store.sync(adapters) });
        return reply(res, 404, 'not found', 'text/plain');
      }
      const me = identify(req);
      if (!me) return reply(res, 401, 'OMSにログインしてください', 'text/plain; charset=utf-8', { 'WWW-Authenticate': 'Basic realm="oms-stock", charset="UTF-8"' });
      if (req.method === 'GET') {
        const page = pages[url.pathname];
        return page ? reply(res, 200, page(store, url.searchParams.has('done') ? '保存しました' : '', me)) : reply(res, 404, layout('見つかりません', ''));
      }
      if (req.headers.origin !== `http://${req.headers.host}` && req.headers.origin !== `https://${req.headers.host}`) return reply(res, 403, 'forbidden', 'text/plain');
      const f = new URLSearchParams(await read(req));
      const g = (name) => f.get(name) ?? '';
      if (NEEDS[url.pathname] && !store.can(me.user, NEEDS[url.pathname])) return reply(res, 403, layout('できませんでした', '<p><a href="/">最初に戻る</a></p>', 'この作業の権限がありません'));
      let back = '/';
      if (url.pathname === '/material') store.saveMaterial({ code: g('code'), name: g('name'), food: f.has('food'), mode: g('mode'), deduct: g('deduct'), stock: g('stock'), reorderPoint: g('reorderPoint'), reorderQty: g('reorderQty'), supplier: g('supplier'), leadDays: g('leadDays') }, { role: me.role, by: me.user });
      else if (url.pathname === '/production') {
        const lines = [...f].filter(([k, v]) => k.startsWith('q_') && v.trim() && v.trim() !== '0').map(([k, v]) => ({ code: k.slice(2), quantity: Number(v) }));
        store.use(g('id'), { run: g('run'), lines, by: me.user });
        back = '/production';
      } else if (url.pathname === '/spoil/decide') {
        store.decideSpoil(g('id'), { by: me.user, role: me.role, approve: g('decision') === 'approve' });
        back = '/production';
      } else if (url.pathname === '/spoil') {
        store.spoil(g('id'), { run: g('run'), material: g('material'), quantity: g('quantity'), reason: g('reason'), by: me.user });
        back = '/production';
      }
      else if (url.pathname === '/corrections/request') {
        const lines = Object.fromEntries([...f].filter(([k]) => k.startsWith('q_')).map(([k, v]) => [k.slice(2), v]));
        store.requestCorrection({ owner: g('owner'), run: g('run'), value: f.has('value') ? g('value') : lines, reason: g('reason'), by: me.user });
        back = '/corrections';
      } else if (url.pathname === '/corrections/decide') {
        store.decideCorrection(g('id'), { by: me.user, role: me.role, approve: g('decision') === 'approve' });
        back = '/corrections';
      }
      else if (url.pathname === '/food') store.purchase(g('id'), g('code'), g('status'));
      else if (url.pathname === '/ordered') store.ordered(Number(g('id')), g('qty'), g('run'), me.user);
      else if (url.pathname === '/ordered/decide') store.decideOrder(g('id'), { by: me.user, role: me.role, approve: g('decision') === 'approve' });
      else if (url.pathname === '/receive') store.receive(Number(g('id')), g('qty'), { by: me.user, run: g('run'), reason: g('reason') });
      else if (url.pathname === '/receive/decide') store.decideReceipt(g('id'), { by: me.user, role: me.role, approve: g('decision') === 'approve' });
      else if (url.pathname === '/count') {
        store.submitCount(Object.fromEntries([...f].filter(([k]) => /^m\d+$/.test(k)).map(([k, v]) => [k.slice(1), v])), { reason: g('reason'), by: me.user });
        back = '/count';
      } else if (url.pathname === '/count/decide') {
        store.decideCount(g('id'), { by: me.user, role: me.role, approve: g('decision') === 'approve' });
        back = '/count';
      } else if (url.pathname === '/permissions') {
        store.changePermission({ by: me.user, role: me.role, account: g('account'), permission: g('permission'), action: g('permissionAction') });
        back = '/permissions';
      } else if (url.pathname === '/code/change') {
        store.requestCodeChange({ channel: g('channel'), sku: g('sku'), product: g('product'), reason: g('reason'), by: me.user });
        back = '/products';
      } else if (url.pathname === '/code/decide') {
        store.decideCodeChange(g('id'), { by: me.user, role: me.role, approve: g('decision') === 'approve' });
        back = '/products';
      } else if (['/product', '/code', '/ratios'].includes(url.pathname)) {
        if (url.pathname === '/product') store.saveProduct({ code: g('code'), name: g('name'), parts: parseParts(g('parts')) });
        else if (url.pathname === '/code') store.mapCode(g('channel'), g('sku'), g('product'));
        else store.setRatios(g('product'), Object.fromEntries(Object.keys(CHANNELS).map((c) => [c, g(c)])));
        back = '/products';
      } else return reply(res, 404, layout('見つかりません', ''));
      res.writeHead(303, { Location: `${back}?done=1` });
      return res.end();
    } catch (error) {
      const known = error instanceof UserError;
      if (!known) onError(error);
      const message = known ? error.message : 'エラーが起きました';
      return api ? reply(res, known ? 400 : 500, JSON.stringify({ error: message }), 'application/json') : reply(res, known ? 400 : 500, layout('できませんでした', '<p><a href="/">最初に戻る</a></p>', message));
    }
  });
}

module.exports = { makeServer };

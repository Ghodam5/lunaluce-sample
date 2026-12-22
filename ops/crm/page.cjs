'use strict';
const { ROUTES } = require('./cases.cjs');
const { customerNo } = require('./customers.cjs');

const escape = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const yen = (n) => `${Number(n).toLocaleString('ja-JP')}円`;
const day = (iso) => (iso ? new Date(new Date(iso).getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : '');
const orderLink = (key, label) => `<a href="/order?key=${encodeURIComponent(key)}">${escape(label)}</a>`;
const input = (label, name, value = '', extra = '') => `<label>${label}<input name="${name}" value="${escape(value)}" ${extra}></label>`;
const area = (label, name, value = '', rows = 4) => `<label>${label}<textarea name="${name}" rows="${rows}">${escape(value)}</textarea></label>`;
const select = (label, name, options, selected) => `<label>${label}<select name="${name}">${options.map(([v, t]) => `<option value="${escape(v)}"${String(v) === String(selected) ? ' selected' : ''}>${escape(t)}</option>`).join('')}</select></label>`;
const form = (action, inner, button) => `<form method="post" action="${action}">${inner}<button>${button}</button></form>`;
const table = (heads, rows) => `<table><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr>${rows.join('') || `<tr><td colspan="${heads.length}">ありません</td></tr>`}</table>`;

const layout = (title, body, message = '') => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><style>
body{font-family:system-ui,sans-serif;margin:0 auto;max-width:960px;padding:12px;line-height:1.6}table{border-collapse:collapse;width:100%;display:block;overflow-x:auto}td,th{border:1px solid #ccc;padding:4px 8px;text-align:left;white-space:nowrap}
.late{background:#fde2e2;color:#8a0000}label{display:block;margin:6px 0}input,select,textarea{font:inherit;padding:4px}textarea{width:100%;box-sizing:border-box}button{font:inherit;padding:4px 14px;margin:4px 0}
.msg{border:1px solid #ccc;border-radius:6px;padding:8px;margin:8px 0;white-space:pre-wrap}.memo{background:#fff6d5}.out,.faq,.ack{background:#eef5ff}.note{background:#fff0c2;padding:6px}.alert{background:#b00020;color:#fff;padding:8px;border-radius:6px}.alert a{color:#fff;margin-right:12px}nav a{margin-right:14px}</style></head><body>
<nav><a href="/cases">対応の一覧</a><a href="/cases/new">新しく記録する</a><a href="/customers">お客さん</a><a href="/settings">テンプレート・分類</a><a href="/retention">保管期間</a></nav><!--alerts-->
<h1>${escape(title)}</h1>${message ? `<p class="note">${escape(message)}</p>` : ''}${body}</body></html>`;

const caseTable = (cases) => table(['受けた日', 'お客さん', '注文番号', '経路', '分類', '状態', '担当', '件名'], cases.map((c) =>
  `<tr${c.overdue ? ' class="late"' : ''}><td>${day(c.received_at)}${c.overdue ? '（返事待ち）' : ''}</td><td>${escape(c.customerName)}</td><td>${c.order_key ? orderLink(c.order_key, c.orderNumber) : ''}</td><td>${escape(c.routeName)}</td><td>${escape(c.category)}${c.supplier ? '（発注元）' : ''}</td><td>${escape(c.status)}</td><td>${escape(c.assignee)}</td><td><a href="/cases/${c.id}">${escape(c.subject)}</a></td></tr>`));

const banner = (alerts) => (alerts.length ? `<div class="alert" role="alert"><b>急ぎ ${alerts.length}件（クレーム・発注元）</b><br>${alerts.map((c) => `<a href="/cases/${c.id}">${c.supplier ? '発注元' : 'クレーム'}：${escape(c.customerName)}「${escape(c.subject)}」</a>`).join('')}</div>` : '');

function casesPage({ cases, statuses, tab, late, warning, message }) {
  const tabs = [...statuses.map((s) => s.name), '全部'].map((name) => {
    const count = name === '全部' ? cases.length : cases.filter((c) => c.status === name).length;
    return `<a href="/cases?tab=${encodeURIComponent(name)}">${name === tab ? `<b>${escape(name)}</b>` : escape(name)} ${count}</a>`;
  }).join(' | ');
  return layout('対応の一覧', `<p>${tabs}</p><p>返事待ち（赤）：${late}件</p>${warning ? `<p class="note">${escape(warning)}</p>` : ''}<meta http-equiv="refresh" content="60">${caseTable(tab === '全部' ? cases : cases.filter((c) => c.status === tab))}`, message);
}

const KIND = { in: '受けた', out: '返した', ack: '自動の受付返信', faq: '自動の答え', memo: '社内メモ（お客さんには見えません）' };
const STATE = { preview: '見本：送っていません', held: '試験のあて先ではないので送っていません', unknown: '送れたか不明。確かめてください', copy: '未送信：モールの画面に貼って送る', sent: '送信済み', manual: '手で送った・伝えた' };

function casePage({ c, statuses, categories, templates, message, chosen = '', faqId = '' }) {
  const who = input('担当者の名前', 'by', c.assignee, 'required maxlength="40"');
  const history = c.messages.map((m) => `<div class="msg ${m.kind}"><b>${KIND[m.kind]}</b> ${day(m.at)} ${escape(m.by)} ${escape(STATE[m.state] || '')}\n${escape(m.text)}${m.ja && m.ja !== m.text ? `\n── 日本語 ──\n${escape(m.ja)}` : ''}${m.state === 'copy' ? form(`/cases/${c.id}/pasted`, `<input type="hidden" name="messageId" value="${m.id}">`, 'モールに貼って送った') : ''}</div>`).join('');
  const d = c.draft;
  const check = d ? `<h2>送る前の確かめ</h2><p>宛先：${escape(c.route === 'mail' ? c.address : `${c.routeName}の画面に貼る`)}<br>件名：${escape(d.subject)}</p>
    <h3>送る文</h3><div class="msg">${escape(d.text)}</div>${d.back ? `<h3>日本語に戻した文（機械翻訳）</h3><div class="msg">${escape(d.back)}</div><h3>書いた日本語</h3><div class="msg">${escape(d.japanese)}</div>` : ''}
    ${form(`/cases/${c.id}/send`, `<input type="hidden" name="messageId" value="${d.messageId}">`, c.route === 'mail' && c.address ? 'この文を送る' : 'この文を使う')}` : '';
  const starts = templates.map((t) => `<a href="/cases/${c.id}?template=${encodeURIComponent(t.name)}">${escape(t.name)}</a>`).join(' / ');
  return layout(`対応${c.id}：${c.subject}`, `
    <p>お客さん：${c.customer_id ? `<a href="/customers/${c.customer_id}">${customerNo(c.customer_id)} ${escape(c.customerName)}</a>` : `${escape(c.customerName)}（未登録）`}
    ／注文：${c.order_key ? orderLink(c.order_key, c.orderNumber) : 'なし'}／${escape(c.routeName)}${c.address ? `（${escape(c.address)}）` : ''}${c.supplier ? '／発注元' : ''}${c.overdue ? ' <span class="late">返事待ち</span>' : ''}</p>
    ${c.alert ? form(`/cases/${c.id}/seen`, input('担当者の名前', 'by', c.assignee, 'required maxlength="40"'), 'アラートを確認した') : ''}
    ${form(`/cases/${c.id}/update`, select('状態', 'status', statuses.map((s) => [s.name, s.name]), c.status) + select('分類', 'category', categories.map((s) => [s.name, s.name]), c.category) + input('担当', 'assignee', c.assignee, 'maxlength="40"') + input('お客さん番号（数字）', 'customerId', c.customer_id || '', 'inputmode="numeric"'), '変える')}
    <h2>やりとり</h2>${history}${check}
    <h2>返事を書く（日本語）</h2>${c.faq ? `<p class="note">よくある質問「${escape(c.faq.title)}」の答えがあります。<a href="/cases/${c.id}?faq=${c.faq.id}">下の欄に入れる</a></p>` : ''}
    ${starts ? `<p>テンプレート：${starts}</p>` : ''}
    ${form(`/cases/${c.id}/draft`, `<input type="hidden" name="faqId" value="${escape(faqId)}">${area(c.language === 'ja' ? '返事' : `返事（送るときに ${escape(c.language)} に訳します。訳さない言葉は {{ }} で囲む）`, 'japanese', chosen || d?.japanese || '', 8)}${who}`, '確かめる')}
    <h2>ほかの方法で返した（電話など）</h2>${form(`/cases/${c.id}/reply`, area('伝えた内容', 'text', '', 3) + who, '記録する')}
    <h2>社内メモ</h2>${form(`/cases/${c.id}/memo`, area('メモ', 'text', '', 3) + who, 'メモを足す')}`, message);
}

function newPage({ categories, message }) {
  return layout('新しく記録する', form('/cases/new', select('経路', 'route', ['phone', 'rakuten', 'yahoo', 'other', 'mail'].map((r) => [r, ROUTES[r]]), 'phone')
    + input('お客さんの名前', 'name', '', 'maxlength="60"') + input('メールアドレス（あれば）', 'address') + input('注文番号（あれば。例 shop:1001）', 'orderKey')
    + input('件名', 'subject', '', 'maxlength="200"') + area('内容', 'body', '', 6) + select('分類', 'category', [['', '自動で分ける'], ...categories.map((c) => [c.name, c.name])], ''), '記録する'), message);
}

function customersPage({ customers, query, message }) {
  return layout('お客さん', `<form method="get">${input('名前・電話・メール・注文番号', 'q', query)}<button>探す</button></form>
    ${table(['番号', 'お客さん', '販路', '購入回数', '合計金額', '最後に買った日', '式の日', '段階'], customers.map((c) =>
      `<tr><td>${c.no}</td><td><a href="/customers/${c.id}">${escape(c.name)}</a></td><td>${escape(c.channels.join('・'))}</td><td>${c.count}</td><td>${yen(c.total)}</td><td>${day(c.last).slice(0, 10)}</td><td>${escape(c.weddingDate)}</td><td>${escape(c.stage)}</td></tr>`))}
    <p><a href="/customers.csv">CSVを出す（顧客情報を見られる人だけ）</a></p>`, message);
}

const CONSENT = { yes: '同意あり', no: '同意なし', asking: '確認中' };
function customerPage({ c, cases, message }) {
  const consent = (address) => {
    const found = c.consents.find((x) => x.email === address);
    return address ? `${escape(address)}（${found ? `${CONSENT[found.state]} ${day(found.answered_at || found.asked_at)}` : '回答なし'}）` : 'なし';
  };
  return layout(`${c.no} ${c.name}`, `<p>電話：${escape(c.phone)}／メール：${escape(c.emails.join('、'))}<br>購入回数：${c.count}／合計：${yen(c.total)}／段階：${escape(c.stage)}<br>
    式の日：${escape(c.weddingDate) || 'なし'}<br>新郎さん：${consent(c.groomEmail)}<br>新婦さん：${consent(c.brideEmail)}</p>
    <h2>購入履歴</h2>${c.merged ? '<p>名前と電話番号が同じ注文をまとめています。別の人なら「切り離す」。</p>' : ''}
    ${table(['日付', '販路', '注文番号', '金額', '商品', ''], c.orders.map((o) => `<tr><td>${day(o.placed_at).slice(0, 10)}</td><td>${escape(o.channel)}</td><td>${orderLink(o.key, o.number)}</td><td>${yen(o.total)}${o.cancelled ? '（取消）' : ''}</td><td>${escape(o.items.map((i) => i.name).join('、'))}</td><td>${c.merged ? form(`/customers/${c.id}/detach`, `<input type="hidden" name="orderKey" value="${escape(o.key)}">`, '切り離す') : ''}</td></tr>`))}
    <h2>同じ人をまとめる</h2>${form(`/customers/${c.id}/merge`, input('まとめる相手のお客さん番号（数字）', 'from', '', 'required inputmode="numeric"'), 'この人にまとめる')}
    <h2>対応記録</h2>${caseTable(cases)}<h2>送ったステップメール・DM</h2><p>（後で作るブロックの場所）</p>`, message);
}

function orderPage({ order, cases, translated, message }) {
  return layout(`注文 ${order.number}`, `<p>販路：${escape(order.channel)}／お客さん：<a href="/customers/${order.customer_id}">${customerNo(order.customer_id)}</a>／${yen(order.total)}</p>
    ${table(['商品', '数', '名入れなど'], JSON.parse(order.items).map((i) => `<tr><td>${escape(i.name)}</td><td>${escape(i.quantity)}</td><td>${escape(Object.entries(i.options || {}).map(([k, v]) => `${k}：${v}`).join('／'))}</td></tr>`))}
    ${translated ? `<h2>日本語訳（機械翻訳。名入れは原文を使う）</h2>${table(['欄', '原文', '日本語'], translated.map((t) => `<tr><td>${escape(t.label)}</td><td>${escape(t.original)}</td><td>${escape(t.ja)}</td></tr>`))}` : `<p><a href="/order?key=${encodeURIComponent(order.key)}&translate=1">外国語の文字を訳して見る</a></p>`}
    <h2>対応記録</h2>${caseTable(cases)}`, message);
}

function settingsPage({ statuses, categories, templates, faqs, min, message }) {
  return layout('テンプレート・分類', `<h2>状態</h2><p>${statuses.map((s) => `${escape(s.name)}${s.meaning === 'done' ? '（終わり扱い）' : ''}`).join('、')}</p>
    ${form('/settings/option', '<input type="hidden" name="kind" value="status">' + input('新しい状態', 'name', '', 'required') + select('扱い', 'meaning', [['open', 'まだ続く'], ['done', '終わり']], 'open'), '増やす')}
    <h2>分類</h2><p>${categories.map((s) => escape(s.name)).join('、')}</p>${form('/settings/option', '<input type="hidden" name="kind" value="category">' + input('新しい分類', 'name', '', 'required'), '増やす')}
    <h2>返事のテンプレート</h2>${templates.map((t) => `<div class="msg"><b>${escape(t.name)}</b>\n${escape(t.body)}</div>`).join('')}${form('/settings/template', input('名前', 'name', '', 'required') + area('本文', 'body'), '保存')}
    <h2>よくある質問の自動の答え</h2><p>人がそのまま${min}回送ると、自動にできます。クレームと発注元には自動で答えません。</p>
    ${faqs.map((f) => `<div class="msg"><b>${escape(f.title)}</b>（言葉：${escape(f.keywords.join('、'))}／そのまま送った ${f.approved}回／${f.auto ? '自動' : '人が承認'}）\n${escape(f.answers.ja)}${form('/settings/faq-auto', `<input type="hidden" name="id" value="${f.id}"><input type="hidden" name="on" value="${f.auto ? 0 : 1}">`, f.auto ? '人の承認に戻す' : '自動にする')}</div>`).join('')}
    ${form('/settings/faq', input('質問の名前', 'title', '', 'required') + input('当てはめる言葉（「、」で区切る）', 'keywords', '', 'required') + area('日本語の答え', 'ja') + area('英語の答え（任意）', 'en'), '足す')}`, message);
}

function retentionPage({ candidates, unfinished, message }) {
  const rows = candidates.map((c) => `<tr><td><input type="checkbox" name="token" value="${c.token}"></td><td><a href="/cases/${c.id}">${c.id}</a></td><td>${day(c.lastAt).slice(0, 10)}</td><td>${c.years}年（${c.order ? '注文関係' : 'その他'}）</td><td>${escape(c.category)}</td><td>${escape(c.subject)}</td></tr>`);
  return layout('保管期間を過ぎた対応記録', `<p>最後のやりとりから、注文に関わるものは7年、ほかは3年。自動では消しません。選んで「消す」と、本文・件名・名前・アドレスが消えます（元に戻せません）。日付と分類は残ります。</p>
    <form method="post" action="/retention">${table(['消す', '対応', '最後のやりとり', '保管期間', '分類', '件名'], rows)}${input('確認した人の名前', 'by', '', 'required maxlength="40"')}<button>選んだ記録の本文を消す</button></form>
    <p>期間を過ぎていて、まだ終わっていない記録：${unfinished.length}件（先に状態を終わりにすると、候補に入ります）</p>`, message);
}

module.exports = { banner, retentionPage, casesPage, casePage, newPage, customersPage, customerPage, orderPage, settingsPage, layout, escape };

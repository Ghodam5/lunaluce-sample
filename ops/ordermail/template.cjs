'use strict';
// メールの差し込み。お客さんの文字は一度だけ入れる（入れた文字の中の {…} は展開しない）。
const FIELDS = ['店名', 'お客さんの名前', 'ごあいさつ', '注文番号', '商品', '名入れの文字', '式の日',
  'お届け希望日', '出す日', '送り状番号', '追跡の案内', '残りの便', '書類の名前', '領収書のリンク', 'お届け予定'];
// 中身がないときは、その行ごと消してよい項目。ここにない項目が空なら、そのメールは出さない。
const OPTIONAL = new Set(['名入れの文字', '式の日', 'お届け希望日', '出す日', '残りの便', '領収書のリンク']);
const { estimateText } = require('./estimate.cjs');
const MARK = /\{([^{}\n]+)\}/g;

// 件名や宛先に改行などを混ぜられないようにする。
const oneLine = (s) => String(s ?? '').replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim();

function day(value) {
  if (!value) return '';
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(value);
  const date = m && new Date(Date.UTC(+m[1], m[2] - 1, +m[3]));
  if (!date || date.toISOString().slice(0, 10) !== value) return '';
  return `${+m[1]}年${+m[2]}月${+m[3]}日（${'日月火水木金土'[date.getUTCDay()]}）`;
}

function context(job, config) {
  const { order, parcel, restParcels = 0 } = job;
  const quantities = parcel ? parcel.lines : order.lines.map((l) => ({ lineId: l.id, quantity: l.quantity }));
  const items = quantities.map(({ lineId, quantity }) => {
    const line = order.lines.find((l) => l.id === lineId);
    if (!line) throw new Error(`注文にない明細が便にある: ${lineId}`);
    return { line, quantity };
  });
  // 指定の内容は商品ごとに、全部の項目を出す（どの品の文字かをお客さんが確かめられるように）。
  const chosen = items.flatMap(({ line }) => {
    const rows = Object.entries(line.options || {}).map(([k, v]) => [oneLine(k), String(v ?? '').trim()]).filter(([, v]) => v);
    return rows.length ? [`・${oneLine(line.name)}`, ...rows.map(([k, v]) => `　${k}：${v.replace(/\r?\n/g, '\n　　')}`)] : [];
  });
  const count = order.purchaseCount;
  return {
    店名: config.shopName,
    お客さんの名前: oneLine(order.buyer?.name),
    ごあいさつ: count > 1 ? 'いつもご利用いただきありがとうございます。'
      : count === 1 ? 'はじめてのご注文、ありがとうございます。' : 'このたびはご注文ありがとうございます。',
    注文番号: oneLine(order.number),
    商品: items.map(({ line, quantity }) => `・${oneLine(line.name)} × ${quantity}`).join('\n'),
    名入れの文字: chosen.join('\n'),
    式の日: day(order.weddingDate),
    お届け希望日: day(order.delivery?.date),
    出す日: day(order.shipDate),
    送り状番号: (parcel?.tracking || []).join('、'),
    追跡の案内: parcel?.tracking?.length ? config.trackingUrl : '',
    残りの便: restParcels ? `残りの品は別の便（あと${restParcels}便）でお送りします。` : '',
    書類の名前: order.receiptLabel || '領収書', // 代引きは「納品書」
    領収書のリンク: order.receiptUrl || '',
    お届け予定: job.scene === 'received' ? estimateText(job.estimate, order) : job.dateText || '',
  };
}

function render(template, values) {
  const missing = new Set();
  const fill = (text) => text.replace(MARK, (all, field) => {
    if (!FIELDS.includes(field)) throw new Error(`差し込みにない項目です: ${all}`);
    if (!values[field]) missing.add(field);
    return values[field] || '';
  });
  const lines = [];
  for (const source of template.body) {
    const fields = [...source.matchAll(MARK)].map((m) => m[1]);
    if (fields.some((f) => OPTIONAL.has(f) && !values[f])) continue;
    lines.push(fill(source));
  }
  const subject = oneLine(fill(template.subject));
  return { subject, body: lines.join('\n'), missing: [...missing] };
}

module.exports = { FIELDS, OPTIONAL, context, render, day, oneLine };

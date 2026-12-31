'use strict';
// 注文の分割。注文（明細・金額）は書き換えず、「便」の一覧（plan）を返す。通信も保存もしない。
// plan: { orderNumber, revision, nextNo, parcels: [...], history: [...] }
// parcel: { no, ref, lines: [{ lineId, quantity }], reason, requestedDate, requestedTime, destination, exportedAt, tracking: [] }
//   ref は送り状の「お客様管理番号」。1便目は注文番号のまま、2便目から 注文番号-2, -3 …（一度使った番号は使い回さない）。

const { paymentKind } = require('./payment.cjs');

class SplitError extends Error {}
const fail = (message) => { throw new SplitError(message); };
const copy = (value) => structuredClone(value);
const locked = (parcel) => Boolean(parcel.exportedAt || parcel.tracking.length);
const findParcel = (plan, no) => plan.parcels.find((p) => p.no === no) || fail(`${no}便目がない`);

function changed(plan, by, what, at) {
  plan.revision += 1;
  plan.history.push({ at, by, what });
  return plan;
}

function createPlan(order) {
  if (!order?.number) fail('注文番号がない');
  if (!order.lines?.length) fail('明細がない');
  const ids = order.lines.map((l) => l.id);
  if (new Set(ids).size !== ids.length) fail('明細の番号が重なっている');
  if (!order.lines.every((l) => Number.isInteger(l.quantity) && l.quantity > 0)) fail('数量が正しくない');
  return {
    orderNumber: String(order.number),
    revision: 1,
    nextNo: 2,
    parcels: [{
      no: 1, ref: String(order.number),
      lines: order.lines.map((l) => ({ lineId: l.id, quantity: l.quantity })),
      reason: '', requestedDate: order.delivery?.date || '', requestedTime: order.delivery?.time || '',
      destination: null, // null は注文の届け先
      exportedAt: '', tracking: [],
    }],
    history: [],
  };
}

// from 便から items を取り出して新しい便にする。
function split(order, plan, { from = 1, items, reason, requestedDate = '', requestedTime = '', destination = null, by = 'staff', at = new Date().toISOString() }, config) {
  if (!config.allowCashOnDelivery) {
    const payment = paymentKind(order.paymentMethod);
    if (payment === 'cod') fail('代金引換の注文は分けられない（金額の扱いが決まっていない）');
    if (payment === 'unknown') fail(`支払方法「${order.paymentMethod || 'なし'}」が代引きかどうか分からないので分けられない（スタッフが確認）`);
  }
  if (plan.parcels.length >= config.maxParcels) fail(`分けられるのは${config.maxParcels}便まで`);
  if (!reason) fail('分ける理由がない');
  if (!items?.length) fail('分ける品がない');
  const next = copy(plan);
  const source = findParcel(next, from);
  if (locked(source)) fail('送り状を出した便は分けられない');
  const moved = [];
  for (const { lineId, quantity } of items) {
    if (moved.some((m) => m.lineId === lineId)) fail('同じ明細が2回指定されている');
    const line = source.lines.find((l) => l.lineId === lineId) || fail(`${from}便目にない明細（${lineId}）`);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > line.quantity) fail(`数量が正しくない（${lineId} は ${line.quantity} まで）`);
    line.quantity -= quantity;
    moved.push({ lineId, quantity });
  }
  source.lines = source.lines.filter((l) => l.quantity > 0);
  if (!source.lines.length) fail('元の便が空になる');
  const no = next.nextNo;
  next.nextNo += 1;
  next.parcels.push({
    no, ref: `${next.orderNumber}${config.refSeparator}${no}`, lines: moved,
    reason, requestedDate, requestedTime, destination, exportedAt: '', tracking: [],
  });
  return changed(next, by, `${from}便目から${no}便目を分けた（${reason}）`, at);
}

// 分けた便を戻す。
function merge(plan, { from, into = 1, by = 'staff', at = new Date().toISOString() }) {
  if (from === into) fail('同じ便');
  if (from === 1) fail('1便目は残す（注文番号を持つ便）');
  const next = copy(plan);
  const source = findParcel(next, from);
  const target = findParcel(next, into);
  if (locked(source) || locked(target)) fail('送り状を出した便はまとめられない');
  for (const item of source.lines) {
    const same = target.lines.find((l) => l.lineId === item.lineId);
    if (same) same.quantity += item.quantity;
    else target.lines.push(item);
  }
  if (source.voided) target.voided = [...(target.voided ?? []), ...source.voided];
  next.parcels = next.parcels.filter((p) => p.no !== from);
  return changed(next, by, `${from}便目を${into}便目に戻した`, at);
}

const isNamed = (line, config) => config.nameKeys.some((key) => {
  const value = String(line.options?.[key] ?? '').trim();
  return value !== '' && !/^(なし|無し|しない|不要)$/.test(value);
});

// 「名入れの物だけ後から送る」の案。分ける必要がなければ null。
function suggestNameLater(order, plan, config) {
  const parcel = findParcel(plan, 1);
  const named = parcel.lines.filter((item) => isNamed(order.lines.find((l) => l.id === item.lineId), config));
  if (!named.length || named.length === parcel.lines.length) return null;
  return { from: 1, items: copy(named), reason: '名入れの品を後から送る' };
}

// 追加でお客さんに請求する送料（計算するだけ。決済や注文の金額は変えない）。
function extraShippingFee(plan, config) {
  const fee = config.shippingFee;
  if (fee.mode === 'none') return 0;
  if (fee.mode !== 'per_extra_parcel' || !Number.isInteger(fee.amount) || fee.amount < 0) fail('送料の設定が正しくない');
  return plan.parcels.filter((p) => p.no !== 1 && fee.chargeReasons.includes(p.reason)).length * fee.amount;
}

// 全部の便を足すと注文と同じになることを確かめる。注文が後から変わったときもここで分かる。
function check(order, plan) {
  const total = new Map();
  for (const parcel of plan.parcels) {
    for (const item of parcel.lines) total.set(item.lineId, (total.get(item.lineId) || 0) + item.quantity);
  }
  const problems = order.lines.filter((l) => total.get(l.id) !== l.quantity)
    .map((l) => `明細${l.id}: 注文 ${l.quantity} / 便の合計 ${total.get(l.id) || 0}`);
  for (const id of total.keys()) {
    if (!order.lines.some((l) => l.id === id)) problems.push(`注文にない明細が便にある: ${id}`);
  }
  return problems;
}

// 送り状CSVを出した印。出した後は中身を変えられない。
function markExported(plan, nos, { by = 'staff', at = new Date().toISOString() } = {}) {
  const next = copy(plan);
  for (const no of nos) findParcel(next, no).exportedAt ||= at;
  return changed(next, by, `送り状を出した（${nos.join(',')}便目）`, at);
}

// 発送を取り消した便の送り状を旧伝票にして（履歴に残し、もう使わない）、もう一度出せるようにする。取り消しが承認されたかは、呼ぶ側が確かめる。
// 前の番号は voided に残し、遅れて取り込まれても使わない。まだ取り込んでいない時は、前の番号を tracking で渡す。
function reissue(plan, no, { tracking = [], reason, by = 'staff', at = new Date().toISOString() } = {}) {
  if (!reason) fail('送り状を出し直す理由がない');
  const next = copy(plan);
  const parcel = findParcel(next, no);
  if (!locked(parcel)) fail('送り状をまだ出していない便');
  const old = [...new Set([...parcel.tracking, ...tracking.map((n) => String(n).replace(/[-\s]/g, ''))])];
  if (!old.length || old.some((n) => !/^\d{12}$/.test(n))) fail('前の伝票番号が分からない（番号が分からないと、遅れて届いた時に止められない）');
  parcel.voided = [...(parcel.voided ?? []), ...old];
  parcel.tracking = [];
  parcel.exportedAt = '';
  return changed(next, by, `${no}便目の送り状を旧伝票にした（${reason}・番号 ${old.join('、')}。もう使えない）`, at);
}

// 伝票番号の取り込み。rows: [{ ref, tracking }]。無効にした番号は書き込まず voided に返す。
// 番号の形が違う・別の便と同じ番号がある → 何も書き込まずエラー。知らない ref は unmatched に返す。
function importTracking(plans, rows, { by = 'staff', at = new Date().toISOString() } = {}) {
  const next = copy(plans);
  const byRef = new Map();
  const owners = new Map();
  for (const plan of next) {
    for (const parcel of plan.parcels) {
      if (byRef.has(parcel.ref)) fail(`お客様管理番号が重なっている: ${parcel.ref}`);
      byRef.set(parcel.ref, { plan, parcel });
      for (const number of [...parcel.tracking, ...(parcel.voided ?? [])]) owners.set(number, parcel.ref);
    }
  }
  const unmatched = [];
  const voided = [];
  const touched = new Set();
  for (const row of rows) {
    const ref = String(row.ref ?? '').normalize('NFKC').trim();
    const number = String(row.tracking ?? '').normalize('NFKC').replace(/[-\s]/g, '');
    const hit = byRef.get(ref);
    if (!hit) { unmatched.push(ref); continue; }
    if (!/^\d{12}$/.test(number)) fail(`${ref} の伝票番号を確認してください`);
    if (owners.has(number) && owners.get(number) !== ref) fail(`別の便に同じ伝票番号がある: ${ref} と ${owners.get(number)}`);
    owners.set(number, ref);
    if (hit.parcel.voided?.includes(number)) { voided.push(number); continue; }
    if (!hit.parcel.tracking.includes(number)) { hit.parcel.tracking.push(number); touched.add(hit.plan); }
  }
  for (const plan of touched) changed(plan, by, '伝票番号を取り込んだ', at);
  const missing = next.flatMap((plan) => plan.parcels.filter((p) => !p.tracking.length).map((p) => p.ref));
  return { plans: next, unmatched, missing, voided };
}

// 注文全体の発送の進み具合。
function progress(plan) {
  const sent = plan.parcels.filter((p) => p.tracking.length).length;
  return { sent, total: plan.parcels.length, state: !sent ? '未発送' : sent < plan.parcels.length ? '一部発送' : '全部発送' };
}

module.exports = { SplitError, createPlan, split, merge, suggestNameLater, extraShippingFee, check, markExported, reissue, importTracking, progress };

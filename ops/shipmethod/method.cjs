'use strict';
// 配送方法の切り替え：便の中身（商品コードと個数）から、送り方と箱の大きさを選ぶ。通信も保存もせず、注文の金額も変えない。
// 注文の明細には sku が必要。便は ../ordersplit の plan をそのまま使う。
const { split } = require('../ordersplit/split.cjs');
const { paymentKind } = require('../ordersplit/payment.cjs');

const BOX_REASON = '箱が分かれる';
const EPS = 1e-9;
const TEMPS = ['normal', 'cool', 'frozen'];

function checkConfig(config) {
  const problems = [];
  if (!config.sizes?.length) problems.push('sizes がない');
  if (!config.sizes?.includes(config.coolMaxSize)) problems.push('coolMaxSize が sizes にない');
  if (!Number.isInteger(config.nekopos?.maxBoxes) || config.nekopos.maxBoxes < 1) problems.push('nekopos.maxBoxes が正しくない');
  for (const [name, c] of Object.entries(config.classes || {})) {
    if (!TEMPS.includes(c.temp)) problems.push(`${name}: ${c.temp ? 'temp が正しくない' : 'temp（温度帯）が書いていない'}`);
    let before = 0;
    for (const size of ['nekopos', ...config.sizes]) {
      const n = c.capacity?.[size];
      if (n === undefined) continue;
      if (!Number.isInteger(n) || n < 1) problems.push(`${name}: ${size} の入り数が正しくない`);
      else if (size !== 'nekopos') {
        if (n < before) problems.push(`${name}: ${size} の入り数が小さい箱より少ない`);
        before = n;
      }
    }
  }
  for (const [sku, name] of Object.entries(config.products || {})) {
    if (!config.classes?.[name]) problems.push(`${sku}: class「${name}」がない`);
  }
  return problems;
}

// この箱に入れたときの埋まり具合（1以下なら入る）
const fill = (items, size) => items.reduce((sum, i) => sum + (i.quantity ? i.quantity / (i.capacity[size] || 0) : 0), 0);
const boxLines = (items) => items.map(({ lineId, quantity }) => ({ lineId, quantity }));

// 一番大きい箱に詰めてから、箱ごとに入る一番小さい大きさにする
function pack(items, temp, config) {
  const sizes = temp === 'normal' ? config.sizes : config.sizes.slice(0, config.sizes.indexOf(config.coolMaxSize) + 1);
  const max = sizes.at(-1);
  const tooBig = items.filter((i) => !i.capacity[max]);
  if (tooBig.length) return { problems: tooBig.map((i) => `${i.sku}: ${max}サイズに入らない`) };
  const boxes = [];
  const sorted = [...items].sort((a, b) => a.capacity[max] - b.capacity[max]);
  for (const item of sorted) {
    let rest = item.quantity;
    for (let i = 0; rest > 0; i += 1) {
      boxes[i] ||= [];
      const room = Math.floor((1 - fill(boxes[i], max)) * item.capacity[max] + EPS);
      const quantity = Math.min(rest, room);
      if (quantity > 0) boxes[i].push({ ...item, quantity });
      rest -= quantity;
    }
  }
  return {
    boxes: boxes.map((inside) => ({
      method: '宅急便', temp, size: sizes.find((size) => fill(inside, size) <= 1 + EPS), lines: boxLines(inside),
    })),
  };
}

// 1便ぶんの送り方を決める。
function chooseParcel(order, parcel, config) {
  const result = { no: parcel.no, ref: parcel.ref, state: 'ok', boxes: [], notes: [], problems: [] };
  const manual = (...why) => ({ ...result, state: 'manual', boxes: [], problems: why });
  if (parcel.exportedAt || parcel.tracking.length) return { ...result, state: 'locked', notes: ['送り状を出した便は変えない'] };

  const items = [];
  const unknown = [];
  for (const { lineId, quantity } of parcel.lines) {
    const line = order.lines.find((l) => l.id === lineId);
    const sku = String(line?.sku ?? '').trim();
    const c = config.classes[config.products[sku]];
    if (!c) unknown.push(`${sku || `明細${lineId}`}: 入り数が登録されていない`);
    else if (!TEMPS.includes(c.temp)) unknown.push(`${sku}: 温度帯（常温・冷蔵・冷凍）が登録されていない`); // 常温と推測しない
    else items.push({ lineId, quantity, sku, capacity: c.capacity, temp: c.temp });
  }
  if (unknown.length) return manual(...unknown);
  const payment = paymentKind(order.paymentMethod);
  if (payment === 'unknown') return manual(`支払方法「${order.paymentMethod || 'なし'}」が代引きかどうか分からない`);

  const neko = config.nekopos;
  const cod = payment === 'cod';
  if (neko.enabled && items.every((i) => i.capacity.nekopos)) {
    const why = [];
    if (!neko.allowMixedProducts && new Set(items.map((i) => i.sku)).size > 1) why.push('違う商品は同梱できない');
    if (fill(items, 'nekopos') > neko.maxBoxes + EPS) why.push('個数が多い');
    if (!neko.allowRequestedDate && (parcel.requestedDate || parcel.requestedTime)) why.push('日時指定がある');
    if (!neko.allowCashOnDelivery && cod) why.push('代金引換');
    if (!why.length) {
      // 1通ずつ順に詰める
      let room = 0;
      for (const item of items) {
        let rest = item.quantity;
        while (rest > 0) {
          if (room < 1 / item.capacity.nekopos - EPS) { result.boxes.push({ method: 'ネコポス', temp: 'normal', size: 'nekopos', lines: [] }); room = 1; }
          const quantity = Math.min(rest, Math.floor(room * item.capacity.nekopos + EPS));
          result.boxes.at(-1).lines.push({ lineId: item.lineId, quantity });
          room -= quantity / item.capacity.nekopos;
          rest -= quantity;
        }
      }
    } else result.notes.push(`ネコポス対象の品だが宅配便にする（${why.join('・')}）。送料を確認してください`);
  }

  if (!result.boxes.length) {
    for (const temp of TEMPS) {
      const group = items.filter((i) => i.temp === temp);
      if (!group.length) continue;
      const packed = pack(group, temp, config);
      if (packed.problems) return manual(...packed.problems);
      result.boxes.push(...packed.boxes);
    }
  }
  if (cod && result.boxes.length > 1) return manual(`代金引換で箱が${result.boxes.length}個になる（分けられないのでスタッフが確認）`);
  return result;
}

// 送り方か温度帯が決まらず、出荷を止める理由。決まっていれば空。送り状を出した後の便も、もう一度見る。
function stopReason(order, parcel, config) {
  const { state, problems } = chooseParcel(order, { ...parcel, exportedAt: '', tracking: [] }, config);
  return state === 'manual' ? `送り方が決まっていません（${problems.join('、')}）` : '';
}

const choose = (order, plan, config) => plan.parcels.map((parcel) => chooseParcel(order, parcel, config));

// 1便に箱が2つ以上いるときの分け方。そのまま ordersplit の split() に渡せる。
function suggestBoxSplits(order, plan, config) {
  return choose(order, plan, config).filter((r) => r.state === 'ok' && r.boxes.length > 1).flatMap((r) => {
    const { requestedDate, requestedTime, destination } = plan.parcels.find((p) => p.no === r.no);
    return r.boxes.slice(1).map((box) => ({
      from: r.no, items: box.lines, reason: BOX_REASON, requestedDate, requestedTime, destination,
    }));
  });
}

// 案をまとめて分ける。1件でも分けられなければ例外になり、元の plan は変わらない。
function applyBoxSplits(order, plan, config, splitConfig, { by = 'staff', at } = {}) {
  return suggestBoxSplits(order, plan, config).reduce((p, s) => split(order, p, { ...s, by, at }, splitConfig), plan);
}

module.exports = { BOX_REASON, checkConfig, chooseParcel, stopReason, choose, suggestBoxSplits, applyBoxSplits };

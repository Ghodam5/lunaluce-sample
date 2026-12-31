'use strict';
// 伝票番号（Codexの保存の形 {orderId, no, control, tracking, recordedAt}）と出荷の確定から、発送メールの元を作る。
// 伝票番号が入っただけでは発送にしない。confirmed = [{orderId, no, shippedAt}] にある便だけが対象。
// 番号を書き込んだり直したりはしない。合わないものは held に出して、人が見る。
const { createPlan, check } = require('../ordersplit/split.cjs');

function shippingJobs(orders, plans, receipts, { partialShipment }, confirmed = []) {
  const jobs = [];
  const held = [];
  const unconfirmed = []; // 伝票番号はあるが、出荷の確定がまだ
  const shippedAt = (orderId, no) => {
    const at = confirmed.find((c) => c.orderId === orderId && c.no === no)?.shippedAt || '';
    return /(Z|[+-]\d\d:\d\d)$/.test(at) && !Number.isNaN(Date.parse(at)) ? at : '';
  };
  const byOrder = new Map();
  // 同じ伝票番号が別の注文や便に付いていたら、どちらの宛先が正しいか分からないので両方止める。
  const owners = new Map();
  for (const r of receipts) owners.set(String(r.tracking), (owners.get(String(r.tracking)) || new Set()).add(`${r.orderId}:${r.no}`));
  for (const row of receipts) {
    const order = orders.find((o) => o.id === row.orderId);
    const tracking = String(row.tracking ?? '');
    if (!order) { held.push({ row, reason: '注文が見つからない' }); continue; }
    if (!/^\d{12}$/.test(tracking)) { held.push({ row, reason: '伝票番号の形が違う' }); continue; }
    if (owners.get(tracking).size > 1) { held.push({ row, reason: '同じ伝票番号が別の注文か便にも付いている' }); continue; }
    if (row.control !== undefined && row.control !== `W${order.id}P${row.no}`) { held.push({ row, reason: '管理番号が注文と合わない' }); continue; }
    if (!byOrder.has(order)) byOrder.set(order, []);
    byOrder.get(order).push(row);
  }
  for (const [order, rows] of byOrder) {
    const plan = plans[order.id] || createPlan(order);
    if (check(order, plan).length) { held.push(...rows.map((row) => ({ row, reason: '便の中身が注文と合わない' }))); continue; }
    const unknown = rows.filter((r) => !plan.parcels.some((p) => p.no === r.no));
    held.push(...unknown.map((row) => ({ row, reason: 'ない便の番号' })));
    const parcels = plan.parcels.map((p) => {
      const old = rows.filter((r) => r.no === p.no && p.voided?.includes(String(r.tracking)));
      held.push(...old.map((row) => ({ row, reason: '旧伝票の番号（発送を取り消した時の番号）' })));
      const mine = rows.filter((r) => r.no === p.no && !old.includes(r));
      const at = shippedAt(order.id, p.no);
      // 1つの箱の伝票番号は1つ。出し直しで古い番号も渡された時、どちらが今の番号かをここでは決められない。
      if (new Set(mine.map((r) => r.tracking)).size > 1) {
        held.push(...mine.map((row) => ({ row, reason: '1つの箱に伝票番号が2つ以上ある（今の番号だけにする）' })));
        return { no: p.no, lines: p.lines, tracking: [], recordedAt: at };
      }
      if (mine.length && !at) unconfirmed.push({ orderId: order.id, no: p.no });
      // recordedAt は出荷を確定した時刻。自動送信の「開始時刻より後」はこれで見る。
      return { no: p.no, lines: p.lines, tracking: at ? [...new Set(mine.map((r) => r.tracking))].sort() : [], recordedAt: at };
    });
    const sent = parcels.filter((p) => p.tracking.length);
    const rest = parcels.length - sent.length;
    if (partialShipment === 'each') {
      for (const parcel of sent) {
        jobs.push({ scene: 'shipped', key: `shipped:${order.id}:${parcel.no}`, order, parcel, restParcels: rest, recordedAt: parcel.recordedAt });
      }
    } else if (partialShipment === 'wait_all') {
      if (rest || !sent.length) continue;
      const lines = order.lines.map((l) => ({ lineId: l.id, quantity: l.quantity }));
      const tracking = sent.flatMap((p) => p.tracking).sort();
      jobs.push({ scene: 'shipped', key: `shipped:${order.id}:all`, order, parcel: { lines, tracking }, recordedAt: sent.map((p) => p.recordedAt).sort().at(-1) });
    } else throw new Error('partialShipment の設定が正しくない');
  }
  return { jobs, held, unconfirmed };
}

const receivedJob = (order, estimate) => ({ scene: 'received', key: `received:${order.id}`, order, ...(estimate && { estimate }) });

module.exports = { shippingJobs, receivedJob };

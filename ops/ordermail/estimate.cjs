'use strict';
// 受注メールに載せるお届け予定。根拠がそろった便だけ日付を出し、ほかは「確認後にご案内します」。
// 式に間に合わないおそれは、仮の数字でも調べて priority の印を付ける（日付は出さない）。
const { planOrder, label, addDays, isDate } = require('../shipdate/plan.cjs');
const { createPlan, check } = require('../ordersplit/split.cjs');

const PENDING = 'お届け予定は確認後にご案内します。';
const PROOF_PENDING = '名入れ内容の確認後にお届け予定をご案内します。';
const ACCEPTED = 'ご注文を受け付けました。';

// 名入れの確認がまだか。needsProof の指定がなければ、名入れの項目がある注文は確認が要ると見る。
const awaitingProof = (order) => !order.confirmedAt
  && (order.needsProof ?? (order.lines || []).some((l) => Object.entries(l.options || {}).some(([k, v]) => k.includes('名入れ') && String(v).trim())));
// config.json の _provisional にこれが残っている間は、日付の根拠がそろっていない。
const BASIS = ['production', 'transit', 'cutoff'];
const monthDay = (iso) => `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日頃`;
const LATE = ['impossible', 'behind', 'today'];

// context = { config（shipdate の config.json）, calendar, now }
function estimate(order, plan, context) {
  const split = plan || createPlan(order);
  if (check(order, split).length) return { parcels: [], priority: Boolean(order.weddingDate), reasons: ['便の中身が注文と合わない'] };
  const unconfirmed = BASIS.some((key) => context.config._provisional?.includes(key));
  const reasons = new Set();
  let priority = false;
  const parcels = split.parcels.map((parcel) => {
    const lines = parcel.lines.map(({ lineId, quantity }) => ({ ...order.lines.find((l) => l.id === lineId), quantity }));
    const to = parcel.destination || order;
    const input = {
      ...order,
      needsProof: awaitingProof(order),
      prefecture: to.prefecture, address: to.address,
      requestedDate: parcel.requestedDate || order.delivery?.date || '',
      lines: lines.map((l) => ({ productCode: l.sku, category: l.category, name: l.name })),
    };
    const result = planOrder(input, context);
    // 希望日がある便は希望日（送り状で日を指定する前提）。日付指定のない便は、今から出せる日より前にしない。
    const ship = result.basis === 'no-date' && result.shipDate < result.earliestShip ? result.earliestShip : result.shipDate;
    const arrive = result.basis === 'requested' ? result.arriveBy : addDays(ship, result.transitDays);

    const why = [];
    if (unconfirmed) why.push('制作日数・配送日数などがまだ仮の数字');
    why.push(...result.warnings);
    if (result.provisional) why.push('名入れの確認がまだで、出荷日が決まらない');
    if (result.basis !== 'no-date' && result.status === 'impossible') why.push(`今から作っても間に合わない（最短で ${label(result.earliestArrival)} 着）`);
    else if (result.basis !== 'no-date' && result.status !== 'ok') why.push('予定に余裕がない');

    if (order.weddingDate) {
      // 希望日を外して、式だけに対して間に合うかを見る。式の日が使えないときも、人が見る。
      const wedding = planOrder({ ...input, requestedDate: '' }, context);
      if (wedding.basis !== 'wedding' || LATE.includes(wedding.status) || !isDate(order.weddingDate) || arrive >= order.weddingDate) {
        priority = true;
        why.push('式に間に合わないおそれ');
      }
    }
    const head = split.parcels.length > 1 ? `${parcel.no}便目：` : '';
    why.forEach((w) => reasons.add(head + w));
    return { no: parcel.no, items: lines.map((l) => l.name), date: why.length ? '' : monthDay(arrive), reasons: why };
  });
  return { parcels, priority, reasons: [...reasons], awaitingProof: awaitingProof(order) };
}

// 受注メールに差し込む文。仮の日付は入れない。見積もりがなくても、名入れの確認待ちなら何を待つかを書く。
function estimateText(result, order) {
  const parcels = result?.parcels || [];
  if (awaitingProof(order)) return ACCEPTED + PROOF_PENDING;
  if (!parcels.some((p) => p.date)) return ACCEPTED + PENDING;
  const rows = parcels.length === 1 ? [`お届け予定：${parcels[0].date}`]
    : ['お届け予定（分けてお送りします）：', ...parcels.map((p, i) => `・${i + 1}便目（${p.items.join('、')}）：${p.date || PENDING}`)];
  return [ACCEPTED, ...rows, '※予定のため、前後することがあります。'].join('\n');
}

module.exports = { estimate, estimateText, awaitingProof, monthDay, PENDING };

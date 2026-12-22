'use strict';
// 受注メールに載せるお届け予定。出荷日の逆算（../shipdate）の結果を便ごとに使う。
// 計算に少しでも不安があれば日付を出さず、理由を付けて「スタッフ確認」にする。
const { planOrder, label, addDays } = require('../shipdate/plan.cjs');
const { createPlan, check } = require('../ordersplit/split.cjs');

const monthDay = (iso) => `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日頃`;

// context = { config（shipdate の config.json）, calendar, now }
function estimate(order, plan, context) {
  const split = plan || createPlan(order);
  if (check(order, split).length) return { staff: ['便の中身が注文と合わない'], parcels: [] };
  const staff = new Set();
  const parcels = split.parcels.map((parcel) => {
    const lines = parcel.lines.map(({ lineId, quantity }) => ({ ...order.lines.find((l) => l.id === lineId), quantity }));
    const to = parcel.destination || order;
    const result = planOrder({
      ...order,
      prefecture: to.prefecture, address: to.address,
      requestedDate: parcel.requestedDate || order.delivery?.date || '',
      lines: lines.map((l) => ({ productCode: l.sku, category: l.category, name: l.name })),
    }, context);
    // 希望日がある便は希望日（送り状で日を指定する前提）。日付指定のない便は、今から出せる日より前にしない。
    const ship = result.basis === 'no-date' && result.shipDate < result.earliestShip ? result.earliestShip : result.shipDate;
    const arrive = result.basis === 'requested' ? result.arriveBy : addDays(ship, result.transitDays);
    const head = split.parcels.length > 1 ? `${parcel.no}便目：` : '';
    const add = (why) => staff.add(head + why);
    result.warnings.forEach(add);
    if (result.status === 'impossible') add(`今から作っても間に合わない（最短で ${label(result.earliestArrival)} 着）`);
    else if (result.basis !== 'no-date' && result.status === 'behind') add('予定より遅れている（急がないと間に合わない）');
    else if (result.basis !== 'no-date' && result.status === 'today') add('今日作り始めないと間に合わない');
    if (result.provisional && result.basis === 'no-date') add('名入れの確認がいつ終わるか分からないので、予定日が決まらない');
    if (order.weddingDate && arrive >= order.weddingDate) add('お届けが式の日以降になる');
    return { no: parcel.no, items: lines.map((l) => l.name), date: monthDay(arrive) };
  });
  return staff.size ? { staff: [...staff], parcels: [] } : { staff: [], parcels };
}

// メールに差し込む文。スタッフ確認のときは何も入れない。
function estimateText(result) {
  const parcels = result?.parcels || [];
  if (!parcels.length) return '';
  const rows = parcels.length === 1 ? [`お届け予定：${parcels[0].date}`]
    : ['お届け予定（分けてお送りします）：', ...parcels.map((p, i) => `・${i + 1}便目（${p.items.join('、')}）：${p.date}`)];
  return [...rows, '※予定のため、前後することがあります。'].join('\n');
}

module.exports = { estimate, estimateText };

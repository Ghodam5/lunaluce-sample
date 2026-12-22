'use strict';
// 架空の注文で「今日作る一覧」を出す。 node demo.cjs
const { dailyPlan, label, addDays } = require('./plan.cjs');
const saved = require('./config.json');
// sample-plain は「制作が要らない商品」の見本
const config = { ...saved, production: { ...saved.production, byProduct: { ...saved.production.byProduct, 'sample-plain': 0 } } };

const now = '2026-12-22T09:00:00+09:00';
const holidays = [];
for (let d = '2026-12-01'; d <= '2027-12-01'; d = addDays(d, 1)) {
  const day = new Date(d + 'T00:00:00Z').getUTCDay();
  if (day === 0 || day === 6 || (d >= '2026-12-29' && d <= '2027-01-04')) holidays.push(d);
}
// CALENDAR_FILE を指定すると、保存されたOMSのカレンダー設定で計算する
const calendar = process.env.CALENDAR_FILE
  ? require('./calendar-store.cjs').loadCalendar(process.env.CALENDAR_FILE).calendar
  : { from: '2026-12-01', to: '2027-12-01', holidays, halfDays: [] };
const base = { orderedAt: '2026-12-20T10:00:00+09:00', needsProof: true, confirmedAt: '2026-12-21T10:00:00+09:00' };
const orders = [
  { ...base, id: 'R-001 架空', weddingDate: '2026-12-24', address: '東京都', lines: [{ productCode: 'sample-cake', category: '焼き菓子' }] },
  { ...base, id: 'H-002 架空', weddingDate: '2026-12-27', address: '愛知県', lines: [{ productCode: 'sample-cake', category: '焼き菓子' }] },
  { ...base, id: 'Y-003 架空', weddingDate: '2027-01-10', address: '北海道', lines: [{ productCode: 'sample-board', category: 'ウェルカムボード' }] },
  { ...base, id: 'H-004 架空', address: '大阪府', needsProof: false, lines: [{ productCode: 'sample-plain' }] },
  { ...base, id: 'R-005 架空', weddingDate: '2027-01-16', address: '沖縄県', confirmedAt: null, lines: [{ productCode: 'sample-cake', category: '焼き菓子' }] },
];
const plan = dailyPlan(orders, { config, calendar, now });
const words = { impossible: '間に合わない', behind: '遅れ', today: '今日作る', ok: '' };
const row = (r) => `${label(r.makeDate)} 作る → ${label(r.shipDate)} 出す → ${label(r.arriveBy)} 着  ${r.id}  ${words[r.status]}` +
  (r.status === 'impossible' ? `（最短で ${label(r.earliestArrival)} 着）` : '');
console.log(`${label(plan.today)} の一覧（すべて架空の注文・仮の日数）`);
for (const [title, rows] of [['■ 要注意', plan.alerts], ['■ 作る物', plan.todo], ['■ 名入れの確認待ち（この「作る」の日までにOKが必要）', plan.waiting]]) {
  console.log(`\n${title}`);
  console.log(rows.length ? rows.map(row).join('\n') : 'なし');
}

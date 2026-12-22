'use strict';
// 出荷日の逆算。注文・設定・営業日カレンダー・現在時刻を受け取って日付を返すだけ（通信も保存もしない）。
// 日付は日本時間の 'YYYY-MM-DD'。制作日数は営業日で数え、配送日数は暦の日数（運送会社は休日も届ける）。
const PREFECTURES = ('北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 ' +
  '石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 ' +
  '徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県').split(' ');
const WEEK = ['日', '月', '火', '水', '木', '金', '土'];

const isDate = (s) => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
  !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().startsWith(s);
const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const weekday = (iso) => new Date(iso + 'T00:00:00Z').getUTCDay();
const jst = (at) => {
  const s = new Date(new Date(at).getTime() + 9 * 36e5).toISOString();
  return { date: s.slice(0, 10), time: s.slice(11, 16) };
};

// 休みはOMSのカレンダー設定だけで決める（ここに休みの日は書かない）。calendar は次のどちらか。
//   設定そのもの { weekly: [曜日], on: [], off: [], am: [], long: [{ from, to }] }（期限なし）
//   書き出した businessDays { from, to, holidays: [], halfDays: [] }（1年分）
// 設定がない・範囲の外のときは土日休みとして数え、warnings に残す。
// その日: 'on' / 'off' / 'am' / ''（分からない）。順番は OMS の 27-builder-days と同じ。
function dayState(calendar, iso) {
  if (Array.isArray(calendar?.weekly)) {
    if (calendar.am?.includes(iso)) return 'am';
    if (calendar.on?.includes(iso)) return 'on';
    if (calendar.off?.includes(iso)) return 'off';
    if (calendar.long?.some((l) => l.from && l.to && l.from <= iso && iso <= l.to)) return 'off';
    return calendar.weekly.includes(weekday(iso)) ? 'off' : 'on';
  }
  if (!calendar?.from || iso < calendar.from || iso > calendar.to) return '';
  if (calendar.halfDays?.includes(iso)) return 'am';
  return calendar.holidays?.includes(iso) ? 'off' : 'on';
}

function businessDays(calendar, config, warnings) {
  const isOpen = (iso) => {
    const state = dayState(calendar, iso);
    if (!state) {
      warnings.add('OMSのカレンダー設定がない、または範囲外（土日休みとして計算）');
      return weekday(iso) !== 0 && weekday(iso) !== 6;
    }
    return state === 'am' ? config.halfDayIsWorking : state === 'on';
  };
  const step = (iso, direction) => {
    for (let d = addDays(iso, direction), i = 0; i < 400; d = addDays(d, direction), i += 1) if (isOpen(d)) return d;
    throw new Error('営業日が見つからない（カレンダーがすべて休み）');
  };
  const move = (iso, n) => {
    let d = iso;
    for (let i = 0; i < Math.abs(n); i += 1) d = step(d, Math.sign(n));
    return d;
  };
  return {
    isOpen,
    move,
    onOrBefore: (iso) => (isOpen(iso) ? iso : step(iso, -1)),
    onOrAfter: (iso) => (isOpen(iso) ? iso : step(iso, 1)),
    // その時刻に受けた仕事を始められる日（締切時刻を過ぎたら次の営業日）
    startFrom: ({ date, time }) => (isOpen(date) && time < config.cutoff ? date : step(date, 1)),
  };
}

function prefectureOf(order) {
  const text = String(order.prefecture || order.address || '').trim().replace(/^〒?\s*\d{3}-?\d{4}\s*/, '');
  return PREFECTURES.find((p) => text.startsWith(p)) || '';
}

function transitDays(order, config, warnings) {
  const prefecture = prefectureOf(order);
  if (!prefecture) {
    warnings.add('届け先の都道府県が分からない（長めの配送日数で計算）');
    return config.transit.unknown;
  }
  return config.transit.byPrefecture[prefecture] ?? config.transit.default;
}

// 商品が複数なら、いちばん長い制作日数。
function productionDays(order, config, warnings) {
  const days = (order.lines || []).map((line) => {
    const own = config.production.byProduct?.[line.productCode] ?? config.production.byCategory?.[line.category];
    if (own === undefined) warnings.add(`制作日数が未登録の商品（${line.productCode || line.name || '?'}）`);
    return own ?? config.production.default;
  });
  return days.length ? Math.max(...days) : config.production.default;
}

// どの日に届けばよいか。式の日の前日（設定）と、お届け希望日の早いほう。
function arrival(order, config, orderedDate, warnings) {
  const read = (value, label) => {
    if (!value) return '';
    if (!isDate(value)) { warnings.add(`${label}が日付として読めない`); return ''; }
    if (value < orderedDate) { warnings.add(`${label}が注文日より前（使わない）`); return ''; }
    return value;
  };
  const wedding = read(order.weddingDate, '式の日');
  const requested = read(order.requestedDate, 'お届け希望日');
  const beforeWedding = wedding ? addDays(wedding, -config.arriveDaysBeforeWedding) : '';
  const useRequested = requested && (!beforeWedding || (config.targetRule === 'earliest' && requested <= beforeWedding));
  if (useRequested) return { basis: 'requested', arriveBy: requested };
  if (beforeWedding) return { basis: 'wedding', arriveBy: beforeWedding };
  return { basis: 'no-date', arriveBy: '' };
}

function planOrder(order, { config, calendar, now }) {
  const warnings = new Set();
  const days = businessDays(calendar, config, warnings);
  const current = jst(now);
  const today = current.date;
  const ordered = jst(order.orderedAt || now);
  const waiting = Boolean(order.needsProof && !order.confirmedAt);
  const make = productionDays(order, config, warnings);
  const transit = transitDays(order, config, warnings);
  const { basis, arriveBy } = arrival(order, config, ordered.date, warnings);
  // いま始めた場合に出せる最短の日
  const earliestShip = days.move(days.startFrom(current), make);

  let makeDate;
  let shipDate;
  let latestShip = '';
  if (basis === 'no-date') {
    // 日付の指定がない注文：確認OK（確認が要らなければ注文）の日から制作日数
    const base = waiting ? current : order.confirmedAt ? jst(order.confirmedAt) : ordered;
    makeDate = days.startFrom(base);
    shipDate = days.move(makeDate, make);
  } else {
    latestShip = days.onOrBefore(addDays(arriveBy, -transit));
    shipDate = latestShip;
    makeDate = days.move(shipDate, -make);
  }

  const manual = order.override || {};
  if (isDate(manual.makeDate)) makeDate = manual.makeDate;
  if (isDate(manual.shipDate)) shipDate = manual.shipDate;
  if (latestShip && shipDate > latestShip) warnings.add('手で直した出す日が、間に合う最後の日より後');

  let status = 'ok';
  if (latestShip && earliestShip > latestShip) status = 'impossible'; // 今から作っても間に合わない
  else if (makeDate < today || shipDate < today) status = 'behind'; // 予定より遅れているが、急げば間に合う
  else if (makeDate === today) status = 'today';

  return {
    id: order.id,
    basis,
    arriveBy: arriveBy || addDays(shipDate, transit),
    makeDate,
    shipDate,
    confirmBy: waiting ? makeDate : '', // この日までに名入れの確認がOKになる必要がある
    provisional: waiting, // 確認前の仮の日付
    manual: Boolean(manual.makeDate || manual.shipDate),
    status,
    earliestShip,
    earliestArrival: addDays(earliestShip, transit),
    productionDays: make,
    transitDays: transit,
    warnings: [...warnings],
  };
}

// 朝の一覧。alerts=間に合わない・遅れ、todo=確認済みで作る物、waiting=確認待ち。
function dailyPlan(orders, context) {
  const open = orders.filter((o) => !o.produced && !o.cancelled);
  const rows = open.map((order) => ({ ...planOrder(order, context), order }))
    .sort((a, b) => a.makeDate.localeCompare(b.makeDate) || a.shipDate.localeCompare(b.shipDate) || String(a.id).localeCompare(String(b.id)));
  const rank = { impossible: 0, behind: 1 };
  return {
    today: jst(context.now).date,
    alerts: rows.filter((r) => r.status in rank).sort((a, b) => rank[a.status] - rank[b.status]),
    todo: rows.filter((r) => !r.provisional),
    waiting: rows.filter((r) => r.provisional),
  };
}

const label = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}(${WEEK[weekday(iso)]})`;

module.exports = { planOrder, dailyPlan, dayState, prefectureOf, isDate, addDays, label };

/* 商品と名入れの試験用カート。 */
(function(){
'use strict';
const KEY = 'lunaluce-qa-v109-demo-cart-v1';
const ORDER = 'lunaluce-qa-v109-demo-order-v2';
const ROW_VERSION = 2;
const BABY_POOH = '42902';
// 統合前の商品ごとのSKUコード、入力欄順。定型文・体重・お急ぎの選択番号は当時と同じ。
const POOH_LEGACY = {
  '270': {
    codes: ['00000AGQD-5', '000AGQD-5kanji', '0000000AGQD-6', '0002024agqD-6kanji'],
    fields: [1, 3, 4, 5, 6, 0, 8]
  },
  '1510': {
    codes: ['0000000AGQD-6', '0002024agqD-6kanji'],
    fields: [1, 3, 4, 5, 6, 0, 8]
  },
  '42904': {
    codes: ['00000ASD6-A', '00000ASD6-B', '00000ASD6-C'],
    fields: [2, 3, 4, 5, 6, 7, 8, 0]
  },
  '42902': {
    codes: ['ASD5-A', 'ASD5-B', 'ASD5-C'],
    fields: [0, 2, 3, 4, 5, 6, 7, 8]
  }
};
const ITEM_CONFIRM = '保存時の商品のタイプを確認できません。内容を確認してください。';

function item(id) { return ShopCatalog.get(id); }
function qty(n) {
  n = Number(n);
  if (!Number.isInteger(n) || n < 1 || n > 999) throw Error('数量は1〜999の整数で入力してください。');
  return n;
}
function cleanValues(values) {
  const out = {};
  if (values && typeof values === 'object') {
    for (const key of Object.keys(values)) if (/^f\d+$/.test(key)) out[key] = String(values[key]).slice(0, 5000);
  }
  return out;
}
function pickedOptions(p, index) {
  const sku = p.skus[index];
  if (!sku || !Array.isArray(p.options) || !Array.isArray(sku.o)) return [];
  return p.options.map((axis, i) => {
    const value = axis.values.find(x => x.v === sku.o[i]);
    return { name: String(axis.name), value: String(sku.o[i]), note: String(value?.note || '') };
  });
}
function equalOptions(a, b) {
  return a.length === b.length && b.every(option => a.some(saved =>
    saved && saved.name === option.name && saved.value === option.value));
}
function lineBase(id, sku) {
  return 'r' + String(id).replace(/[^\w-]/g, '') + 's' + (Number.isInteger(sku) ? sku : 'x');
}
function availableId(base, used) {
  let id = base;
  for (let suffix = 2; used.has(id); suffix++) id = base + '-' + suffix;
  used.add(id);
  return id;
}
function rowFor(p, index, lineId, quantity, enabled, values) {
  return {
    version: ROW_VERSION, lineId, id: p.id, qty: quantity, sku: index,
    skuCode: String(p.skus[index]?.code || ''), opts: pickedOptions(p, index), enabled, values
  };
}
function held(p, r, lineId, candidates = []) {
  return {
    lineId, id: p.id, qty: r.qty, sku: null, skuCode: String(r.skuCode || ''),
    opts: [], enabled: false, values: cleanValues(r.values), issue: ITEM_CONFIRM, candidates, original: r
  };
}
function restore(p, r, lineId, confirmedSku) {
  const id = String(r.id);
  const values = cleanValues(r.values);
  const options = Array.isArray(r.opts) ? r.opts : [];
  const legacy = p.id === BABY_POOH && Object.hasOwn(POOH_LEGACY, id) &&
    (id !== BABY_POOH || (r.version !== ROW_VERSION && Array.isArray(r.opts) && !options.length) ||
      (r.version !== ROW_VERSION && !options.length && r.skuCode === POOH_LEGACY[id].codes[r.sku] && !!r.skuCode));
  const rows = p.skus.map((_, i) => i);
  const matching = (code, saved) => rows.filter(i =>
    (!code || p.skus[i].code === code) && (!saved.length || equalOptions(saved, pickedOptions(p, i))));
  let candidates = [];
  let restored = values;

  if (legacy) {
    const schema = POOH_LEGACY[id];
    const code = schema.codes[r.sku];
    if (!code || (r.skuCode && r.skuCode !== code)) return held(p, r, lineId);
    candidates = matching(code, []);
    restored = {};
    for (const [key, value] of Object.entries(values)) {
      const index = schema.fields[Number(key.slice(1))];
      if (index === undefined && value !== '') return held(p, r, lineId);
      if (index !== undefined) restored['f' + index] = value;
    }
  } else if (id !== p.id && window.SAMPLE_CATALOG?.mergedInto?.[id]) {
    return held(p, r, lineId);
  } else if (options.length) {
    candidates = matching(r.skuCode, options);
  } else if (r.skuCode && p.id !== BABY_POOH) {
    candidates = matching(r.skuCode, []);
  } else if (p.id !== BABY_POOH) {
    // 旧バッグカートは商品IDと数量だけを保存していた。
    if ((r.sku == null || r.sku === 0) && rows.length <= 1) candidates = [0];
    else if (Number.isInteger(r.sku) && rows.includes(r.sku)) candidates = [r.sku];
  }
  let index;
  if (confirmedSku !== undefined && candidates.includes(confirmedSku)) index = confirmedSku;
  else if (candidates.length === 1) index = candidates[0];
  else return held(p, r, lineId, candidates);
  const row = rowFor(p, index, lineId, r.qty, r.enabled === true, restored);
  const previous = cleanValues(r.previousText);
  if (r.version !== ROW_VERSION) {
    p.spec?.fields.forEach((field, i) => {
      const key = 'f' + i;
      const value = restored[key];
      if (!field.previousText || !value) return;
      const option = field.opts.findIndex(opt => opt.t === value || opt.full === value);
      if (option >= 0) restored[key] = String(option);
      else {
        previous[key] = value;
        delete restored[key];
      }
    });
  }
  if (Object.keys(previous).length) row.previousText = previous;
  return row;
}
function read() {
  let rows;
  try { rows = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; }
  if (!Array.isArray(rows)) return [];
  const used = new Set();
  const clean = [];
  for (const r of rows) {
    const p = r && item(r.id);
    if (!p || !Number.isInteger(r.qty) || r.qty < 1 || r.qty > 999) continue;
    const base = typeof r.lineId === 'string' && /^r[\w-]+$/.test(r.lineId) ? r.lineId : lineBase(r.id, r.sku);
    clean.push(restore(p, r, availableId(base, used)));
  }
  return clean;
}
function save(rows) {
  const data = rows.map(r => r.issue ? { ...r.original, lineId: r.lineId } : r);
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { throw Error('このブラウザではカートを保存できません。保存設定をご確認ください。'); }
  updateBadges();
  window.dispatchEvent(new CustomEvent('democartchange'));
}
function add(id, n, sku) {
  const p = item(id);
  if (!p) throw Error('この商品はサンプルにありません。');
  n = qty(n);
  sku = Number(sku) || 0;
  if (!Number.isInteger(sku) || sku < 0 || sku >= Math.max(1, p.skus.length)) throw Error('商品のタイプを選び直してください。');
  if (window.ShopServices && p.skus[sku] && ShopServices.stock(p, p.skus[sku].code).blocked) throw Error('このSKUは現在の販売状況を確認してください。');
  const rows = read();
  const same = p.spec?.requireInput !== true && rows.find(r =>
    !r.issue && r.id === p.id && r.sku === sku && !r.enabled && !Object.values(r.values).some(Boolean));
  if (same) {
    same.qty = qty(same.qty + n);
  } else {
    const lineId = availableId(lineBase(p.id, sku), new Set(rows.map(r => r.lineId)));
    rows.push(rowFor(p, sku, lineId, n, false, {}));
  }
  save(rows);
}
function set(lineId, n) {
  const rows = read();
  const row = rows.find(r => r.lineId === lineId && !r.issue);
  if (!row) throw Error('カートの商品を確認してください。');
  row.qty = qty(n);
  save(rows);
}
function remove(lineId) {
  save(read().filter(r => r.lineId !== lineId));
}
function patch(lineId, change) {
  const rows = read();
  const row = rows.find(r => r.lineId === lineId && !r.issue);
  if (!row) throw Error('カートの商品を確認してください。');
  if (change.enabled !== undefined) row.enabled = change.enabled === true;
  if (change.values) row.values = cleanValues(change.values);
  save(rows);
}
function resolve(lineId, sku) {
  const rows = read();
  const index = rows.findIndex(r => r.lineId === lineId && r.issue);
  if (index < 0 || !rows[index].candidates.includes(sku)) throw Error('保存時の商品タイプを選んでください。');
  const row = rows[index];
  const restored = restore(item(row.id), row.original, lineId, sku);
  if (restored.issue) throw Error(ITEM_CONFIRM);
  rows[index] = restored;
  save(rows);
}
function price(row) {
  if (row.issue) return null;
  const p = item(row.id);
  return window.ShopServices ? ShopServices.unit(p, row.sku, row.qty) : (p.skus[row.sku]?.price ?? p.price);
}
function summary() {
  const result = read().reduce((s, row) => {
    const p = item(row.id);
    s.total += (price(row) ?? 0) * row.qty;
    s.pieces += (p.pack || 1) * row.qty;
    s.units += row.qty;
    return s;
  }, { total:0, pieces:0, units:0 });
  const c = campaignSummary();
  if (c) {
    result.total += c.total;
    result.pieces += c.qty;
    result.units += c.qty;
  }
  return result;
}
function readOrder(){try{return JSON.parse(localStorage.getItem(ORDER)||'{}')||{}}catch(e){return {}}}
function saveOrder(value){try{localStorage.setItem(ORDER,JSON.stringify(value))}catch(e){throw Error('入力内容を保存できません。ブラウザの保存設定をご確認ください。')}}
function campaign(){return CampaignRules.check(read().filter(r=>!r.issue))}
function campaignSummary(){return CampaignRules.summary(readOrder().campaign,campaign())}
function addCampaign(selection,options){
 var state=campaign(),n=qty(selection.qty);if(!state.eligible||n>state.count)throw Error('カートの対象商品が20個以上、かつプチギフトは対象商品の数量までです。');
 var order=readOrder();order.campaign={qty:n,design:String(selection.design||''),named:selection.named===true,groom:selection.named?String(selection.groom||'').slice(0,100):'',bride:selection.named?String(selection.bride||'').slice(0,100):'',date:selection.named?String(selection.date||'').slice(0,100):''};
 if(options)Object.assign(order,options);saveOrder(order);updateBadges();window.dispatchEvent(new CustomEvent('democartchange'));
}
function removeCampaign(){var order=readOrder();delete order.campaign;saveOrder(order);updateBadges();window.dispatchEvent(new CustomEvent('democartchange'))}
function setCampaignQuantity(n){n=qty(n);var order=readOrder();if(!order.campaign)return;order.campaign.qty=n;saveOrder(order);updateBadges();window.dispatchEvent(new CustomEvent('democartchange'))}
window.DemoCart={pickedOptions:pickedOptions,read:read,add:add,set:set,remove:remove,patch:patch,resolve:resolve,summary:summary,price:price,readOrder:readOrder,saveOrder:saveOrder,campaign:campaign,campaignSummary:campaignSummary,addCampaign:addCampaign,removeCampaign:removeCampaign,setCampaignQuantity:setCampaignQuantity};
function updateBadges(){var n=summary().units;document.querySelectorAll('.hd .cnt').forEach(function(e){e.textContent=n});document.querySelectorAll('a.tab.cart').forEach(function(a){a.href='sample-cart.html';Array.from(a.childNodes).filter(function(n){return n.nodeType===3}).forEach(function(t){t.textContent=' カート（'+n+'）'})})}
function boot(){updateBadges();window.addEventListener('storage',function(e){if(e.key===KEY||e.key===ORDER||e.key===null){updateBadges();window.dispatchEvent(new CustomEvent('democartchange'))}})}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);else boot();
})();


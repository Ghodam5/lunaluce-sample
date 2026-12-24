'use strict';
// 楽天の商品CSV(RMSから落としたもの)から、商品が実際に使っているR-Cabinetの画像を拾う。
const fs = require('node:fs');

function decode(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch (e) { return new TextDecoder('shift_jis').decode(buf); }
}
function parseCsv(text) {
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false; }
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
/** 使っている画像の場所(/フォルダ/ファイル名、小文字)の集まり */
function usedImages(csvPath) {
  const rows = parseCsv(decode(fs.readFileSync(csvPath)).replace(/^\uFEFF/, ''));
  const head = rows[0] || [];
  const paths = head.map((h, i) => (/^商品画像パス\d+$/.test(h) ? i : -1)).filter(i => i >= 0);
  if (!paths.length) throw new Error('「商品画像パス1」の列がありません。RMSの商品CSVを指定してください。');
  const used = new Set();
  const add = p => { const v = p.split(/[?#]/)[0].trim().toLowerCase(); if (v) used.add(v.startsWith('/') ? v : '/' + v); };
  for (const r of rows.slice(1)) {
    for (const i of paths) if (r[i] && (head[i - 1] || '').startsWith('商品画像タイプ') ? r[i - 1] === 'CABINET' : !!r[i]) add(r[i]);
    // 説明文の中に貼ってある画像も使っている
    for (const c of r) for (const m of c.matchAll(/image\.rakuten\.co\.jp\/[^/"' <>]+\/cabinet(\/[^"' <>?#]+)/gi)) add(m[1]);
  }
  return used;
}
module.exports = { usedImages, parseCsv, decode };

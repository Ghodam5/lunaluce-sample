'use strict';
// 茶色デザイン（.td-theme）用に、共通CSSの「緑系の色」を金茶系に置きかえる上書きを自動で作る。
// 使い方: node tools/design-theme-colors.cjs   → site-src/styles/pages/design-theme.css の自動生成の区画を書きかえる
// 元のCSSは変えない。今のページ（?td=1 なし）には効かない。
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..');
const dir = p => path.join(root, p);
const sources = [
  ...fs.readdirSync(dir('site-src/styles')).filter(f => f.endsWith('.css')).sort().map(f => 'site-src/styles/' + f),
  ...fs.readdirSync(dir('site-src/styles/components')).filter(f => f.endsWith('.css')).sort().map(f => 'site-src/styles/components/' + f),
  ...['naire-1.css', 'naire-2.css', 'naire-3.css', 'noshi-1.css'].map(f => 'site-src/styles/pages/' + f)
];
const START = '/* ==== 自動生成：緑系の色→金茶系（tools/design-theme-colors.cjs、手で直さない） ==== */';
const END = '/* ==== 自動生成ここまで ==== */';

function hexToRgb(h) { h = h.slice(1); if (h.length === 3 || h.length === 4) h = h.split('').map(c => c + c).join(''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)).concat(h.length === 8 ? [parseInt(h.slice(6, 8), 16) / 255] : []); }
function rgbToHsl(r, g, b) { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0; const l = (mx + mn) / 2; if (mx !== mn) { const d = mx - mn; s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; } return [h, s, l]; }
function hslToRgb(h, s, l) { h /= 360; const f = n => { const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); }; return [f(0), f(8), f(4)]; }
// 緑〜青緑（色相150〜200）で色みのあるものだけを対象にする
function isTeal(r, g, b) { const [h, s, l] = rgbToHsl(r, g, b); return h >= 150 && h <= 200 && s >= .18 && l > .04 && l < .99; }
function toBrown(r, g, b) { const [, s, l] = rgbToHsl(r, g, b); return hslToRgb(38, Math.min(.55, s * .6), l); }
const hex2 = n => n.toString(16).padStart(2, '0');
function mapColor(tok) {
  let rgb, a = null;
  if (tok[0] === '#') { const v = hexToRgb(tok); rgb = v.slice(0, 3); if (v.length > 3) a = v[3]; }
  else { const m = tok.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/i); if (!m) return null; rgb = [+m[1], +m[2], +m[3]]; if (m[4] !== undefined) a = +m[4]; }
  if (!isTeal(...rgb)) return null;
  const [r, g, b] = toBrown(...rgb);
  return a === null ? '#' + [r, g, b].map(hex2).join('') : `rgba(${r},${g},${b},${a})`;
}
const COLOR_RE = /#[0-9a-f]{8}\b|#[0-9a-f]{6}\b|#[0-9a-f]{3,4}\b|rgba?\([^)]*\)/gi;
// var(--x,#fallback) の予備の色は、.td-theme で変数が決まっているので置きかえない
function convertValue(v) { let changed = false; const out = v.replace(/var\([^()]*(?:\([^()]*\)[^()]*)*\)/g, m => m.replace(/#/g, '\u0000')).replace(COLOR_RE, t => { const n = mapColor(t); if (n) { changed = true; return n; } return t; }).replace(/\u0000/g, '#'); return changed ? out : null; }

function parse(css) { // [{sel, decls}|{at, children}]
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let i = 0;
  function block() {
    const items = [];
    while (i < css.length) {
      const open = css.indexOf('{', i), close = css.indexOf('}', i);
      if (close !== -1 && (open === -1 || close < open)) { i = close + 1; return items; }
      if (open === -1) break;
      const head = css.slice(i, open).trim(); i = open + 1;
      if (head.startsWith('@media') || head.startsWith('@supports') || head.startsWith('@container')) items.push({ at: head, children: block() });
      else if (head.startsWith('@')) { let depth = 1; while (i < css.length && depth) { if (css[i] === '{') depth++; else if (css[i] === '}') depth--; i++; } }
      else { const end = css.indexOf('}', i); items.push({ sel: head, decls: css.slice(i, end) }); i = end + 1; }
    }
    return items;
  }
  return block();
}
function scope(sel) {
  return sel.split(/,(?![^()]*\))/).map(s => s.trim()).filter(Boolean).map(s => {
    if (/^:root\b/.test(s)) return null;
    if (/^html\b/.test(s)) return s.replace(/^html/, 'html.td-theme');
    if (/^body\b/.test(s)) return '.td-theme ' + s;
    return '.td-theme ' + s;
  }).filter(Boolean).join(',');
}
function emit(items) {
  let out = '';
  for (const it of items) {
    if (it.at) { const inner = emit(it.children); if (inner) out += it.at + '{' + inner + '}\n'; continue; }
    const decls = [];
    for (const d of it.decls.split(/;(?![^()]*\))/)) {
      const k = d.indexOf(':'); if (k < 0) continue;
      const prop = d.slice(0, k).trim(), val = d.slice(k + 1).trim();
      if (!prop || prop.startsWith('--')) continue;
      const nv = convertValue(val); if (nv) decls.push(prop + ':' + nv);
    }
    const sel = decls.length && scope(it.sel);
    if (sel) out += sel + '{' + decls.join(';') + '}\n';
  }
  return out;
}
let gen = '';
for (const f of sources) { const body = emit(parse(fs.readFileSync(dir(f), 'utf8'))); if (body) gen += '/* ' + f + ' */\n' + body; }
const target = dir('site-src/styles/pages/design-theme.css');
let css = fs.readFileSync(target, 'utf8');
const block = START + '\n' + gen + END + '\n';
if (css.includes(START)) css = css.slice(0, css.indexOf(START)) + block + css.slice(css.indexOf(END) + END.length + 1);
else { const at = css.indexOf('*/') + 3; css = css.slice(0, at) + block + css.slice(at); } // 手で書いた上書きが後に来て勝つよう、先頭に置く
fs.writeFileSync(target, css);
console.log('緑系の色の上書き: ' + (gen.match(/\{/g) || []).length + ' か所');

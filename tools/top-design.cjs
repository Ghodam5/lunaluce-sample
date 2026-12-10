'use strict';
// v93 新トップ案（top-design.html）の設定（site-src/top-design.json）を確かめ、
//   1) 一番上の写真（モザイク型・アーチ型）のHTMLを作る（build-site.cjs が <!--td-hero--> に入れる）
//   2) top-design-data.js（window.TOP_DESIGN）を作る（はじめに出す型・すっきり案・商品の写真の差し替え用）
// OMSのサイトビルダー「新トップの一番上」で直す（書き出しの topDesign → tools/apply-oms-export.cjs）。
// 写真は { product: "商品ID" }（商品の写真を使う。商品が無い・出さないときは image を使う）か { image: "images/…" }。
// 文言・写真をHTMLに直書きしないため、ここ以外で一番上の写真を作らない。
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..');
const SRC = path.join(root, 'site-src/top-design.json');
const OUT = path.join(root, 'top-design-data.js');
const TYPES = ['mosaic', 'arch'];
const SECTIONS = ['trust', 'find', 'words', 'special', 'marquee', 'day', 'other', 'rank', 'rows', 'studio', 'guides', 'news'];
const MOSAIC_PHOTOS = 9;
const read = p => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const br = s => esc(s).replace(/\n/g, '<br>');
const plain = s => String(s).replace(/\n/g, '');

function product(id) {
  const p = path.join(root, 'site-src/products', id + '.json');
  if (!/^(?:\d+|wc\d+)$/.test(id) || !fs.existsSync(p)) return null;
  const d = JSON.parse(read(p));
  if (d.active === false || d.product.mergedInto) return null;
  return d.product;
}
function imageExists(src) { return /^images\/[A-Za-z0-9_./-]+\.(?:jpe?g|png|webp)$/.test(src) && !src.includes('..') && fs.existsSync(path.join(root, src)); }
function text(v, max, name, lines = false) {
  if (typeof v !== 'string' || !v.trim()) throw Error(name + 'を入れてください');
  if (v.length > max) throw Error(name + 'は' + max + '文字まで');
  if (/[<>]/.test(v)) throw Error(name + 'に < > は使えません');
  if (!lines && /\n/.test(v)) throw Error(name + 'は1行で');
}
function checkPhoto(ph, name) {
  if (!ph || typeof ph !== 'object') throw Error(name + 'の形が違います');
  if (ph.product !== undefined && !/^(?:\d+|wc\d+)$/.test(String(ph.product))) throw Error(name + 'の商品IDが不正: ' + ph.product);
  if (ph.image !== undefined && !imageExists(ph.image)) throw Error(name + 'の画像が見つかりません: ' + ph.image);
  if (ph.product === undefined && ph.image === undefined) throw Error(name + 'に商品か画像を選んでください');
  // 商品の写真が使えないとき（出さない・まとめた商品など）に出す写真が要る
  if (ph.product !== undefined && !product(String(ph.product)) && ph.image === undefined) throw Error(name + 'の商品が見つかりません（代わりの画像を選んでください）: ' + ph.product);
  if (ph.alt !== undefined && (typeof ph.alt !== 'string' || ph.alt.length > 80 || /[<>]/.test(ph.alt))) throw Error(name + 'の説明は80文字まで');
}
function checkButton(b, name) {
  if (!b || typeof b !== 'object') throw Error(name + 'のボタンがありません');
  text(b.text, 16, name + 'のボタンの文字');
  if (!/^(?:#td-[a-z-]+|[a-z0-9-]+\.html(?:[?#][^\s"<>]*)?)$/.test(b.href || '')) throw Error(name + 'のボタンの行き先が不正: ' + b.href);
  if (!b.href.startsWith('#') && !fs.existsSync(path.join(root, 'site-src/pages', b.href.split(/[?#]/)[0]))) throw Error(name + 'のボタンの行き先のページがありません: ' + b.href);
}
function check(d) {
  if (!d || d.schemaVersion !== 1 || !d.hero || !d.layout) throw Error('top-design.json の形が違います');
  const h = d.hero;
  if (!TYPES.includes(h.type)) throw Error('はじめに出す型は mosaic か arch: ' + h.type);
  if (typeof h.visitorSwitch !== 'boolean') throw Error('見比べボタン（Tweaks）を出すかは真偽値');
  if (h.sampleGuide !== undefined && typeof h.sampleGuide !== 'boolean') throw Error('説明と見比べのページへのリンクを出すかは真偽値');
  if (h.campaignLabel !== undefined && (typeof h.campaignLabel !== 'string' || !h.campaignLabel.trim() || h.campaignLabel.length > 20 || /[<>"&]/.test(h.campaignLabel))) throw Error('ヘッダーのキャンペーンの入口の言葉は1〜20文字（< > " & は使えません）');
  const m = h.mosaic, a = h.arch;
  if (!m || !a) throw Error('モザイク型とアーチ型の両方の設定が要ります');
  text(m.label, 40, 'モザイク型の読み上げ用の題');
  text(m.kicker, 20, 'モザイク型の小見出し');
  text(m.title, 40, 'モザイク型の見出し', true);
  checkButton(m.button, 'モザイク型');
  if (!Array.isArray(m.photos) || m.photos.length !== MOSAIC_PHOTOS) throw Error('モザイク型の写真は' + MOSAIC_PHOTOS + '枚');
  m.photos.forEach((ph, i) => checkPhoto(ph, 'モザイク型の写真' + (i + 1)));
  text(a.label, 40, 'アーチ型の読み上げ用の題');
  text(a.foryou, 16, 'アーチ型の飾り文字');
  if (!Array.isArray(a.lines) || !a.lines.length || a.lines.length > 3) throw Error('アーチ型の縦書きの見出しは1〜3行');
  a.lines.forEach((l, i) => text(l, 16, 'アーチ型の縦書き' + (i + 1) + '行目'));
  text(a.en, 40, 'アーチ型の英字');
  text(a.lead, 80, 'アーチ型の説明', true);
  checkPhoto(a.photo, 'アーチ型の写真');
  checkButton(a.button, 'アーチ型');
  const L = d.layout;
  if (!['full', 'simple'].includes(L.mode)) throw Error('トップの情報量は full か simple: ' + L.mode);
  if (!L.simple || !Array.isArray(L.simple.hide)) throw Error('すっきり案で隠す段の一覧がありません');
  for (const k of L.simple.hide) if (!SECTIONS.includes(k)) throw Error('すっきり案で隠す段の名前が不正: ' + k);
  if (!Number.isInteger(L.simple.rowsMax) || L.simple.rowsMax < 1 || L.simple.rowsMax > 20) throw Error('すっきり案の商品の段は1〜20段');
  if (!d.rankLabels || typeof d.rankLabels !== 'object') throw Error('Ranking のタブの名前（rankLabels）がありません');
  for (const [k, v] of Object.entries(d.rankLabels)) if (!/^[a-z0-9-]{1,40}$/.test(k) || typeof v !== 'string' || !v.trim() || v.length > 20 || /[<>]/.test(v)) throw Error('Ranking のタブの名前が不正: ' + k);
  return d;
}
function load() { return check(JSON.parse(read(SRC))); }
// v94 全ページ上の黒い帯の「説明と見比べ」リンクを出すか（OMSの「新トップの一番上」。書いていなければ出す）
function sampleGuide() { return load().hero.sampleGuide !== false; }
// v95 茶色のページのヘッダーのキャンペーンの入口の言葉（OMS「新トップの一番上」）。緑のページは変えない
const CAMPAIGN_LABEL = '開催中のキャンペーン';
// ページの入口のリンクに言葉を書く（関数で渡す＝言葉の $' などを置きかえの記号として読ませない）
function withCampaignLabel(html, label = campaignLabel()) { const tag = '<a class="cp-fav" href="campaign.html" data-td-label="' + label + '">'; return html.replace(/<a class="cp-fav" href="campaign\.html">/g, () => tag); }
function campaignLabel() { const v = load().hero.campaignLabel; return typeof v === 'string' && v.trim() ? v.trim() : CAMPAIGN_LABEL; }

// 写真1枚 → 実際に出す画像（商品があれば商品の写真、なければ代わりの画像）
function resolve(ph) {
  const p = ph.product !== undefined ? product(String(ph.product)) : null;
  const src = p && p.image ? p.image : ph.image;
  const alt = ph.alt !== undefined ? ph.alt : p ? p.title : '';
  return { src, alt, product: p ? String(ph.product) : ph.product !== undefined ? String(ph.product) : '', fallback: ph.image || '' };
}
function size(src) {
  // 幅・高さは画像から読む（jpg/png のみ。読めないときは正方形とみなす）
  try {
    const b = fs.readFileSync(path.join(root, src));
    if (b[0] === 0x89 && b[1] === 0x50) return [b.readUInt32BE(16), b.readUInt32BE(20)];
    if (b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1], len = b.readUInt16BE(i + 2);
        if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
        i += 2 + len;
      }
    }
  } catch (e) { /* 読めないとき */ }
  return [700, 700];
}
function img(ph, attrs = '') {
  const r = resolve(ph);
  const [w, h] = size(r.src);
  const data = r.product ? ' data-td-product="' + esc(r.product) + '"' + (r.fallback ? ' data-td-fallback="' + esc(r.fallback) + '"' : '') : '';
  return '<img src="' + esc(r.src) + '" alt="' + esc(attrs === 'decor' ? '' : r.alt) + '" width="' + w + '" height="' + h + '"' + data + '>';
}
function heroHtml(d = load()) {
  const m = d.hero.mosaic, a = d.hero.arch;
  const mosaic = '<section class="td-hero td-hero-mosaic" aria-label="' + esc(m.label) + '">\n' +
    ' <nav class="td-pill" aria-label="さがす">\n' +
    '  <button type="button" class="td-pill-find" data-open-menu><span aria-hidden="true">≡</span>さがす</button>\n' +
    '  <a class="td-pill-logo" href="top-design.html">Luna Luce<small>ルナルーチェ</small></a>\n' +
    '  <a href="#td-find">シーン</a><a href="#td-rank">ランキング</a><a href="#td-find" data-td-go="budget">予算</a><a href="feature-list.html">特集</a><a href="company.html">工房</a>\n' +
    '  <form class="td-pill-search" action="category.html" role="search"><input type="hidden" name="g" value="all"><input type="search" name="q" placeholder="さがす" aria-label="商品をさがす"></form>\n' +
    '  <a class="td-pill-cart" href="sample-cart.html">Cart<b>0</b></a>\n' +
    ' </nav>\n' +
    ' <div class="td-mosaic" aria-hidden="true">\n' +
    m.photos.map((ph, i) => '  <figure class="m' + (i + 1) + '">' + img(ph, 'decor') + '</figure>\n').join('') +
    ' </div>\n' +
    ' <div class="td-mosaic-copy">\n' +
    '  <p class="td-mosaic-kicker">' + esc(m.kicker) + '</p>\n' +
    '  <h1 class="td-mosaic-title">' + br(m.title) + '</h1>\n' +
    '  <span class="td-seal td-seal-m" aria-hidden="true"><i>Thank you</i><b>♥</b></span>\n' +
    '  <a class="td-mosaic-go" href="' + esc(m.button.href) + '">' + esc(m.button.text) + ' <span aria-hidden="true">↓</span></a>\n' +
    ' </div>\n' +
    '</section>';
  const arch = '<section class="td-hero td-hero-arch" aria-label="' + esc(a.label) + '">\n' +
    ' <h1 class="td-vert">' + a.lines.map(l => '<span>' + esc(l) + '</span>').join('') + '</h1>\n' +
    ' <div class="td-arch-wrap">\n' +
    '  <div class="td-arch">' + img(a.photo) + '</div>\n' +
    '  <span class="td-seal" aria-hidden="true"><i>Thank you</i><b>♥</b></span>\n' +
    '  <p class="td-foryou" aria-hidden="true">' + esc(a.foryou) + '</p>\n' +
    ' </div>\n' +
    ' <div class="td-arch-copy">\n' +
    '  <p class="td-en">' + esc(a.en) + '</p>\n' +
    '  <p class="td-lead">' + br(a.lead) + '</p>\n' +
    '  <a class="td-btn" href="' + esc(a.button.href) + '">' + esc(a.button.text) + ' <span aria-hidden="true">↓</span></a>\n' +
    ' </div>\n' +
    ' <p class="td-scroll" aria-hidden="true"><span></span>SCROLL</p>\n' +
    '</section>';
  return mosaic + '\n\n' + arch;
}
function build(isCheck = false) {
  const d = load();
  const data = { type: d.hero.type, visitorSwitch: d.hero.visitorSwitch, layout: d.layout };
  const out = '/* 編集元 site-src/top-design.json（OMSのサイトビルダー「新トップの一番上」）。tools/top-design.cjs が作る。直接直さない */\nwindow.TOP_DESIGN=' + JSON.stringify(data) + ';\n';
  const cur = fs.existsSync(OUT) ? read(OUT) : '';
  if (cur !== out) { if (isCheck) throw Error('top-design-data.js の生成漏れ（node tools/build-site.cjs）'); fs.writeFileSync(OUT, out); }
  return d.hero.type;
}
module.exports = { load, check, heroHtml, build, resolve, plain, SECTIONS, sampleGuide, campaignLabel, CAMPAIGN_LABEL, withCampaignLabel };
if (require.main === module) { try { console.log('新トップの一番上: ' + build(process.argv.includes('--check'))); } catch (e) { console.error(e.message); process.exitCode = 1; } }

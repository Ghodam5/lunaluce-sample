'use strict';
// 画像1枚を、決まり(profiles.json)の大きさ・画質に直す。ファイルには触らず、中身(バイト列)を受けて返す。
const sharp = require('sharp');
const PROFILES = require('./profiles.json');

const EXT = { jpeg: 'jpg', webp: 'webp', png: 'png', gif: 'gif' };

async function inspect(input) {
  const m = await sharp(input, { animated: true }).metadata();
  const turned = m.orientation >= 5; // EXIFで90度回して表示する画像は縦横を入れ替える
  const h = m.pageHeight || m.height;
  return { format: m.format, width: turned ? h : m.width, height: turned ? m.width : h,
    animated: (m.pages || 1) > 1, exif: !!m.exif, alpha: !!m.hasAlpha, bytes: input.length };
}

async function encode(input, p, quality) {
  let img = sharp(input).rotate().resize(p.maxEdge, p.maxEdge, { fit: 'inside', withoutEnlargement: true });
  if (p.format === 'jpeg') img = img.flatten({ background: '#ffffff' }).jpeg({ quality, mozjpeg: true });
  else img = img.webp({ quality, effort: 5, smartSubsample: true });
  // sharpは指定しなければ撮影場所などの付加情報を引き継がず、色はsRGBにそろう
  return img.toBuffer({ resolveWithObject: true });
}

/** @returns {{data:Buffer, ext:string, width:number, height:number, action:'compressed'|'kept'|'animated', quality:number|null}} */
async function compress(input, profileName) {
  const p = PROFILES[profileName];
  if (!p || !p.maxEdge) throw new Error('知らない設定名です: ' + profileName);
  const src = await inspect(input);
  const same = { data: input, ext: EXT[src.format] || src.format, width: src.width, height: src.height, quality: null };
  if (src.animated) return { ...same, action: 'animated' }; // 動く画像は壊さないようそのまま
  let q = p.quality, out = await encode(input, p, q);
  while (out.data.length > p.maxBytes && q > p.minQuality) { q = Math.max(p.minQuality, q - 4); out = await encode(input, p, q); }
  // もともと同じ形式で小さいものを圧縮し直すと画質だけ落ちるので、そのまま使う
  const small = src.format === p.format && !src.exif && Math.max(src.width, src.height) <= p.maxEdge &&
    input.length <= p.maxBytes && out.data.length >= input.length * 0.9;
  if (small) return { ...same, action: 'kept' };
  return { data: out.data, ext: EXT[p.format], width: out.info.width, height: out.info.height, action: 'compressed', quality: q };
}

module.exports = { compress, inspect, PROFILES };

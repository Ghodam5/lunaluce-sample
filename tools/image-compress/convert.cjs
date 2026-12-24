#!/usr/bin/env node
'use strict';
// 画像フォルダをまとめて圧縮する。元の画像は上書きも削除もしない。
//   node convert.cjs <画像フォルダ>                        … 試し(何も書かない)。枚数と見込み容量だけ出す
//   node convert.cjs <画像フォルダ> --out <出力先> --run     … 出力先に圧縮版を作る
const fs = require('node:fs');
const path = require('node:path');
const { compress, inspect, PROFILES } = require('./lib.cjs');
const { usedImages } = require('./refs.cjs');

const IMAGE = /\.(jpe?g|png|webp|gif|tiff?|bmp)$/i;
const HELP = `使い方: node convert.cjs <画像フォルダ> [指定]
  --target shop|rakuten|all   作るもの(省略は all)。shop=本店・新サイトの表示用と拡大用、rakuten=楽天用JPEG
  --used <楽天の商品CSV>        商品が使っている画像だけを対象にする(使っていない画像は数えるだけ)
  --sample <枚数>              試しで見込みを出すのに実際に圧縮する枚数(省略は200、0で全部)
  --out <出力先> --run          実際に圧縮版を作る。出力先は元のフォルダの外にする`;

function parseArgs(argv) {
  const o = { target: 'all', sample: 200, run: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--run') o.run = true;
    else if (['--out', '--target', '--used', '--sample'].includes(a)) {
      if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) throw new Error(a + ' のあとに値を書いてください');
      o[a.slice(2)] = argv[++i];
    } else if (a.startsWith('--')) throw new Error('知らない指定です: ' + a);
    else if (!o.in) o.in = a;
    else throw new Error('画像フォルダは1つだけ指定してください');
  }
  o.sample = Number(o.sample);
  if (!o.in) throw new Error(HELP);
  if (!['shop', 'rakuten', 'all'].includes(o.target)) throw new Error('--target は shop / rakuten / all のどれかです');
  if (!Number.isInteger(o.sample) || o.sample < 0) throw new Error('--sample は0以上の整数です');
  if (o.run && !o.out) throw new Error('--run には --out <出力先> が必要です');
  return o;
}
function walk(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, base, out);
    else if (e.isFile() && IMAGE.test(e.name)) out.push({ rel: path.relative(base, full).split(path.sep).join('/'), full, bytes: fs.statSync(full).size });
  }
  return out;
}
const real = p => { let cur = path.resolve(p), tail = ''; while (!fs.existsSync(cur)) { tail = path.join(path.basename(cur), tail); cur = path.dirname(cur); } return path.join(fs.realpathSync(cur), tail); };
const inside = (child, parent) => { const r = path.relative(parent, child); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

// 商品CSVの「/フォルダ/ファイル名」と、手元のフォルダの中の場所を後ろから突き合わせる
function splitUsed(files, used) {
  const hit = new Set(), yes = [], no = [];
  for (const f of files) {
    const parts = f.rel.toLowerCase().split('/');
    let found = null;
    for (let i = 0; i < parts.length && !found; i += 1) { const key = '/' + parts.slice(i).join('/'); if (used.has(key)) found = key; }
    if (found) { hit.add(found); yes.push(f); } else no.push(f);
  }
  return { yes, no, missing: [...used].filter(k => !hit.has(k)) };
}
const gb = n => (n >= 1e9 ? (n / 1e9).toFixed(2) + 'GB' : (n / 1e6).toFixed(1) + 'MB');

// 1枚分: 作るファイルの一覧を返す。拡大用は、表示用より大きい画像だけ
async function variants(file, target) {
  const buf = fs.readFileSync(file.full);
  const list = [];
  if (target !== 'rakuten') {
    const info = await inspect(buf);
    list.push(['display', await compress(buf, 'display')]);
    if (!info.animated && Math.max(info.width, info.height) > PROFILES.display.maxEdge) list.push(['zoom', await compress(buf, 'zoom')]);
  }
  if (target !== 'shop') list.push(['rakuten', await compress(buf, 'rakuten')]);
  return list;
}

// 同じ名前で拡張子だけ違う画像(a.jpg と a.png)が、同じ出力名にならないようにする
function outNames(files) {
  const seen = new Map(), names = new Map();
  for (const f of files) {
    const stem = f.rel.replace(/\.[^.]*$/, '');
    const key = stem.toLowerCase();
    seen.set(key, (seen.get(key) || 0) + 1);
    names.set(f.rel, stem);
  }
  for (const f of files) if (seen.get(names.get(f.rel).toLowerCase()) > 1) names.set(f.rel, names.get(f.rel) + '_' + f.rel.split('.').pop().toLowerCase());
  return names;
}
const csvCell = v => '"' + String(v).replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""') + '"';

async function main(argv, log = console.log) {
  const o = parseArgs(argv);
  const input = real(o.in);
  let out = null;
  if (o.run) {
    out = real(o.out);
    if (inside(out, input) || inside(input, out)) throw new Error('出力先は、元の画像フォルダの外(重ならない場所)にしてください');
  }
  let files = walk(input).sort((a, b) => a.rel.localeCompare(b.rel));
  const total = files.reduce((s, f) => s + f.bytes, 0);
  log(`画像 ${files.length}枚  ${gb(total)}  (${o.in})`);
  if (o.used) {
    const { yes, no, missing } = splitUsed(files, usedImages(o.used));
    log(`  商品が使っている: ${yes.length}枚 ${gb(yes.reduce((s, f) => s + f.bytes, 0))}`);
    log(`  商品CSVに出てこない: ${no.length}枚 ${gb(no.reduce((s, f) => s + f.bytes, 0))} (消していません。特集ページやメールで使っている可能性があります)`);
    log(`  CSVにあるのにフォルダに無い: ${missing.length}件`);
    files = yes;
  }
  const result = { count: files.length, sizes: {}, failed: [], written: 0, skipped: 0, estimated: false };
  if (!files.length) return result;
  let work = files;
  if (!o.run && o.sample && files.length > o.sample) {
    const step = files.length / o.sample;
    work = Array.from({ length: o.sample }, (_, i) => files[Math.floor(i * step)]);
    result.estimated = true;
  }
  const names = outNames(files);
  const rows = [['元の画像', '種類', '元の容量', '圧縮後の容量', '横', '縦', '扱い', '出力']];
  let done = 0;
  for (const f of work) {
    try {
      // 途中で止めても続きから: 作ってある出力は作り直さない(上書きしない)
      if (o.run && fs.existsSync(path.join(out, '.done', f.rel + '.ok'))) { result.skipped += 1; continue; }
      for (const [kind, r] of await variants(f, o.target)) {
        const s = result.sizes[kind] || (result.sizes[kind] = { files: 0, bytes: 0, from: 0 });
        s.files += 1; s.bytes += r.data.length; s.from += f.bytes;
        let rel = '';
        if (o.run) {
          rel = `${kind}/${names.get(f.rel)}.${r.ext}`;
          const dest = path.join(out, rel);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          if (!fs.existsSync(dest)) { fs.writeFileSync(dest + '.part', r.data); fs.renameSync(dest + '.part', dest); result.written += 1; }
        }
        rows.push([f.rel, kind, f.bytes, r.data.length, r.width, r.height, r.action, rel]);
      }
      if (o.run) { const mark = path.join(out, '.done', f.rel + '.ok'); fs.mkdirSync(path.dirname(mark), { recursive: true }); fs.writeFileSync(mark, ''); }
    } catch (e) {
      result.failed.push({ file: f.rel, why: e.message });
    }
    if ((done += 1) % 500 === 0) log(`  … ${done}/${work.length}`);
  }
  log('');
  log(o.run ? '作った結果:' : result.estimated ? `試し(何も書いていません)。${work.length}枚を実際に圧縮して全体を見積もり:` : '試し(何も書いていません):');
  const scale = result.estimated ? files.reduce((s, f) => s + f.bytes, 0) / work.reduce((s, f) => s + f.bytes, 0) : 1;
  const count = result.estimated ? files.length / work.length : 1;
  const label = { display: '表示用', zoom: '拡大用', rakuten: '楽天用' };
  for (const [kind, s] of Object.entries(result.sizes)) {
    const avg = s.bytes / s.files;
    log(`  ${label[kind]}: 約${Math.round(s.files * count)}枚  ${gb(s.from * scale)} → ${gb(avg * s.files * count)}  (1枚平均 ${Math.round(avg / 1000)}KB)`);
  }
  if (result.failed.length) { log(`  読めなかった画像: ${result.failed.length}枚`); for (const x of result.failed.slice(0, 10)) log(`    ${x.file}: ${x.why}`); }
  if (o.run) {
    fs.mkdirSync(out, { recursive: true });
    const report = path.join(out, `report-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`);
    for (const x of result.failed) rows.push([x.file, '', '', '', '', '', '失敗: ' + x.why, '']);
    fs.writeFileSync(report, '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n');
    log(`  書いた数 ${result.written}、前に済んでいて飛ばした元画像 ${result.skipped}。一覧: ${report}`);
  }
  return result;
}

module.exports = { main, parseArgs, splitUsed, outNames };
if (require.main === module) main(process.argv.slice(2)).then(r => { if (r.failed.length) process.exitCode = 2; }).catch(e => { console.error(e.message); process.exitCode = 1; });

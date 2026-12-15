'use strict';
// v98 公開用の書き出し（統合指示 2026-12-10「5 公開を止める項目」1・11）。
// 直下の生成済みHTML（GitHub Pages・VPSの検証先で見る「見本」）から、本番の www.luna-luce.jp に置くものだけを release/ に作る。
//   ・見本の印を消す：<!--sample-only-->…<!--/sample-only--> の中、上の黒い帯（sample-bar）、noindex の行（data-sample-only）
//   ・題名の「（茶色デザイン案）」を外す
//   ・index.html（説明と見比べのページ）・作業用の資料（*.md・docs/・oms/・tools/・site-src/）・見本の画面写真は入れない
//   ・robots.txt は本番用（検索に出す）に差し替える
//   ・最後に、見本の言葉・index.html へのリンク・http:// のリンク・無いファイルへのリンクが残っていないか確かめる（残っていたら止める）
// 使い方: node tools/build-site.cjs のあとに node tools/build-release.cjs（--check は書き出さずに確かめるだけ）
// release/ は Git に入れない（.gitignore）。本番への置き方は これからやること.md の H4。
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..');
const OUT = path.join(root, 'release');
const read = p => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const pages = Object.keys(JSON.parse(read(path.join(root, 'site-src/pages.json'))));

const EXCLUDE_PAGES = new Set(['index.html']);
const DEMO_CART_REFERENCE = /(?:^|[\/\\])(?:sample-cart\.html|demo-cart\.js)$/i;
// 直下のファイルのうち、本番に置かないもの（作業用の資料・見本の画面写真）
const EXCLUDE_FILE = f => /\.md$/.test(f) || /^(o1280|o390)-\d+\.png$/.test(f) || /^tw\d\.png$/.test(f) || f.startsWith('.');
const COPY_DIRS = ['images', 'bundles'];
const ROBOTS = 'User-agent: *\nAllow: /\n';

// 公開物に残っていたら止める言葉（見本の印。B・C・Dの「送信しません」等は接続のときに消すので、ここでは見本の名前だけを見る）
const FORBIDDEN = [
  [/class="sample-bar"/, '上の黒い帯（sample-bar）'],
  [/data-sample-only/, '見本だけの行（noindex など）'],
  [/<!--sample-only-->/, '見本だけの部分'],
  [/data-td-tweaks/, '見比べボタン（Tweaks）'],
  [/<title>[^<]*(サンプル|デザイン案)[^<]*<\/title>/, '題名の「サンプル」「デザイン案」'],
  [/href="index\.html"/, '説明と見比べ（index.html）へのリンク'],
  [/(?:href|src)="http:\/\//, 'http:// のリンク・画像'],
  [/※表示例/, '「※表示例」の注意書き']
];

function clean(html) {
  return html
    .replace(/<!--sample-only-->[\s\S]*?<!--\/sample-only-->\n?/g, '')
    .replace(/<div class="sample-bar">[\s\S]*?<\/div>\n?/g, '')
    .replace(/<meta name="robots" content="noindex,nofollow" data-sample-only>/g, '')
    .replace(/(<title>[^<]*?)（茶色デザイン案）/g, '$1');
}
function problems(file, html) {
  const out = [];
  if (DEMO_CART_REFERENCE.test(file)) out.push(file + ': ダミーカートのページが公開対象に含まれています');
  for (const [re, name] of FORBIDDEN) if (re.test(html)) out.push(file + ': ' + name + 'が残っています');
  // HTMLのリンクだけでなく、実行時にカートのリンクを書き換えるスクリプトも止める。
  for (const [, , value] of html.matchAll(/\b(?:href|src)\s*=\s*(["'])([^"']+)\1/gi)) {
    if (DEMO_CART_REFERENCE.test(value.split(/[?#]/, 1)[0])) {
      out.push(file + ': デモ用カート導線 ' + value + ' が残っています。公開用WelcartカートURLの承認後に差し替えてください');
    }
  }
  // 同じサイトの中へのリンク・読み込みが、公開物の中にあるか
  for (const m of html.matchAll(/(?:href|src)="([^"#?:]+\.(?:html|js|css|jpe?g|png|webp|svg|gif))(?:[?#][^"]*)?"/g)) {
    const ref = m[1];
    if (ref.startsWith('//') || ref.startsWith('/')) continue;
    if (EXCLUDE_PAGES.has(ref) || EXCLUDE_FILE(ref)) out.push(file + ': 公開しないファイルへのリンク ' + ref);
    else if (!fs.existsSync(path.join(root, ref))) out.push(file + ': 無いファイルへのリンク ' + ref);
  }
  return out;
}
function plan() {
  const files = new Map();
  for (const f of pages) if (!EXCLUDE_PAGES.has(f)) files.set(f, clean(read(path.join(root, f))));
  const assets = fs.readdirSync(root).filter(f => /\.(?:js|css|png|jpe?g|webp|svg|gif|ico)$/.test(f) && !DEMO_CART_REFERENCE.test(f) && !EXCLUDE_FILE(f) && fs.statSync(path.join(root, f)).isFile());
  return { files, assets };
}
function build(check = false) {
  const { files, assets } = plan();
  const errs = [];
  for (const [f, html] of files) errs.push(...problems(f, html));
  if (errs.length) throw Error('公開物に見本の印が残っています（直してから書き出してください）:\n' + errs.join('\n'));
  if (check) return { pages: files.size, assets: assets.length };
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT);
  for (const [f, html] of files) fs.writeFileSync(path.join(OUT, f), html);
  for (const f of assets) fs.copyFileSync(path.join(root, f), path.join(OUT, f));
  for (const d of COPY_DIRS) fs.cpSync(path.join(root, d), path.join(OUT, d), { recursive: true });
  fs.writeFileSync(path.join(OUT, 'robots.txt'), ROBOTS);
  return { pages: files.size, assets: assets.length };
}
module.exports = { clean, problems, build, ROBOTS, EXCLUDE_PAGES };
if (require.main === module) {
  try { const r = build(process.argv.includes('--check')); console.log((process.argv.includes('--check') ? '確認' : '書き出し') + '完了：公開ページ ' + r.pages + '枚（index.html は入れない）・部品 ' + r.assets + '個 → release/'); }
  catch (e) { console.error(e.message); process.exitCode = 1; }
}

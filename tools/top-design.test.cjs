'use strict';
// v93 新トップ案：一番上の写真・すっきり案（top-design.json）と、OMSの書き出しからの反映、商品の段の並び
const test = require('node:test'), a = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process');
const root = path.resolve(__dirname, '..');
const read = p => JSON.parse(fs.readFileSync(p, 'utf8'));
function sandbox() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'luna-top-design-'));
  for (const f of ['tools/apply-oms-export.cjs', 'tools/top-design.cjs', 'tools/home-sections.cjs', 'tools/site-texts.cjs', 'site-src/top-design.json', 'site-src/home-sections.json', 'site-src/home-layout.json', 'site-src/pages', 'site-src/sections', 'site-src/products']) {
    fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true });
    fs.cpSync(path.join(root, f), path.join(tmp, f), { recursive: true });
  }
  fs.symlinkSync(path.join(root, 'images'), path.join(tmp, 'images'));
  return tmp;
}
function applyDraft(tmp, topDesign) {
  const f = path.join(tmp, 'draft.json');
  fs.writeFileSync(f, JSON.stringify({ schemaVersion: 1, kind: 'luna-site-builder-draft', exportedAt: new Date().toISOString(), topDesign }));
  const r = cp.spawnSync(process.execPath, [path.join(tmp, 'tools/apply-oms-export.cjs'), f], { encoding: 'utf8' });
  a.ok(r.status === 0 || r.status === 2, r.stderr);
  return JSON.parse(r.stdout);
}

test('いまの設定が正しく、top-design-data.js と合っている', () => {
  const r = cp.spawnSync(process.execPath, [path.join(root, 'tools/top-design.cjs'), '--check'], { encoding: 'utf8' });
  a.equal(r.status, 0, r.stderr);
});

test('一番上の写真は設定から作り、文言・写真を直書きしない', () => {
  const t = require('./top-design.cjs'), d = t.load();
  const html = t.heroHtml(d);
  a.equal((html.match(/<figure class="m\d">/g) || []).length, 9);
  a.ok(html.includes('data-td-product="48734"'), '商品を選んだ枠には商品IDを付ける（Welcartの写真に差し替えるため）');
  a.ok(html.includes(d.hero.arch.en));
  const body = fs.readFileSync(path.join(root, 'site-src/sections/top-design/body.html'), 'utf8');
  a.ok(body.includes('<!--td-hero-->'));
  a.ok(!body.includes('td-mosaic-title'), 'body.html に一番上の写真を直書きしない');
  const page = fs.readFileSync(path.join(root, 'top-design.html'), 'utf8');
  a.ok(page.includes('class="td-mosaic-title"') && page.includes('top-design-data.js?v='));
});

test('まとめた・出さない商品を選んだ枠は、代わりの画像を出す', () => {
  const t = require('./top-design.cjs');
  const r = t.resolve({ product: '270', image: 'images/2024agq-d5.jpg' }); // 270 は 42902 にまとめた商品
  a.equal(r.src, 'images/2024agq-d5.jpg');
  a.equal(t.resolve({ product: '48734', image: 'images/main.jpg' }).src, read(path.join(root, 'site-src/products/48734.json')).product.image);
  a.throws(() => t.check(Object.assign({}, t.load(), { hero: Object.assign({}, t.load().hero, { type: 'circle' }) })), /mosaic か arch/);
});

test('OMSの書き出しで型・写真・すっきり案が変わり、だめな内容は入れない', () => {
  const tmp = sandbox();
  try {
    const file = path.join(tmp, 'site-src/top-design.json');
    const cur = read(file);
    const hero = JSON.parse(JSON.stringify(cur.hero));
    hero.type = 'arch';
    hero.arch.photo = { product: '47484', image: 'images/main-flavor.jpg' };
    const layout = { mode: 'simple', simple: { hide: ['marquee'], rowsMax: 3 } };
    let r = applyDraft(tmp, { hero, layout });
    a.deepEqual(r.errors, []);
    a.deepEqual(r.applied.find(x => x.part === 'topDesign').files, ['site-src/top-design.json']);
    const now = read(file);
    a.equal(now.hero.type, 'arch');
    a.equal(now.layout.mode, 'simple');
    a.deepEqual(now.rankLabels, cur.rankLabels, 'Ranking のタブの名前はサイト側のまま');
    // 同じものをもう一度：変えない
    r = applyDraft(tmp, { hero, layout });
    a.deepEqual(r.applied.find(x => x.part === 'topDesign').files, []);
    // 無い画像・知らない段は入れない（ファイルは元のまま）
    const before = fs.readFileSync(file);
    const bad = JSON.parse(JSON.stringify(hero)); bad.mosaic.photos[0] = { image: 'images/nai.jpg' };
    r = applyDraft(tmp, { hero: bad });
    a.equal(r.errors[0].part, 'topDesign');
    r = applyDraft(tmp, { layout: { mode: 'simple', simple: { hide: ['header'], rowsMax: 3 } } });
    a.equal(r.errors[0].part, 'topDesign');
    a.ok(before.equals(fs.readFileSync(file)));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('新トップ案の商品の段は、OMSの「トップの商品の段」の並び・表示・足した段に合わせる', () => {
  const tmp = sandbox();
  try {
    const file = path.join(tmp, 'site-src/home-sections.json');
    const data = read(file);
    data.sections.reverse();
    data.sections.find(s => s.id === 'dragee').active = false;
    data.sections.push({ id: 'xmas-sale', kind: 'row', active: true, title: 'クリスマスセール', href: 'category.html?g=season', ids: ['43569', '43374'] });
    fs.writeFileSync(file, JSON.stringify(data));
    const r = cp.spawnSync(process.execPath, [path.join(tmp, 'tools/home-sections.cjs')], { encoding: 'utf8' });
    a.equal(r.status, 0, r.stderr);
    const body = fs.readFileSync(path.join(tmp, 'site-src/sections/top-design/body.html'), 'utf8');
    const part = body.slice(body.indexOf('td-rows:start'), body.indexOf('td-rows:end'));
    a.ok(!part.includes('top/dragee'), '出さない段は入れない');
    a.ok(!part.includes('top/ranking') && !part.includes('top/finder'), 'ランキング・さがし方は新トップ案の専用の形を使う');
    a.ok(part.indexOf('top/welcome-board') < part.indexOf('top/flavor'), '並びはOMSのとおり');
    a.ok(part.includes('data-td-rank="クリスマスセール"') && part.includes('item.html?id=43569'), '足した段も入り、Rankingのタブになる');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Hostingerのときだけ Welcart・OMS のデータを読み、GitHub Pages・手元では読まない', () => {
  const src = fs.readFileSync(path.join(root, 'shop-connect.js'), 'utf8');
  const vm = require('node:vm');
  const run = (href) => {
    const u = new URL(href), written = [];
    const ctx = { window: {}, document: { currentScript: { getAttribute: () => 'shop-connect.js?v=93' }, write: s => written.push(s) }, location: { protocol: u.protocol, hostname: u.hostname, search: u.search }, Date };
    vm.runInNewContext(src, ctx);
    ctx.window.LUNA_CONNECT.listing();
    return written.join('');
  };
  a.equal(run('https://ghodam5.github.io/lunaluce-sample/top-design.html'), '');
  a.equal(run('http://localhost:8080/top-design.html'), '');
  const on = run('https://wp-test.srv2050136.hstgr.cloud/renewal-demo/top-design.html');
  a.ok(on.includes('/?lunaluce_sales_feed=1') && on.includes('welcart-sales-merge.js?v=93') && on.includes('oms-listing.js'));
  a.ok(run('https://ghodam5.github.io/lunaluce-sample/top-design.html?connect=1').includes('lunaluce_sales_feed'));
  for (const f of ['top-design.html', 'category-design.html', 'item-design.html']) {
    const h = fs.readFileSync(path.join(root, f), 'utf8');
    const i = h.indexOf('shop-connect.js?v='), c = h.indexOf('catalog.js?v='), l = h.indexOf('shop-connect-listing.js?v=');
    a.ok(i > h.indexOf('product-data.js?v=') && i < c && l > c, f + ' の読み込み順');
  }
  for (const f of ['top.html', 'category.html', 'item.html']) a.ok(!fs.readFileSync(path.join(root, f), 'utf8').includes('shop-connect'), '今のページには入れない: ' + f);
});

test('ヘッダーのキャンペーンの入口の言葉（hero.campaignLabel）は1〜20文字、全ページに data-td-label で入る', () => {
  const td = require('../tools/top-design.cjs');
  const d = JSON.parse(fs.readFileSync(path.join(root, 'site-src/top-design.json'), 'utf8'));
  const ok = v => { const x = JSON.parse(JSON.stringify(d)); x.hero.campaignLabel = v; td.check(x); };
  ok('開催中のキャンペーン'); ok('LINEクーポン'); ok("$' $` $$");
  for (const bad of ['', '   ', 'あ'.repeat(21), '<b>', 'A&B', 3]) a.throws(() => ok(bad));
  const x = JSON.parse(JSON.stringify(d)); delete x.hero.campaignLabel; td.check(x);
  const label = td.campaignLabel();
  for (const f of ['top.html', 'top-design.html', 'campaign.html', 'item-design.html']) {
    const h = fs.readFileSync(path.join(root, f), 'utf8');
    if (h.includes('class="cp-fav"')) a.ok(h.includes('<a class="cp-fav" href="campaign.html" data-td-label="' + label + '">'), f);
  }
});

test("キャンペーンの入口の言葉に $' などがあってもページが壊れない", () => {
  const src = fs.readFileSync(path.join(root, 'site-src/top-design.json'), 'utf8');
  const d = JSON.parse(src); d.hero.campaignLabel = "5$'円$`$$";
  try {
    fs.writeFileSync(path.join(root, 'site-src/top-design.json'), JSON.stringify(d, null, 2) + '\n');
    cp.execFileSync(process.execPath, [path.join(root, 'tools/build-site.cjs')], { cwd: root, stdio: 'pipe' });
    const h = fs.readFileSync(path.join(root, 'top-design.html'), 'utf8');
    a.ok(h.includes('<a class="cp-fav" href="campaign.html" data-td-label="5$\'円$`$$">'));
    a.ok(h.trimEnd().endsWith('</html>'));
  } finally {
    fs.writeFileSync(path.join(root, 'site-src/top-design.json'), src);
    cp.execFileSync(process.execPath, [path.join(root, 'tools/build-site.cjs')], { cwd: root, stdio: 'pipe' });
  }
});

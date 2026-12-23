'use strict';
// v98 公開用の書き出し（見本の印を消す・index.html を入れない）と、商品名の表示の整え方
const test = require('node:test'), a = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..');
const R = require('./build-release.cjs'), D = require('../product-display.js');

test('見本（直下のHTML）は検索に出さない', () => {
  for (const f of Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'site-src/pages.json'), 'utf8')))) {
    a.ok(fs.readFileSync(path.join(root, f), 'utf8').includes('<meta name="robots" content="noindex,nofollow" data-sample-only>'), f);
  }
  a.match(fs.readFileSync(path.join(root, 'robots.txt'), 'utf8'), /Disallow: \//);
});

test('公開用は見本の印・index.html・http:// が無く、検索に出す', () => {
  const r = R.build(true);
  a.ok(r.pages >= 40);
  const top = R.clean(fs.readFileSync(path.join(root, 'top-design.html'), 'utf8'));
  a.ok(!/sample-bar|data-td-tweaks|noindex/.test(top));
  a.match(top, /<title>名入れプチギフトが10個から｜結婚式・引き菓子の通販 ルナルーチェ<\/title>/);
  a.match(top, /<link rel="canonical" href="https:\/\/www\.luna-luce\.jp\/">/);
  a.doesNotMatch(top, /luna_oms_hostinger_reviews/);
  a.match(top, /td-mobile-category-links/);
  a.equal((top.match(/<h1[\s>]/g) || []).length, 1);
  a.ok(R.EXCLUDE_PAGES.has('index.html'));
  const cart = fs.readFileSync(path.join(root, 'sample-cart.html'), 'utf8');
  a.match(cart, /id="welcart-transfer"/);
  a.match(cart, /welcart-cart-handoff-weightdoll20\.js\?v=109/);
  a.doesNotMatch(R.clean(cart), /welcart-transfer|welcart-cart-handoff|luna_oms_hostinger_catalog/);
  a.match(R.clean(cart), /税込3,980円以上で送料無料/);
  a.match(R.ROBOTS, /Allow: \//);
  a.ok(R.problems('x.html', '<div class="sample-bar">a</div><a href="index.html">b</a>').length >= 2);
});

test('送料無料の金額は本文に直書きせず、OMSの設定値を差し込む', () => {
  const body = fs.readFileSync(path.join(root, 'site-src/sections/top-design/body.html'), 'utf8');
  a.ok(!/20,000/.test(body), 'body.html に金額を書かない');
  a.ok(body.includes('{{storeFree}}'));
});

test('商品名は表示だけ整え、入数が分かる商品は1個あたりの値段を出す', () => {
  a.equal(D.name('1457★パステルローズドラジェ40本セット(バスケット付)'), 'パステルローズドラジェ40本セット(バスケット付)');
  a.equal(D.name('★フルーティーダイヤ（ゼリー）40個セット 1829'), 'フルーティーダイヤ（ゼリー）40個セット');
  a.equal(D.name('メオトヅル（こんぺいとう）1個 1803'), 'メオトヅル（こんぺいとう）1個');
  a.equal(D.name('プリモモ 1個 花 フラワー'), 'プリモモ 1個');
  a.equal(D.name('パステルローズドラジェ1本 1457-1'), 'パステルローズドラジェ1本');
  a.equal(D.name('型番ABC12345'), '型番ABC12345', '数字の一部だけ削らない');
  a.equal(D.name('卓上カレンダー 2027'), '卓上カレンダー 2027', '年の表記は残す');
  a.equal(D.perUnit('フルーティーダイヤ（ゼリー）40個セット', 15752), 393);
  a.equal(D.perUnit('プリモモ 1個', 300), 0, '入数が1・分からないときは出さない');
  a.match(D.perUnitHtml('リボンスティック 50本セット', 10000), /1本あたり200円/);
});

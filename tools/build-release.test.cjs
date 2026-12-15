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
  const top = R.clean(fs.readFileSync(path.join(root, 'top-design.html'), 'utf8'));
  a.ok(!/sample-bar|data-td-tweaks|noindex/.test(top));
  a.match(top, /<title>名入れプチギフトが10個から｜結婚式・引き菓子の通販 ルナルーチェ<\/title>/);
  a.match(top, /<link rel="canonical" href="https:\/\/www\.luna-luce\.jp\/">/);
  a.equal((top.match(/<h1[\s>]/g) || []).length, 1);
  a.ok(R.EXCLUDE_PAGES.has('index.html'));
  a.match(R.ROBOTS, /Allow: \//);
  a.ok(R.problems('x.html', '<div class="sample-bar">a</div><a href="index.html">b</a>').length >= 2);
});

test('公開前チェックは全生成ページを調べ、見本のカートで公開を止める', () => {
  const pages = Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'site-src/pages.json'), 'utf8')));
  const eligible = pages.filter(f => !R.EXCLUDE_PAGES.has(f));
  a.ok(eligible.length >= 40);
  a.throws(() => R.build(true), error => {
    const results = error.message.split('\n');
    const demoPages = eligible.filter(f => {
      const html = R.clean(fs.readFileSync(path.join(root, f), 'utf8'));
      return /sample-cart\.html|demo-cart\.js/.test(html);
    });
    a.ok(demoPages.includes('top-design.html'));
    a.ok(demoPages.includes('item.html'));
    a.ok(demoPages.includes('checkout.html'));
    for (const f of demoPages) {
      a.ok(results.some(line => line.startsWith(f + ': デモ用カート導線')), f);
    }
    a.match(error.message, /sample-cart\.html: ダミーカートのページ/);
    return true;
  });
});

test('正式カートを指すページでも、リンクを上書きするデモスクリプトがあれば止める', () => {
  const html = '<a class="tab cart" href="/approved-cart/">カート</a>';
  a.deepEqual(R.problems('item.html', html), []);
  a.match(R.problems('item.html', html + "<script src='./demo-cart.js?v=108'></script>")[0], /デモ用カート導線/);
  a.match(R.problems('item.html', '<a href="/sample-cart.html#items">カート</a>')[0], /デモ用カート導線/);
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

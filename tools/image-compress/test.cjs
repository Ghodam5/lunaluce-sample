'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const sharp = require('sharp');
const { compress, PROFILES } = require('./lib.cjs');
const { main } = require('./convert.cjs');
const { usedImages } = require('./refs.cjs');

// 写真らしいざらつきのある見本画像
function noise(w, h, channels = 3) {
  const raw = Buffer.alloc(w * h * channels);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) for (let c = 0; c < channels; c += 1)
    raw[(y * w + x) * channels + c] = c === 3 ? (x < w / 2 ? 0 : 255) : ((x * (c + 1) + y * 2) % 200) + ((x * 7 + y * 13 + c) % 23);
  return sharp(raw, { raw: { width: w, height: h, channels } });
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'luna-img-'));
const snapshot = dir => fs.readdirSync(dir, { recursive: true }).filter(f => fs.statSync(path.join(dir, f)).isFile()).sort()
  .map(f => f + ':' + crypto.createHash('md5').update(fs.readFileSync(path.join(dir, f))).digest('hex'));
const quiet = () => {};

test('大きい写真は決まった長さまで縮め、小さい写真は拡大しない', async () => {
  const big = await noise(3000, 2000).jpeg({ quality: 95 }).toBuffer();
  for (const [name, edge] of [['display', 1200], ['zoom', 2000], ['rakuten', 1600]]) {
    const r = await compress(big, name);
    assert.strictEqual(r.width, edge);
    assert.ok(r.data.length <= PROFILES[name].maxBytes || r.quality === PROFILES[name].minQuality);
  }
  const small = await compress(await noise(400, 300).jpeg({ quality: 95 }).toBuffer(), 'zoom');
  assert.deepStrictEqual([small.width, small.height], [400, 300]);
});
test('表示用はWebP、楽天用はJPEG。透明な部分は楽天用では白になる', async () => {
  const png = await noise(800, 800, 4).png().toBuffer();
  const web = await compress(png, 'display');
  assert.strictEqual(web.ext, 'webp');
  assert.strictEqual((await sharp(web.data).metadata()).hasAlpha, true);
  const rk = await compress(png, 'rakuten');
  assert.strictEqual(rk.ext, 'jpg');
  const px = await sharp(rk.data).extract({ left: 10, top: 10, width: 1, height: 1 }).raw().toBuffer();
  assert.ok(px[0] > 250 && px[1] > 250 && px[2] > 250);
});
test('横向きに記録された写真は正しい向きになり、撮影情報は消える', async () => {
  const src = await noise(1000, 600).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const r = await compress(src, 'rakuten');
  assert.deepStrictEqual([r.width, r.height], [600, 1000]);
  assert.strictEqual((await sharp(r.data).metadata()).exif, undefined);
});
test('もう十分に小さい同じ形式の画像は、圧縮し直さない', async () => {
  const src = await noise(500, 500).webp({ quality: 40 }).toBuffer();
  const r = await compress(src, 'display');
  assert.strictEqual(r.action, 'kept');
  assert.strictEqual(r.data, src);
});
test('試しでは何も書かない。実行しても元の画像は変わらず、2回目は上書きしない', async () => {
  const dir = tmp(), out = tmp();
  fs.mkdirSync(path.join(dir, 'a'));
  await noise(1800, 1200).jpeg({ quality: 95 }).toFile(path.join(dir, 'a', 'x.jpg'));
  await noise(600, 600).png().toFile(path.join(dir, 'a', 'x.png'));
  fs.writeFileSync(path.join(dir, 'broken.jpg'), 'not an image');
  const before = snapshot(dir);
  const dry = await main([dir, '--out', path.join(out, 'o')], quiet);
  assert.ok(!fs.existsSync(path.join(out, 'o')));
  assert.strictEqual(dry.failed.length, 1);
  const run = await main([dir, '--out', path.join(out, 'o'), '--run'], quiet);
  assert.deepStrictEqual(snapshot(dir), before);
  for (const f of ['display/a/x_jpg.webp', 'display/a/x_png.webp', 'zoom/a/x_jpg.webp', 'rakuten/a/x_jpg.jpg'])
    assert.ok(fs.existsSync(path.join(out, 'o', f)), f);
  assert.ok(!fs.existsSync(path.join(out, 'o', 'zoom/a/x_png.webp')), '小さい画像には拡大用を作らない');
  const made = snapshot(path.join(out, 'o')).filter(s => !s.startsWith('report-'));
  const again = await main([dir, '--out', path.join(out, 'o'), '--run'], quiet);
  assert.strictEqual(again.written, 0);
  assert.strictEqual(again.skipped, 2);
  assert.deepStrictEqual(snapshot(path.join(out, 'o')).filter(s => !s.startsWith('report-')), made);
  assert.strictEqual(run.written, 5);
});
test('出力先を元のフォルダの中や親にすると止まる。打ち間違いの指定も止まる', async () => {
  const dir = tmp();
  await assert.rejects(main([dir, '--out', path.join(dir, 'small'), '--run'], quiet), /外/);
  await assert.rejects(main([dir, '--out', path.dirname(dir), '--run'], quiet), /外/);
  await assert.rejects(main([dir, '--aply'], quiet), /知らない指定/);
  await assert.rejects(main([dir, '--run'], quiet), /--out/);
});
test('楽天の商品CSV(Shift-JIS)から、使っている画像だけを対象にする', async () => {
  const dir = tmp();
  for (const f of ['pb/used.jpg', 'pb/inline.jpg', 'pb/old.jpg']) {
    fs.mkdirSync(path.join(dir, 'cabinet', 'pb'), { recursive: true });
    await noise(300, 300).jpeg().toFile(path.join(dir, 'cabinet', f));
  }
  // 見出しを Shift-JIS のバイト列で作る(RMSの商品CSVと同じ文字コード)
  const sjis = s => Buffer.from(new Map([
    ['商品画像タイプ1', '8fa4956989e6919c835e8343837631'], ['商品画像パス1', '8fa4956989e6919c8370835831'], ['PC用商品説明文', '504397708fa4956990e096be95b6']
  ]).get(s), 'hex');
  const csv = path.join(tmp(), 'item.csv');
  fs.writeFileSync(csv, Buffer.concat([Buffer.from('id,'), sjis('PC用商品説明文'), Buffer.from(','), sjis('商品画像タイプ1'), Buffer.from(','), sjis('商品画像パス1'),
    Buffer.from('\r\n1,"<img src=""https://image.rakuten.co.jp/shop/cabinet/pb/inline.jpg"">\r\n",CABINET,/PB/used.jpg\r\n2,,CABINET,/pb/gone.jpg\r\n')]));
  assert.deepStrictEqual([...usedImages(csv)].sort(), ['/pb/gone.jpg', '/pb/inline.jpg', '/pb/used.jpg']);
  const lines = [];
  const r = await main([dir, '--used', csv], s => lines.push(s));
  assert.strictEqual(r.count, 2);
  assert.match(lines.join('\n'), /商品CSVに出てこない: 1枚/);
  assert.match(lines.join('\n'), /フォルダに無い: 1件/);
});

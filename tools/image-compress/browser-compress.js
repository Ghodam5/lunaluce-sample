/* OMSの商品登録で使う、ブラウザー側の圧縮。profiles.json と同じ大きさ・画質。
   使い方: const r = await LunaImageCompress.compress(file);  r.zoom / r.display / r.rakuten = {dataUrl, ext, width, height, bytes, action}
   まだ OMS には組み込んでいない(組み込み手順は README.md)。 */
(function (root) {
  'use strict';
  const PROFILES = {
    display: { maxEdge: 1200, type: 'image/webp', quality: 0.82, maxBytes: 300000 },
    zoom: { maxEdge: 2000, type: 'image/webp', quality: 0.82, maxBytes: 600000 },
    rakuten: { maxEdge: 1600, type: 'image/jpeg', quality: 0.82, maxBytes: 500000 }
  };
  const EXT = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif' };

  function canvasOf(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function draw(source, w, h) {
    const c = canvasOf(w, h), x = c.getContext('2d');
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(source, 0, 0, w, h);
    return c;
  }
  // 大きく縮めるときは半分ずつ縮める(一気に縮めると文字や細い線がギザギザになる)
  function resize(bitmap, maxEdge) {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale)), h = Math.max(1, Math.round(bitmap.height * scale));
    let cur = bitmap, cw = bitmap.width, ch = bitmap.height;
    while (cw / 2 >= w && ch / 2 >= h) { cw = Math.round(cw / 2); ch = Math.round(ch / 2); cur = draw(cur, cw, ch); }
    return draw(cur, w, h);
  }
  const toBlob = (c, type, q) => new Promise((ok, ng) => c.toBlob(b => (b ? ok(b) : ng(new Error('画像を作れませんでした'))), type, q));
  const toDataUrl = blob => new Promise((ok, ng) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ng(new Error('画像を読めませんでした')); r.readAsDataURL(blob); });
  function onWhite(c) { const o = canvasOf(c.width, c.height), x = o.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, o.width, o.height); x.drawImage(c, 0, 0); return o; }
  function hasAlpha(c) { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i] < 255) return true; return false; }

  async function encode(bitmap, p) {
    const c = resize(bitmap, p.maxEdge);
    let type = p.type;
    let target = type === 'image/jpeg' ? onWhite(c) : c;
    let q = p.quality;
    let blob = await toBlob(target, type, q);
    // WebPを書けないブラウザー(古いSafariなど)はPNGを返すので、JPEG(透過があればPNG)にする
    if (blob.type !== type) {
      type = hasAlpha(c) ? 'image/png' : 'image/jpeg';
      target = type === 'image/jpeg' ? onWhite(c) : c;
      blob = await toBlob(target, type, q);
    }
    while (blob.size > p.maxBytes && q > 0.7 && type !== 'image/png') { q = Math.max(0.7, q - 0.04); blob = await toBlob(target, type, q); }
    return { blob, type, width: target.width, height: target.height };
  }

  async function compress(file) {
    if (!file || !/^image\/(jpeg|png|webp|gif)$/.test(file.type)) throw new Error('JPEG・PNG・WebP・GIFの画像を選んでください');
    if (file.size > 20 * 1024 * 1024) throw new Error('20MBより大きい画像は取り込めません');
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    try {
      const out = {};
      for (const [name, p] of Object.entries(PROFILES)) {
        // 動くGIFは1枚目だけになってしまうので、そのまま使う
        const keep = file.type === 'image/gif';
        const r = keep ? { blob: file, type: file.type, width: bitmap.width, height: bitmap.height } : await encode(bitmap, p);
        // 撮影場所などの付加情報を残さないため、静止画はいつも作り直す
        out[name] = { dataUrl: await toDataUrl(r.blob), ext: EXT[r.type], width: r.width, height: r.height, bytes: r.blob.size, action: keep ? 'animated' : 'compressed' };
      }
      return out;
    } finally { bitmap.close(); }
  }
  root.LunaImageCompress = { compress, PROFILES };
})(typeof window !== 'undefined' ? window : globalThis);

# 商品画像の圧縮

元の画像は上書きも削除もしません。どのプログラムも、指定しない限り「試し」で動きます。

## 大きさと画質（profiles.json で変えられます）

| 使いみち | 長い辺 | 形式 | 画質 | 1枚の上限 |
|---|---|---|---|---|
| 表示用（商品ページ） | 1200px | WebP | 82 | 300KB |
| 拡大用（「拡大」ボタン） | 2000px | WebP | 82 | 600KB |
| 楽天用 | 1600px | JPEG | 82 | 500KB |

- 小さい画像は引き伸ばしません。表示用の大きさ以下の画像には拡大用を作りません。
- 上限を超える場合だけ画質を70まで下げます。
- 撮影場所などの付加情報は消します。動くGIFはそのままにします。
- 楽天の R-Cabinet は WebP を受け付けないという解説が複数あるため、楽天用は JPEG です（RMSの画面で最終確認してください）。

## 1. 画像フォルダをまとめて変換（convert.cjs）

```
npm install
node convert.cjs <画像フォルダ>                              # 試し。何も書かずに枚数と見込み容量
node convert.cjs <画像フォルダ> --used <楽天の商品CSV>          # 商品が使っている画像と、出てこない画像を分けて数える
node convert.cjs <画像フォルダ> --out <別のフォルダ> --run       # 圧縮版を作る（途中で止めても続きから）
```

- `--target rakuten` で楽天用だけ、`--target shop` で表示用と拡大用だけ。
- 出力は `display/` `zoom/` `rakuten/` に分かれ、`report-*.csv` に1枚ごとの前後の容量が残ります。
- `--used` で「商品CSVに出てこない」となった画像は、特集ページやメールで使っている場合があります。消す前に別に確認してください。

## 2. WordPress（Welcart）に登録済みの写真（wp-recompress.php）

サーバー上で実行します。添付のIDと題名は変えないので、商品と写真のつながりはそのままです。

```
php wp-recompress.php --wp=<WordPressのフォルダ>               # 試し
php wp-recompress.php --wp=<フォルダ> --apply --limit=20        # まず20枚だけ
php wp-recompress.php --wp=<フォルダ> --apply                   # 全部
php wp-recompress.php --wp=<フォルダ> --restore                 # 差し替える前に戻す
```

- 2000px・WebPの版を作って差し替えます。元のファイルは残るので、サーバーの使用量は一時的に増えます。
- luna-luce.jp（本店）では動きません。実行前にサイトのバックアップを取ってください。

## 3. OMSの商品登録に組み込む手順（Codex向け・未実施）

1. `browser-compress.js` を `oms/js/58-image-compress.js` として追加し、`oms/luna_luce_oms_ui_v2.html` で `19-builder-model.js` より前に読み込む。
2. `oms/js/19-builder-model.js` の `builderImportImage` で、今の canvas 処理（長辺1600px・JPEG 0.85）を `LunaImageCompress.compress(file)` に置き換える。下書きに保存するのは `r.zoom` の1枚だけにする（ブラウザーの保存容量は少ないため）。拡張子は `r.zoom.ext`。
3. 表示と拡大の大きさを分ける。WordPress の「大」サイズ（初期値1024px）を1200pxにする。`luna-oms-hostinger-qa.php` の一覧は `large` だけを返すので、拡大用の `full` のURLも返し、`photo-viewer.js` で拡大時にそれを使う。
4. **楽天の書き出しに注意。** `oms/js/25-channel-export.js` の `channelPhotoNames` は `.png` `.gif` 以外を `.jpg` という名前にする。WebPで保存した写真は、名前だけ `.jpg` で中身がWebPになる。楽天へ渡す前に `r.rakuten`（または `convert.cjs --target rakuten`）で本物のJPEGを作ること。
5. WordPress側の受け取り（`luna-oms-receiver`、`luna-oms-hostinger-qa`）は WebP を受け付ける作りになっている。実際の反映は検証店で確認する。

## 確認方法

`npm test`（7項目）。

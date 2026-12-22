# Webの納品書・領収書（試作、本店の注文だけ）
注文ごとの長いリンクで開く。領収書はPDFを出すたびに回数を数え、2回目から「再発行」の判子が付く。
```
npm install
npm test      # PDFとスタッフ画面の確認には Edge を使う（なければ省略）
npm run demo  # 架空の注文で http://127.0.0.1:8074 。表示されたリンクを開く
```
## 中身
- `money.cjs` 税率ごとの合計と消費税額。明細の合計と注文の金額が合わなければ出さない
- `service.cjs` リンク・宛名・発行と修正の記録（SQLite）。`link` `issue` `setAddressee` `renew` `status` `history`、受注メール用の `withReceiptUrls`
- `page.cjs` `server.cjs` お客さんの画面、スタッフの宛名修正（`/staff`）、マイページ用API（`/api/links`）
- `pdf.cjs` HTMLをPDFに（スクリプトと通信は止める）
- `wordpress/lunaluce-receipt-link.php` Welcartの購入履歴にリンクを出す。wp-config.php に `LUNALUCE_RECEIPT_API` と `LUNALUCE_RECEIPT_TOKEN`

## つなぐ相手に必要な注文の形
`{ id, number, channel:'shop', placedAt, shipDate?, paidAt?, paymentMethod, buyer:{name}, lines:[{name,quantity,unitPrice(税込),taxRate:8|10}], shippingFee?, codFee?, discount?, total, cancelled? }`
id は Welcart の注文ID（マイページと同じ番号）。

## 仮の値（config.json）
住所・電話・登録番号／消費税の端数は切り捨て／送料と手数料は10%／カードは注文時点で入金済み扱い／宛名の初期値は注文者の名前、但し書きは「お品代」（どちらも書き換え可。`lockAddressee`・`lockNote` で固定に戻せる）／リンクの期限なし／公開先のURL

## まだないもの
本番のサーバーと秘密の値の置き場、受注とのつなぎ、OMSの画面（/staff は仮の入口）、アクセス回数の制限。

## 決まったこと（2026-12-22 本人）
敬称は「様」「御中」を選べる。代引きは店の領収書を出さず納品書だけ（例外の扱いなど細かいところは後日）。

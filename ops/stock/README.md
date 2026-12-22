# 在庫管理（試作）

本物の楽天・Yahoo!・Amazon・Welcartにはつながっていない。

```
npm test
npm run demo   # http://127.0.0.1:8077
```

- 在庫は材料で数える。商品は「1つ作るのに使う材料」の表を持つ。セットは中の商品を指定する。完成品のまま売る物は、その物を材料1つとして登録する。
- 商品番号は土台の台帳の番号（本店のSKUと同じ）。`createStock({ ledger })` を渡すと台帳にある番号だけ登録できる。楽天などのコードは対応表で足す。
- 注文: `POST /api/orders` {id, channel: shop|rakuten|yahoo|amazon, lines:[{sku, quantity}]} で取り置き。制作で使った分は `/api/use` {id, run, channel, lines:[{sku, quantity}]}（run は制作1回の番号。分けて作るならその都度）、残りを全部作ったら `/api/made`。出荷では減らさない。`/api/cancel`。作業サーバーの state.json は `applyWorkState`。
- 全店への反映: `POST /api/sync` か定期実行（config の syncMinutes）。差し替え口は `adapters = { rakuten: { setStock(sku, qty) } }`。失敗は次の回にやり直す。同じ数でも resendMinutes ごとに送り直す。
- 注文の取り込みが成功するたびに `POST /api/imported` {channel}。止まっている間は、モールの数を増やさない。
- 発注リストと売り切れは `digestLines()` を朝のまとめに足す。

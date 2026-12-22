# 在庫管理（試作）

本物の楽天・Yahoo!・Amazon・Welcartにはつながっていない。

```
npm test
npm run demo   # http://127.0.0.1:8077
```

- 在庫は材料で数える。商品は「1つ作るのに使う材料」の表を持つ。セットは中の商品を指定する。完成品のまま売る物は、その物を材料1つとして登録する。
- 商品番号は土台の台帳の番号（本店のSKUと同じ）。`createStock({ ledger })` を渡すと台帳にある番号だけ登録できる。楽天などのコードは対応表で足す。
- 注文: `POST /api/orders` {id, channel: shop|rakuten|yahoo|amazon, lines:[{sku, quantity}]} で取り置き。`/api/cancel`。
- 材料が減るのは、画面の「制作の記録」（または `/api/use` {id, run, lines:[{code: 商品番号, quantity}]}、失敗は `/api/spoil` {id, run, material, quantity, reason}）で保存したときだけ。`run` は記録1回の番号で、保存し直しは二重にならない。作業サーバーの state.json（`applyWorkState`）は工程が押されたことを覚えるだけで、数がなければ「制作数が未記録です」と出す。名入れ材料は出荷では減らさない。
- 材料の登録で「制作しない完成品・梱包箱」にしたものは、出荷確定（`../shipconfirm` → `shipped`）で出した分だけ減る。注文を受けた時点で取り置き。キャンセルは未発送の取り置きだけ外し、出した分は戻さない。食品は明細ごとに仕入れ先への発注の状態（`/api/food` {id, code, status: none|ordering|failed|unknown}）を持つ。「発注済み」は画面の「発注した」ボタンで、その取り寄せ食品を待つ明細に注文の古い順で付く（数が足りない分は「分からない」）。手で選ぶのは取り消した注文の確認だけ。仕入れ先へ発注する前の取り消しは取り置きを外す。発注が済んだ明細は取り消さない。発注中・失敗・分からないは取り置きを残してスタッフ確認。
- 全店への反映: `POST /api/sync` か定期実行（config の syncMinutes）。差し替え口は `adapters = { rakuten: { setStock(sku, qty) } }`。失敗は次の回にやり直す。同じ数でも resendMinutes ごとに送り直す。
- 注文の取り込みが成功するたびに `POST /api/imported` {channel}。止まっている間は、モールの数を増やさない。
- 発注リストと売り切れは `digestLines()` を朝のまとめに足す。

## ログインと、打ち間違いの訂正
- 画面はOMSのログインを使う（Caddy の forward_auth が付ける `X-OMS-User` / `X-OMS-Role`）。担当者の記録はログイン名。このサーバーは Caddy の後ろに置き、直接は外に出さない。
- 訂正（`/corrections`）は、基本は申請まで。確定できるのは、`config.json` の `permissions.accounts` で確定権限を付けたログイン名だけ（OMSの管理者でも、付けていなければ不可）。
- 発注した数を減らす訂正（「発注済み」の取り消し）は、申請した本人では確定できない。別の確定権限者がいなければ保留。
- できる作業はログイン名ごとに `add` / `remove` で足し引きする。権限の名前は `permissions.cjs`。変更はサーバーの再起動で反映。
  例：`"accounts": { "ログイン名": { "add": ["correction.approve.stock", "correction.approve.order"] } }`
- 元の記録は変えず、変更前・変更後・理由・申請した人・確定した人を残す。発注の訂正は画面の記録だけで、仕入れ先への発注は取り消されない。
- 訂正できるのは制作数・失敗の数・発注ボタンの数。記録の後に棚卸しで数えた材料は、棚の数を動かさない。
- `/api/use` などの `by` には、呼ぶ側がログイン名を入れる。

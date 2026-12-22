# 注文の分割（試作）
注文の明細と金額は変えず、「便」の一覧を持つ。通信も保存もしない。
```
npm test      # 外部の部品は不要
npm run demo  # 架空の注文
```
- `createPlan` / `split` / `merge` / `suggestNameLater` / `extraShippingFee` / `check` / `markExported` / `importTracking` / `progress`（split.cjs）
- どれも元の plan を書き換えず、新しい plan を返す。保存するときは `revision` で上書き事故を防ぐこと（保存は未実装）。
- 1便目の管理番号は注文番号のまま、2便目から `注文番号-2`。

## 決まったこと
代金引換の注文は分けられない（本人決定 2026-12-22）。

## 仮の値（config.json）
分けても追加送料なし／5便まで／名入れの判定は「名入れのお名前」欄／管理番号の区切りは「-」（ヤマトB2で使えるかは要確認）

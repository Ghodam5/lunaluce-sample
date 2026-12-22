# 封入物管理（10番）の試作

架空データの試作。OMS本体・受注・印刷・送り状にはつないでいない。

- テスト: `npm test`　画面の見本: DEMO_STAFF_TOKEN / DEMO_API_TOKEN を入れて `npm run demo`
- 注文を渡す: `POST /api/orders`（id, channel, purchaseCount, total, lines[{sku,name}]）
- 作業画面の工程: `GET /api/card-steps?id=注文番号`。OMSの作業カードの steps の「ship」の前に足す（作業サーバーは変更不要）。
- 発送: `POST /api/ship`（取り消しは `/api/unship`）。または作業サーバーの state.json を `applyWorkState` に読ませる。
- 朝の知らせ: 顧客対応管理の `createCases` に `digestSections: [() => store.digestLines()]`。
- 仮の値は `config.json` の `_provisional`。初めの残りの数は0なので、数えて入れるまで「少ない」と出る。

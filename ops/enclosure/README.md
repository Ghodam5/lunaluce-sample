# 封入物管理（10番）の試作

架空データの試作。OMS本体・受注・印刷・送り状にはつないでいない。

- テスト: `npm test`　画面の見本: DEMO_STAFF_TOKEN / DEMO_API_TOKEN を入れて `npm run demo`
- 注文を渡す: `POST /api/orders`（id, channel, purchaseCount, total, lines[{sku,name}]）
- 作業画面の工程: `GET /api/card-steps?id=注文番号`。OMSの作業カードの steps の「ship」の前に足す（作業サーバーは変更不要）。
- 出荷: 封入物と納品書が全部チェックされていないと発送にしない。発送にできるのは出荷確定（`../shipconfirm` の `confirm`。半券の確認が必須）だけ。チェックの確認は `/api/ship-check`、取り消しは `/api/unship`。作業画面の「出荷」は、state.json を `applyWorkState` に読ませても発送にせず残りも減らさない（「出荷を止めています」に出るだけ）。`/api/ship` は閉じた（410）。
- 出荷の取り消し: `POST /api/unship` {id, box, by} は申請だけ。承認は `POST /api/unship/decide` {id: 申請の番号, by, role, approve: true}（role が admin の、申請した本人でない人）。一覧は `GET /api/unship/requests`。承認までは発送済みのままで、残りも戻らない。画面では、注文の画面から申請し、最初の画面で承認する。
- 画面はOMSのログインを使う（Caddy の forward_auth が付ける `X-OMS-User` / `X-OMS-Role`）。このサーバーは Caddy の後ろに置き、直接は外に出さない。
- 封入物の数え直しと、新しい封入物の最初の数は、管理者の別の人が承認するまで残りが変わらない。承認では数えた時の差だけを足し引きする。導入時の一括登録だけ `saveItem(i, { opening: true })`。
- 分けた注文: `parcels`（注文の分割の便）を渡すと箱ごとの納品書になる。封入物は最初の箱だけ。
- 詰め直し: 中身が変わった箱は工程 id が変わり、チェックし直し。出荷済みの箱は固定で、変える内容は 400 で断り、正しい内容が届くまでその注文の出荷を止める。見本は `/slips?id=注文番号`。
- 納品書の金額: `buyer` と `recipient`（name, postal, address, phone）、`lines[].price`（税込の単価）、shippingFee・codFee・discount を渡す。直接届けるギフト（どれかが違う）と、情報がないときは金額なし。
- 朝の知らせ: 顧客対応管理の `createCases` に `digestSections: [() => store.digestLines()]`。
- 仮の値は `config.json` の `_provisional`。初めの残りの数は0なので、数えて入れるまで「少ない」と出る。

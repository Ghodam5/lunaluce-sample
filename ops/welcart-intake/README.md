# Hostinger検証店のWelcart受注を新OMSのMySQLへ入れる

検証店のWelcartから、新OMSのMySQL `oms` に受注を保存する。既存の試験注文00001001は手動再送できる。これ以降の新規注文はWelcart保存時に送信待ちに入り、WordPressの定期処理で送信する。失敗時は送信待ちに残り、内容が異なる再送は保留する。

新OMSの通常受注一覧では、管理者またはスタッフが既存のOMSログインを使って、取り込んだ最新100件を閲覧できる。注文単位で到着希望日と時間帯、明細ごとにSKU・数量・名入れ原文を表示する。既存注文の訂正・取消、商品マスターの対応、価格・在庫配信、製造操作はこの連携の対象外。

VPS側は既存のTraefikでHTTPSを終端し、一つのパスだけを分離した受信サービスに渡す。受信サービスは新OMSのMySQLの内部ネットワークにつながり、専用アカウントで受注・明細・到着希望日時の3表を扱う。取込にはパスが一致するPOSTと有効な連携キーを必要とする。

1. 配備先で既存のMySQLのコンテナ名とネットワーク、TraefikのHTTPSエントリーポイントを照合する。検証店で動くWelcartには、受注明細と装飾付き注文番号を読む関数が存在することを確認する。受注・明細・メタの3表はInnoDBを使う。
2. 連携専用の64桁16進値をVPSの `secrets/intake_token` に用意し、管理者が検証WordPressの「OMS受注連携の確認」から同じキーを登録する。環境設定で管理する場合は `LUNA_OMS_INTAKE_TOKEN` も使える。値をリポジトリや作業記録に書かない。
3. VPSで `bash install-first.sh` を実行する。対象の `oms` が空であることを確かめ、導入前のDBダンプを残してから連携用の3表を作る。2026-12-13に作った空の受注・明細表を使う場合は、定義を照合してから `bash install-first.sh --prepared-schema` とする。途中で失敗した場合は、作成済みのテーブルやサービスアカウントを確認してから再開する。
4. 検証店で `luna-oms-intake-qa` を有効化する。ツールの「OMS受注連携の確認」から00001001を送信する。最初の成功応答が201で再送は200になることを確かめる。
5. 新OMSのMySQLで注文と明細を以下の照合クエリで確認する。再送前後に注文・明細各1件で、WelcartのSKU・数量・名入れ原文と一致することを確認する。設定後のDBバックアップに新MySQLが入っているかも確認する。

```sql
SELECT o.display_number, o.amount, i.source_sku, i.quantity, i.unit_price,
       JSON_UNQUOTE(JSON_EXTRACT(i.options, '$."名入れのお名前"')) AS personalization
FROM orders AS o JOIN order_items AS i ON i.order_id = o.id
WHERE o.channel = 'WELCART'
  AND o.source_site = 'methodic-ivory-capybara-47.hostingersite.com'
  AND o.channel_order_id = '1001';
```

切り戻しは受信サービスを停止し検証プラグインを無効化する。受注テーブルと記録は保持する。

0.1.0からの更新では、既存 `welcart_intake` ユーザーに `oms.order_items` のSELECTを表単位で追加する。既存の受注表、DB秘密値と連携キーを保持し、受信コンテナを更新する。未ログイン時の一覧要求は403、管理者でログインした通常受注一覧では既存注文00001001が見えることを確かめてから、新規注文で試す。WordPressの定期処理がアクセスなしでも動くことが必要な場合はホスティングの定期実行を利用する。

## 到着希望日時の更新

1. OMS DBのバックアップを確認し、`oms` に `002-order-delivery.sql` を適用する。手順1で確認した既存 `welcart_intake` アカウントに `oms.welcart_order_delivery` のSELECTとINSERTを付与する。
2. 受信コンテナを更新し、通常のOMS配備で一覧を更新する。検証店の送信プラグインを0.3.0へ更新する。
3. 既に取り込み済みの検証注文は、Welcartの「OMS受注連携の確認」から再送すると到着希望日時が追加される。同じ内容で再送した場合は200となり、日時・受注・明細の行数は変わらない。保存済みの受注内容や到着希望日時に相違がある場合は409で保留する。

## Welcart受注の制作指示と送り状CSV

受信サービスを更新する前に、`oms` に `003-order-shipment.sql` を適用する。既存の連携専用アカウントには追加表だけのSELECT・INSERTを付与し、検証店の送信プラグインを0.4.0へ更新する。既に取り込み済みの検証受注は、Welcartから同じ受注を再送して配送先を補完する。通常の受注一覧の取得では配送先を返さず、管理者・スタッフによる送り状CSV作成時に選択した注文分だけを返す。

OMSの通常受注一覧で対象のWelcart受注にチェックを入れ、「選択注文の加工・送り状CSVを生成」を開く。制作指示書には全明細のSKU・数量・入力原文を表示する。送り状CSVには選択した注文の配送先と希望日時を1注文1行で出力する。配送先が未取込の注文は再送後に作り直す。CSVは配送会社側で列を割り当てて使う共通形式。

MySQL統合テストは空の `oms_intake_test_*` データベースに `001-orders.sql`、`002-order-delivery.sql`、`003-order-shipment.sql`、`004-order-state.sql`、`005-order-corrections.sql` を適用してから行う。

## 入金・取消・訂正・備考・海外の更新

順番を守る。GitHubへ画面を先に送ると、情報が未取込の注文はすべて送り状CSVが作れなくなる。

1. OMS DBのバックアップを取り、戻せることを確認する。
2. `oms` に `004-order-state.sql` を適用し、既存の `welcart_intake` アカウントに `oms.welcart_order_state` のSELECT、INSERT、UPDATEを付与する。
3. 受信コンテナを更新する。
4. 検証店の送信プラグインを0.6.0へ更新する。
5. 取り込み済みの検証注文をWelcartから再送し、状態を補う。
6. 画面(`oms/`)を反映する。

送り状CSVは、取消、内容の訂正あり、入金未確認、海外宛て、情報が未取込の注文では作れない。訂正のあった注文は、下の手順でOMS上で確認して反映する。担当者向けの面付け印刷の一覧には、この状態はまだ出ない。

## 訂正の確認と、OMSでの修正

最初に受け付けた内容は書き換えない。表示と出荷には「受け付けた内容 → 確認して反映した訂正 → OMSの修正」を重ねて使う。

- Welcartから違う内容が届くと `ord_revision.latest` に保存し、OMSの「詳細・修正」で変更前と変更後を見て反映する。
- 電話・メールなどの修正（お届け先、到着希望日時、対応メモ）は `ord_changes` に経路・担当・前後の内容を残す。名入れ・数量は従来どおり作業サーバーに保存する。
- 受け口は `PUT /welcart-intake/v1/orders` と `GET ?detail=受注ID`。管理者・スタッフのログインだけ。
- 反映する順番: DBのバックアップ → `005-order-corrections.sql` を適用し、`welcart_intake` に `ord_revision` のSELECT・INSERT・UPDATE、`ord_changes` のSELECT・INSERTを付与 → 受信コンテナを更新 → 画面(`oms/`)を反映。画面を先に反映すると「詳細・修正」が読み込めない。


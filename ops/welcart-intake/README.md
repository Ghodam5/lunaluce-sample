# Hostinger検証店のWelcart受注を新OMSのMySQLへ入れる

検証店のWelcartから、新OMSのMySQL `oms` に受注を保存する。既存の試験注文00001001は手動再送できる。これ以降の新規注文はWelcart保存時に送信待ちに入り、WordPressの定期処理で送信する。失敗時は送信待ちに残り、内容が異なる再送は保留する。

新OMSの通常受注一覧では、管理者またはスタッフが既存のOMSログインを使って、取り込んだ最新100件を閲覧できる。明細のSKU・数量・名入れ原文を注文単位で表示する。既存注文の訂正・取消、商品マスターの対応、価格・在庫配信、製造操作はこの連携の対象外。

VPS側は既存のTraefikでHTTPSを終端し、一つのパスだけを分離した受信サービスに渡す。受信サービスは新OMSのMySQLの内部ネットワークにつながり、専用アカウントで受注2表だけを扱う。初回の取込用にパスが一致するPOSTと有効な連携キーを必要とする。

1. 配備先で既存のMySQLのコンテナ名とネットワーク、TraefikのHTTPSエントリーポイントを照合する。検証店で動くWelcartには、受注明細と装飾付き注文番号を読む関数が存在することを確認する。受注・明細・メタの3表はInnoDBを使う。
2. 連携専用の64桁16進値をVPSの `secrets/intake_token` に用意し、管理者が検証WordPressの「OMS受注連携の確認」から同じキーを登録する。環境設定で管理する場合は `LUNA_OMS_INTAKE_TOKEN` も使える。値をリポジトリや作業記録に書かない。
3. VPSで `bash install-first.sh` を実行する。対象の `oms` が空であることを確かめ、導入前のDBダンプを残してから受注2表を作る。2026-12-13に作った空の2表を使う場合は、定義を照合してから `bash install-first.sh --prepared-schema` とする。途中で失敗した場合は、作成済みのテーブルやサービスアカウントを確認してから再開する。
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

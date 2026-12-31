# 受注メール（試作）
テンプレートに注文の中身を差し込み、送る前に確認して送る。受注メールと発送メールは別。発送メールは、伝票番号があり、かつ出荷を確定した便だけ。お礼メール（../stepmail）とは別の部品。
受注メールのお届け予定（`estimate.cjs`）は、根拠がそろった便だけ「○月○日頃」。そろわない便は「確認後にご案内します」、名入れの確認前は「名入れ内容の確認後にお届け予定をご案内します」で先に出し、`followup.cjs` に残す（式が危ない注文は優先の印）。スタッフが日付を入れると案内の下書き。shipdate の設定の `_provisional` に制作日数・配送日数・締切がある間は、日付を出さない。出荷の確定は `../shipconfirm`。
**本番の送信先にはつながっていない。** `mode` は `preview`（何も送らない・記録しない）か `test`（試験用の宛先だけ）。
```
npm test      # 外部の部品は不要（Node 24、../ordersplit を使う）
npm run demo  # 架空の注文の見本を表示し、out/ に .eml を作る
npm run preview  # 受注メールをまとめて確認する out/preview.html
```
## 中身
- `template.cjs` 差し込み。空でもよい項目はその行ごと消し、足りなければ出さない
- `shipments.cjs` 伝票番号 → 発送メールの元（便ごと）。合わないものは保留。1つの便に番号が2つ以上ある時も、便の `voided`（取り消した時の番号）も保留
- `outbox.cjs` `preview` → `send`（確認した内容のままのときだけ）、`runAuto`、`testSend`、`resolve`、`history`
- `ledger.cjs` Codexの伝票台帳を読み取り専用で読み、保存された便ごとの番号で `sendSaved`。`worker.cjs` が数分おき（`pollMinutes`、今は5分）に読む
- `eml.cjs` 見本を .eml にする

## つなぐ相手に必要なもの
- 注文：`{ id, number, channel:'shop', buyer:{name,email}, lines:[{id,name,quantity,options}], weddingDate?, delivery?:{date}, purchaseCount?, receiptUrl?, cancelled?, hold? }`
- 伝票番号：`{ orderId, no, control:'W<id>P<no>', tracking, recordedAt }`（recordedAt はタイムゾーン付きの ISO 形式）。分けていない注文は no=1
- 出荷の確定：`[{ orderId, no, shippedAt }]`（タイムゾーン付き）。無い便は `unconfirmed` に出て、メールは作らない
- 便：ordersplit の plan（分けていない注文は不要）
- 送る手段：`transport(mail)`。相手がはっきり断ったときは `error.definite = true`

## 仮の値（config.json・templates.json）
店名／差出人と返信先（.invalid の仮）／追跡ページ／本店の注文だけ／一部発送は便ごと／発送は自動・受付は手動／自動の開始時刻は空（空の間は自動で出ない）／読みに行く間隔5分／件名と本文すべて

## まだないもの
受注の画面とのつなぎ込み（見本の画面は ../shipconfirm の server.cjs）、本番の送信（SMTP）、受注とのつなぎ、発送後の状態を進める連絡、モール向け、名入れ確認のメール。

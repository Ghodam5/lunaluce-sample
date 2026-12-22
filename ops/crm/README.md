# 顧客管理（11番）と顧客対応管理（9番）の試作

架空データで動かす試作。本番の送信・実際の受信箱・実際の翻訳にはつないでいない。

- テスト: `npm test`
- 画面の見本: 環境変数 DEMO_STAFF_TOKEN / DEMO_ADMIN_TOKEN / DEMO_API_TOKEN（各32文字以上）を入れて `npm run demo`
- 送信: `send.cjs`。mode は preview（送らない）か test（testRecipients だけ）。実際の送信は transport(mail) を渡して差し替える。全員に送るモードはまだ無い。
- 翻訳: `translate(text, target) -> { text, detected }` を渡す。`ops/mailbridge/translator.cjs` の makeGoogleClient が同じ形。
- 取り込み: 注文は `POST /api/orders`、メール以外の問い合わせは `POST /api/messages`。MailBridge の箱は `worker.cjs`。
- 仮の値は `config.json` の `_provisional`。
- 営業日: `config.json` の calendarFile（demo では環境変数 CALENDAR_FILE）に、OMSがサーバー保存した calendar.json を指定する。無い・読めないときは土日だけを休みにして画面に出す。
- 急ぎの表示: クレームと発注元は、取り込んだ時点で全画面の上に赤い帯。返事か「アラートを確認した」で消える。
- 保管期間: `/retention`（顧客情報を見られる人のパスワード）。一覧で選んだ分だけ本文を消す。

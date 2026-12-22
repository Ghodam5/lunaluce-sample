# MailBridge（コア）

info@luna-luce.jp に届いたメールを、言語判定・個人情報の伏せ・分類・訳を経て、戻し用の住所に返すための純粋な関数群。
- 送信しない・保存しない・ネットワークに出ない（翻訳は注入する関数）。
- 翻訳に渡す前に、名前・メール・電話・郵便番号を伏せる。訳したあと元に戻す（対応表はメモリ上だけ）。
- 戻すメールの差出人は戻し用の住所。お客さんの住所を差出人にすると拒否する（なりすまし対策）。

テスト: `npm test`（外部依存なし）
実機の接続（XServerの転送、受け取り口、翻訳APIの鍵）は未実装・未確認。

## 追加：受信メールの解析と試し実行
- `parse.cjs`：生のメール（RFC 822）から差出人・件名・本文（最初のtext/plain）を読む。日本語の件名（RFC 2047）と base64・quoted-printable に対応。
- `dryrun.cjs <message.eml>`：1通を分類し、戻すメールを標準出力に出す。送らない・書かない。
  - 翻訳は環境変数 GOOGLE_TRANSLATE_API_KEY（Google Cloud Translation）か ANTHROPIC_API_KEY があるときだけ動く。両方あればGoogle。個人情報を伏せ字にした本文を外部へ送る（鍵は表示しない）。無いときは訳なしで分類だけ。
- 未実装：mailbridge@luna-luce.jp の受信箱を読む部分（IMAPの接続と認証が必要）、戻し用アドレスからの送信、SPF。

## VPSで受信箱を読む（inbox-check.cjs）
- 受信：mailbridge@luna-luce.jp の受信箱を IMAP（sv42.sixcore.ne.jp、ポート993、SSL）で読む。既読にしない・消さない・移さない・送らない（読み取り専用）。
- 実行：`node inbox-check.cjs`（件数と分類だけ表示）。`--show` を付けると戻すメールの中身も表示（お客さんの文面を含むので画面だけで見る）。
- 設定は環境変数だけ。値は会話・記録・ファイルに書かない。
  - MAILBRIDGE_IMAP_HOST=sv42.sixcore.ne.jp
  - MAILBRIDGE_IMAP_PORT=993
  - MAILBRIDGE_IMAP_USER=mailbridge@luna-luce.jp
  - MAILBRIDGE_IMAP_PASS=（Proton Passの値。ヨシさんが一度だけ入れる）
  - MAILBRIDGE_RETURN_ADDRESS=mailbridge@luna-luce.jp
  - MAILBRIDGE_KNOWN_NAMES=（伏せる名前。カンマ区切り。任意）
  - ANTHROPIC_API_KEY=（未設定のまま。翻訳は鍵が決まってから）
- 未実装・未決定：戻すメールの送信（戻し用アカウント・SPFが決まるまで止める）、定期実行。

### ヨシさんがVPSでやること（一度だけ）
1. VPSにSSHで入り、設定ファイルを作る（値はエディタで入れ、画面やチャットに貼らない）。
   ```bash
   sudo mkdir -p /opt/mailbridge && sudo touch /opt/mailbridge/mailbridge.env && sudo chmod 600 /opt/mailbridge/mailbridge.env
   sudo nano /opt/mailbridge/mailbridge.env
   ```
2. 中身は上の MAILBRIDGE_* の行。MAILBRIDGE_IMAP_PASS の行だけ、Proton Passの値を入れる。
3. 動作確認（読むだけ）：`docker run --rm --env-file /opt/mailbridge/mailbridge.env -v /opt/mailbridge/code:/app -w /app node:24-alpine sh -c "npm ci --omit=dev && node inbox-check.cjs"`
   - `/opt/mailbridge/code` には、このフォルダーの中身を置く。

## 配置の手順（ヨシさんはパスワードの1行だけ）
1. `install-on-vps.sh` を Hostinger のターミナル（VPSのブラウザー画面）に丸ごと貼って実行する。コードを `/opt/mailbridge/code` に置き、`/opt/mailbridge/mailbridge.env`（権限600、パスワードは空）を作る。既にenvがあれば上書きしない。
2. パスワードを1行入れる（Proton Passの値をコピーして貼り、Enter。画面には表示されない）。
   ```
   read -rsp "Proton Passのパスワードを貼ってEnter: " P; echo; F=/opt/mailbridge/mailbridge.env; { grep -v '^MAILBRIDGE_IMAP_PASS=' "$F"; printf 'MAILBRIDGE_IMAP_PASS=%s\n' "$P"; } > "$F.new" && mv "$F.new" "$F" && chmod 600 "$F"; unset P
   ```
3. 読むだけの確認（既読にしない・消さない・送らない）。件数と分類だけ出る。
   ```
   cd /opt/mailbridge/code && docker run --rm --env-file /opt/mailbridge/mailbridge.env -v /opt/mailbridge/code:/app -w /app node:24-alpine sh -c "npm install --omit=dev --no-audit --no-fund && node inbox-check.cjs"
   ```

## 30日より古い原文の削除（確認のあとだけ）
1. 数えるだけ（何も消えない）。候補の一覧が `/opt/mailbridge/retention/candidates.json` にできる（権限600）。
   ```
   docker run --rm --env-file /opt/mailbridge/mailbridge.env -v /opt/mailbridge/code:/app -v /opt/mailbridge/retention:/retention -e MAILBRIDGE_RETENTION_OUT=/retention/candidates.json -w /app node:24-alpine node retention.cjs
   ```
2. 候補一覧を見て、ヨシさんが確認する。確認したら、その一覧をそのまま `approved.json` としてコピーする。
   ```
   cp /opt/mailbridge/retention/candidates.json /opt/mailbridge/retention/approved.json
   ```
3. 削除（approved.json に書かれたものだけ。今の内容と一致し、まだ30日を過ぎたものだけ消す）。
   ```
   docker run --rm --env-file /opt/mailbridge/mailbridge.env -v /opt/mailbridge/code:/app -v /opt/mailbridge/retention:/retention -w /app node:24-alpine node retention.cjs --delete --approved /retention/approved.json
   ```
消した内容は、この実行結果（削除件数・除外件数）で確かめられる。消すのは INBOX と MailBridge の分類フォルダーの原文・戻し文（どちらにも原文が入っている）。

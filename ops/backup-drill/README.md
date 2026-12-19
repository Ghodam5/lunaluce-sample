# バックアップと復元の練習キット（新HP・Welcart・新OMS v2）

本番のサーバーやデータには触らず、**架空データの隔離環境**で「手動バックアップ → 別の環境へ復元 → 中身の確認」を通すための道具です。
2026-12-19 にクラウドの作業環境で全項目合格を確認し、同じ一式を林さんのPC（Windows）に保存してから戻す練習も合格しました。

## 中身

| ファイル | 役目 |
| --- | --- |
| `compose.yaml` | 隔離環境。`-p` の名前を変えて元と復元先を別々に立てる。ネットワークは internal（外へ送れない）。MySQL 8.4・MariaDB 12・WordPress 7.2（PHP 8.3）・Node 22 Alpine |
| `seed-source.sh` | 元の環境に架空データを入れる。新OMSの受注連携の3表（`seed/oms-00*.sql` は `oms-v2-dev` の `ops/welcart-intake/` の写し）と架空注文、本物の `work.js`（`oms-v2-print-presets-ops`）のAPIで印刷設定・担当・制作修正を保存、Welcartに架空の商品・写真・注文・名入れ、ブラウン版（`main` の公開用一式）を WordPress の下に置く |
| `backup.sh` | 手動バックアップ。読むだけ。下の「一式の形」を1フォルダに作る |
| `restore.sh` | 一式だけを使って空の環境に戻す。コードも一式の中の Git bundle から取り出す（GitHubを見ない）。メールと外部HTTPを止める部品を入れ、OMS連携の送信プラグインがあれば止める |
| `verify.sh` | 目録の件数と、架空注文の値で31項目を確かめる |

## 使い方（練習）

```bash
# Welcart は公式配布（downloads.wordpress.org/plugin/usc-e-shop.zip）を展開して渡す
WELCART_DIR=/path/usc-e-shop WP_JA_ZIP=/path/ja.zip SITE_REPO=/path/lunaluce-sample bash seed-source.sh
SITE_REPO=/path/lunaluce-sample bash backup.sh /path/保存先        # → 保存先/<UTC日時>_drill/
bash restore.sh /path/保存先/<UTC日時>_drill                         # → lldrill-restore
bash verify.sh  /path/保存先/<UTC日時>_drill                         # すべて合格（31項目）
```

## 一式の形

```
<UTC日時>_<名前>/
  manifest.json      … 日時・新HPのコミットと版・WordPress/Welcart/PHP/DBの版・表ごとの件数・/auth のファイル一覧
  SHA256SUMS         … 全ファイルのハッシュ（復元の最初に照合。1バイトでも違えば止まる）
  COMPLETE / FAILED  … 最後まで取れたか。途中で失敗した一式には FAILED が付き、復元に使えない
  backup-log.txt
  新HP/      lunaluce-sample.bundle（全ブランチ）・git-refs.txt・deployed-site.tar.gz（置いてある公開ファイル）
             deployed-vs-git.json（置いてあるもの と Gitの版から作った公開物 の違い＝サーバーだけの差分）
  Welcart/   wp-db.sql.gz（DB全体）・wp-content.tar.gz（uploads・テーマ・プラグイン・MU・言語）
             uploads-sha256.txt・wordpress-info.json（版・有効プラグイン・Cron）・row-counts.tsv
             secrets/wp-config.php（鍵入り。暗号化して保管）
  新OMS v2/  oms-mysql.sql.gz（MySQL oms 全体）・oms-auth-data.tar.gz（/auth：アカウント・印刷設定・担当・制作修正・作業ログ）
             row-counts.tsv・auth-files.txt・containers.txt・mounts.txt
```

## 本番に使う前に

このキットは Docker 上の練習用です。本番の取り方（VPSの実コンテナ名・Hostinger ウェブホスティングのWordPress・PCへの運び方）と未確認点は、第二の脳の
`20_Projects/Luna-Luche_HP/04_作業記録/2026-12-19_ローカルバックアップと復元の練習/作業記録.md` にまとめています。本番で実行するときは、対象と範囲を林さんに確認してからにします。

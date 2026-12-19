#!/usr/bin/env bash
# バックアップ一式だけを使って、空の隔離環境（初期値 lldrill-restore）に戻す。
# 元の環境・本番には一切つながない。コードもバックアップの中の Git bundle から取り出す（GitHubを見ない）。
#
#   bash restore.sh <バックアップ一式のフォルダ>
set -euo pipefail
SET=${1:?バックアップ一式のフォルダ}
HERE=$(cd "$(dirname "$0")" && pwd)
P=${RESTORE_PROJECT:-lldrill-restore}
WORK=${DRILL_WORK:-/tmp/lldrill}/restore-$P; rm -rf "$WORK"; mkdir -p "$WORK"
step() { echo "[$(date -u +%H:%M:%S)] $*"; }

step '0. 一式が最後まで取れているか・壊れていないか（COMPLETE と SHA256SUMS）'
[ -f "$SET/COMPLETE" ] && [ ! -f "$SET/FAILED" ] || { echo '完了していない一式です'; exit 1; }
(cd "$SET" && sha256sum --quiet -c SHA256SUMS)

step '1. コードをバックアップの Git bundle から取り出す（新OMSの作業用サーバーと新HPの版）'
git clone -q "$SET/新HP/lunaluce-sample.bundle" "$WORK/repo"
OPS=$(node -p 'require(process.argv[1]).omsV2.opsRef.split("=")[1]' "$SET/manifest.json")
SITE_COMMIT=$(node -p 'require(process.argv[1]).newHP.gitCommit' "$SET/manifest.json")
git -C "$WORK/repo" show "$OPS:ops/vps/oms-app/work.js" > "$WORK/work.js"
export OMS_WORK_JS="$WORK/work.js"
DC="docker compose -f $HERE/compose.yaml -p $P"
W="$DC run --rm -T wpcli wp"
$DC down -v >/dev/null 2>&1 || true

step '2. 新OMS v2: 空のMySQLへ戻し、/auth ボリュームを戻してから画面サーバーを起動'
$DC up -d --wait oms-db
gunzip -c "$SET/新OMS v2/oms-mysql.sql.gz" | docker exec -i $P-oms-db-1 sh -c 'exec mysql -uroot -p"$MYSQL_ROOT_PASSWORD"'
$DC create oms-app >/dev/null 2>&1
docker run --rm -i -v ${P}_oms-auth-data:/auth node:22-alpine sh -c 'tar -xzf - -C /auth' < "$SET/新OMS v2/oms-auth-data.tar.gz"
$DC up -d oms-app

step '3. Welcart: 空のWordPressにDBと wp-content を戻す（wp-config は復元先の値で作る）'
$DC up -d --wait wp-db wp
for i in $(seq 60); do docker exec $P-wp-1 test -f /var/www/html/wp-config.php && break; sleep 1; done
gunzip -c "$SET/Welcart/wp-db.sql.gz" | docker exec -i $P-wp-db-1 sh -c 'exec mariadb -uroot -p"$MARIADB_ROOT_PASSWORD"'
docker exec $P-wp-1 rm -rf /var/www/html/wp-content
docker exec -i $P-wp-1 tar -C /var/www/html -xzf - < "$SET/Welcart/wp-content.tar.gz"
# 復元先から外へ送らない：メールとHTTP送信を止める部品（ネットワークも internal で外に出られない）
docker exec -i $P-wp-1 sh -c 'mkdir -p /var/www/html/wp-content/mu-plugins && cat > /var/www/html/wp-content/mu-plugins/zz-restore-isolation.php' <<'PHP'
<?php
/* 復元テスト専用：メール・外部HTTP（決済・OMS連携を含む）を送らない */
add_filter('pre_wp_mail', '__return_false', 1);
add_filter('pre_http_request', function ($pre, $args, $url) { return new WP_Error('restore_isolated', '復元テスト環境では外部送信しません: ' . $url); }, 1, 3);
PHP
docker exec $P-wp-1 chown -R www-data:www-data /var/www/html/wp-content
# 受注をOMSへ送る部品があれば止める（再送で本番OMSへ二重に入らないように）
for pl in $($W plugin list --status=active --field=name 2>/dev/null | grep -E 'luna-oms|oms-intake|oms-link' || true); do $W plugin deactivate "$pl"; done
# 別の住所で開くときは: $W search-replace '元のURL' '復元先のURL' --all-tables

step '4. 新HP: 置いてあった公開ファイルを戻し、bundle の版から作った公開物と突き合わせる'
docker exec $P-wp-1 sh -c 'rm -rf /var/www/html/renewal-demo && mkdir -p /var/www/html/renewal-demo'
docker exec -i $P-wp-1 tar -C /var/www/html/renewal-demo -xzf - < "$SET/新HP/deployed-site.tar.gz"
docker exec $P-wp-1 chown -R www-data:www-data /var/www/html/renewal-demo
git -C "$WORK/repo" checkout -q "$SITE_COMMIT"
(cd "$WORK/repo" && node tools/build-release.cjs >/dev/null && cd release && find . -type f -exec sha256sum {} + | sort -k2) > "$WORK/rebuilt-release-sha256.txt"
if diff -q "$WORK/rebuilt-release-sha256.txt" "$SET/新HP/git-release-sha256.txt" >/dev/null; then
  echo '   bundle の版から作り直した公開物は、バックアップ時と全ファイル一致'
else echo '   ※ 作り直した公開物がバックアップ時と違います'; exit 1; fi
echo "$P" > "$WORK/project.txt"
step "復元が終わりました（$P）。続けて verify.sh で中身を確かめます"

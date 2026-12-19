#!/usr/bin/env bash
# 手動バックアップ：新OMS v2・Welcart(WordPress)・新HP(ブラウン版) を「同じ日時の一式」として1つのフォルダに取る。
# 読むだけ（mysqldump / tar / git bundle）。DB・ファイル・コンテナは変更しない。
#
#   bash backup.sh <保存先フォルダ> [名前]
#
# どのコンテナを読むかは環境変数で指定する（練習の初期値は lldrill-src）。
#   OMS_DB / OMS_APP …… 新OMSのMySQLと画面サーバー（本番の記録上は oms-v2-db-1 / oms-v2-app-1）
#   WP_DB / WP ……… WordPressのDBとWordPress本体（Docker上のとき）
#   SITE_REPO ………… lunaluce-sample の clone（Gitの履歴をまるごと bundle にする）
#   SITE_DIR ………… WordPress の下に置いたブラウン版の場所（初期値 /var/www/html/renewal-demo）
# パスワードはコンテナの中の環境変数で使うので、このスクリプトにも出力にも書かない。
set -euo pipefail
DEST=${1:?保存先フォルダを指定してください}
LABEL=${2:-drill}
P=${SRC_PROJECT:-lldrill-src}
OMS_DB=${OMS_DB:-$P-oms-db-1}; OMS_APP=${OMS_APP:-$P-oms-app-1}
WP_DB=${WP_DB:-$P-wp-db-1}; WP=${WP:-$P-wp-1}
SITE_REPO=${SITE_REPO:?lunaluce-sample の clone}; SITE_DIR=${SITE_DIR:-/var/www/html/renewal-demo}
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
OUT="$DEST/${STAMP}_$LABEL"
H="$OUT/新HP"; WC="$OUT/Welcart"; OMS="$OUT/新OMS v2"
mkdir -p "$H" "$WC/secrets" "$OMS"
LOG="$OUT/backup-log.txt"
step() { echo "[$(date -u +%H:%M:%S)] $*" | tee -a "$LOG"; }
trap 'echo "[$(date -u +%H:%M:%S)] 失敗: $BASH_COMMAND（この一式は使わない）" | tee -a "$LOG"; touch "$OUT/FAILED"' ERR

# ---------- 新OMS v2 ----------
step '新OMS v2: MySQL oms をまるごと（1トランザクションで整合を取る）'
docker exec "$OMS_DB" sh -c 'exec mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --routines --triggers --events --hex-blob --set-gtid-purged=OFF --default-character-set=utf8mb4 --databases oms 2>/dev/null' | gzip -9 > "$OMS/oms-mysql.sql.gz"
docker exec "$OMS_DB" sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N oms -e "SELECT VERSION()" 2>/dev/null' > "$OMS/mysql-version.txt"
docker exec "$OMS_DB" sh -c 'for t in $(mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N oms -e "SHOW TABLES" 2>/dev/null); do printf "%s\t" "$t"; mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N oms -e "SELECT COUNT(*) FROM \`$t\`" 2>/dev/null; done' > "$OMS/row-counts.tsv"
step '新OMS v2: 認証・作業データのボリューム（/auth：アカウント・印刷設定・担当・制作修正・作業ログ）'
docker exec "$OMS_APP" tar -C /auth -czf - . > "$OMS/oms-auth-data.tar.gz"
tar -tzf "$OMS/oms-auth-data.tar.gz" | sort > "$OMS/auth-files.txt"
docker inspect --format '{{.Name}} {{.Config.Image}} {{.Image}}' "$OMS_DB" "$OMS_APP" > "$OMS/containers.txt"
docker inspect --format '{{range .Mounts}}{{.Name}} -> {{.Destination}}{{println}}{{end}}' "$OMS_APP" > "$OMS/mounts.txt"

# ---------- Welcart / WordPress ----------
step 'Welcart: WordPressのDBをまるごと（注文・明細・名入れ・商品・会員・在庫・設定）'
docker exec "$WP_DB" sh -c 'exec mariadb-dump -uroot -p"$MARIADB_ROOT_PASSWORD" --single-transaction --routines --triggers --events --hex-blob --default-character-set=utf8mb4 --databases "$MARIADB_DATABASE"' | gzip -9 > "$WC/wp-db.sql.gz"
docker exec "$WP_DB" sh -c 'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" -N -e "SELECT VERSION()"' > "$WC/db-version.txt"
docker exec "$WP_DB" sh -c 'for t in $(mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" -N "$MARIADB_DATABASE" -e "SHOW TABLES"); do printf "%s\t" "$t"; mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" -N "$MARIADB_DATABASE" -e "SELECT COUNT(*) FROM \`$t\`"; done' > "$WC/row-counts.tsv"
step 'Welcart: wp-content（uploads・テーマ・プラグイン・MUプラグイン・言語）'
docker exec "$WP" tar -C /var/www/html -czf - wp-content > "$WC/wp-content.tar.gz"
tar -tzf "$WC/wp-content.tar.gz" | grep -c '^wp-content/uploads/.*\.\(jpe\?g\|png\|webp\|gif\)$' > "$WC/uploads-image-count.txt" || true
docker exec "$WP" sh -c 'cd /var/www/html/wp-content/uploads 2>/dev/null && find . -type f -exec sha256sum {} + | sort -k2' > "$WC/uploads-sha256.txt"
docker exec "$WP" cat /var/www/html/wp-config.php > "$WC/secrets/wp-config.php"   # 鍵・DBパスワード入り：暗号化して保管
docker exec "$WP" php -r 'define("SHORTINIT",false);define("WP_USE_THEMES",false);require "/var/www/html/wp-load.php";
  require_once ABSPATH."wp-admin/includes/plugin.php";
  echo json_encode(["wordpress"=>get_bloginfo("version"),"php"=>PHP_VERSION,"siteurl"=>get_option("siteurl"),
   "active_plugins"=>array_map(fn($f)=>["file"=>$f,"version"=>get_plugin_data(WP_PLUGIN_DIR."/".$f,false,false)["Version"]],get_option("active_plugins")),
   "mu_plugins"=>array_keys(get_mu_plugins()),"theme"=>get_stylesheet(),
   "disable_wp_cron"=>defined("DISABLE_WP_CRON")&&DISABLE_WP_CRON,"cron"=>_get_cron_array()],JSON_UNESCAPED_UNICODE|JSON_PRETTY_PRINT);' > "$WC/wordpress-info.json"

# ---------- 新HP（ブラウン版） ----------
step '新HP: Gitの履歴をまるごと（全ブランチ）と、いま置いてある公開ファイル'
git -C "$SITE_REPO" bundle create "$H/lunaluce-sample.bundle" --all 2>/dev/null
SITE_COMMIT=$(git -C "$SITE_REPO" rev-parse HEAD)
git -C "$SITE_REPO" for-each-ref --format='%(refname) %(objectname)' refs/heads refs/remotes > "$H/git-refs.txt"
docker exec "$WP" tar -C "$SITE_DIR" -czf - . > "$H/deployed-site.tar.gz"
docker exec "$WP" sh -c "cd '$SITE_DIR' && find . -type f -exec sha256sum {} + | sort -k2" > "$H/deployed-sha256.txt"
# Gitの版から作った公開物と、置いてあるものを突き合わせる（サーバーだけにある差分を記録）
TMPB=$(mktemp -d); git -C "$SITE_REPO" worktree add -q --detach "$TMPB/w" "$SITE_COMMIT"
(cd "$TMPB/w" && node tools/build-release.cjs >/dev/null && cd release && find . -type f -exec sha256sum {} + | sort -k2) > "$H/git-release-sha256.txt"
git -C "$SITE_REPO" worktree remove --force "$TMPB/w"; rm -rf "$TMPB"
node -e '
const fs=require("fs"); const rd=f=>new Map(fs.readFileSync(f,"utf8").trim().split("\n").filter(Boolean).map(l=>{const[h,...p]=l.split("  ");return[p.join("  "),h]}));
const d=rd(process.argv[1]), g=rd(process.argv[2]); const out={onlyOnServer:[],onlyInGit:[],different:[]};
for(const[f,h]of d){ if(!g.has(f)) out.onlyOnServer.push(f); else if(g.get(f)!==h) out.different.push(f); }
for(const f of g.keys()) if(!d.has(f)) out.onlyInGit.push(f);
fs.writeFileSync(process.argv[3], JSON.stringify(out,null,1));' "$H/deployed-sha256.txt" "$H/git-release-sha256.txt" "$H/deployed-vs-git.json"

# ---------- 目録 ----------
step '目録（manifest.json）とハッシュ（SHA256SUMS）'
node -e '
const fs=require("fs"),path=require("path"); const [out,stamp,label,commit,omsRef]=process.argv.slice(1);
const tsv=f=>Object.fromEntries(fs.readFileSync(f,"utf8").trim().split("\n").filter(Boolean).map(l=>{const[a,b]=l.split("\t");return[a,Number(b)]}));
const v=JSON.parse(fs.readFileSync(path.join(out,"Welcart/wordpress-info.json"),"utf8")); delete v.cron;
fs.writeFileSync(path.join(out,"manifest.json"), JSON.stringify({
  takenAtUtc: stamp, label, note: "同じ日時の一式。DBはトランザクション内で整合、ファイルは直後に取得（数秒の差あり）",
  newHP: { gitCommit: commit, version: JSON.parse(fs.readFileSync(path.join(process.env.SITE_REPO,"site-src/version.json"),"utf8")).version,
           deployedVsGit: JSON.parse(fs.readFileSync(path.join(out,"新HP/deployed-vs-git.json"),"utf8")) },
  welcart: { ...v, db: fs.readFileSync(path.join(out,"Welcart/db-version.txt"),"utf8").trim(), rows: tsv(path.join(out,"Welcart/row-counts.tsv")) },
  omsV2: { mysql: fs.readFileSync(path.join(out,"新OMS v2/mysql-version.txt"),"utf8").trim(), opsRef: omsRef,
           rows: tsv(path.join(out,"新OMS v2/row-counts.tsv")),
           authFiles: fs.readFileSync(path.join(out,"新OMS v2/auth-files.txt"),"utf8").trim().split("\n") }
}, null, 1));' "$OUT" "$STAMP" "$LABEL" "$SITE_COMMIT" "${OMS_OPS_REF:-origin/oms-v2-print-presets-ops}=$(git -C "$SITE_REPO" rev-parse "${OMS_OPS_REF:-origin/oms-v2-print-presets-ops}" 2>/dev/null || echo 不明)"
(cd "$OUT" && find . -type f ! -name SHA256SUMS ! -name backup-log.txt -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS)
step "完了: $OUT"
touch "$OUT/COMPLETE"
echo "$OUT"

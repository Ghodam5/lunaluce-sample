#!/usr/bin/env bash
# 復元先（初期値 lldrill-restore）を、バックアップの目録と架空注文の期待値で確かめる。
#   bash verify.sh <バックアップ一式のフォルダ>
# 結果は 合格/不合格 の一覧で表示し、1つでも不合格なら終了コード1。
set -uo pipefail
SET=${1:?バックアップ一式のフォルダ}
HERE=$(cd "$(dirname "$0")" && pwd)
P=${RESTORE_PROJECT:-lldrill-restore}
WORK=${DRILL_WORK:-/tmp/lldrill}/restore-$P
export OMS_WORK_JS="$WORK/work.js"
DC="docker compose -f $HERE/compose.yaml -p $P"
W="$DC run --rm -T wpcli wp"
FAIL=0; RESULTS="$WORK/verify-results.tsv"; : > "$RESULTS"
check() { # 名前 期待 実際
  if [ "$2" = "$3" ]; then r=合格; else r=不合格; FAIL=1; fi
  printf '%s\t%s\t期待=%s\t実際=%s\n' "$r" "$1" "$2" "$3" | tee -a "$RESULTS"
}
mysqlq() { docker exec $P-oms-db-1 sh -c "mysql -uroot -p\"\$MYSQL_ROOT_PASSWORD\" -N -r oms -e \"$1\" 2>/dev/null"; }

echo '--- 件数（目録と同じか）'
for t in $(node -p 'Object.keys(require(process.argv[1]).omsV2.rows).join(" ")' "$SET/manifest.json"); do
  check "新OMS 表 $t の件数" "$(node -p "require(process.argv[1]).omsV2.rows['$t']" "$SET/manifest.json")" "$(mysqlq "SELECT COUNT(*) FROM \\\`$t\\\`")"
done
# wp_options は復元後にWordPressが一時データ(transient)を書くので件数比較から外し、店の設定は下で中身を見る
for t in wp_posts wp_postmeta wp_usces_order wp_usces_order_meta wp_usces_ordercart wp_usces_ordercart_meta wp_usces_item wp_usces_skus; do
  check "Welcart 表 $t の件数" "$(node -p "require(process.argv[1]).welcart.rows['$t']" "$SET/manifest.json")" "$($W db query "SELECT COUNT(*) FROM $t" --skip-column-names 2>/dev/null | tr -d '\r')"
done

echo '--- 新OMS v2: 受注明細・数量・名入れ・金額・到着希望（MySQL）'
check '新OMS 注文番号と総額' '00009001 20260.00' "$(mysqlq "SELECT display_number, amount FROM orders WHERE channel_order_id='9001'" | tr '\t' ' ')"
check '新OMS 明細1 SKU・数量・単価' 'DRILL-BEAR-PK 2 9800.00' "$(mysqlq "SELECT i.source_sku,i.quantity,i.unit_price FROM orders o JOIN order_items i ON i.order_id=o.id WHERE o.channel_order_id='9001' AND i.source_line_id='1'" | tr '\t' ' ')"
check '新OMS 名入れ原文（改行含む）' '山田 花子\nHanako' "$(mysqlq "SELECT JSON_EXTRACT(i.options,'\$.\\\"名入れのお名前\\\"') FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.channel_order_id='9001' AND i.source_line_id='1'" | sed 's/^"//;s/"$//')"
check '新OMS 到着希望日時' '2026-12-27 16時〜18時' "$(mysqlq "SELECT d.requested_date,d.requested_time FROM welcart_order_delivery d JOIN orders o ON o.id=d.order_id WHERE o.channel_order_id='9001'" | tr '\t' ' ')"

echo '--- 新OMS v2: 担当・制作修正・印刷設定（復元した /auth を本物の work.js で読む）'
docker exec -i $P-oms-app-1 node - > "$WORK/oms-work-read.json" <<'JS'
const get = async (path, role, user) => (await fetch('http://127.0.0.1:8071/work-api' + path, { headers: { 'x-oms-user': user, 'x-oms-role': role } })).json();
(async () => {
  for (let i = 0; i < 30; i++) { try { await fetch('http://127.0.0.1:8071/work-api/me'); break; } catch { await new Promise(r => setTimeout(r, 500)); } }
  const worker = await get('/print-assignments', 'worker', 'drill-worker');
  const team = await get('/print-presets?scope=team', 'worker', 'drill-worker');
  const mine = await get('/print-presets?format=named', 'admin', 'drill-admin');
  const admin = await get('/print-assignments?orders=9001', 'admin', 'drill-admin');
  console.log(JSON.stringify({ worker, team, mine, admin }));
})();
JS
J="$WORK/oms-work-read.json"
check '作業員に見える担当注文' '9001' "$(node -p 'require(process.argv[1]).worker.orders.map(o=>o.number).join(",")' "$J")"
check '作業員の印刷内容（管理者の修正後の名入れ）' '山田 花子\nHANAKO x2' "$(node -p 'const l=require(process.argv[1]).worker.orders[0].lines[0]; JSON.stringify(l.parts[0].text).slice(1,-1)+" x"+l.quantity' "$J")"
check '担当者（管理者の画面）' 'drill-worker' "$(node -p 'require(process.argv[1]).admin.assignments[0].worker' "$J")"
check '共通の印刷設定（シール）' '共通・A4ミニシール40面 A4 4x10' "$(node -p 'const s=require(process.argv[1]).team.presets.seal[0]; s.name+" "+s.settings.paper+" "+s.settings.values.cols+"x"+s.settings.values.rows' "$J")"
check '個人の印刷設定（カード）' '自分用・A5カード2面 Noto Serif JP' "$(node -p 'const s=require(process.argv[1]).mine.presets.card[0]; s.name+" "+s.settings.family' "$J")"

echo '--- Welcart: 注文番号・明細・名入れ（Welcartの関数で読む）・設定・商品写真'
WJ=$($W eval '
$o = $GLOBALS["usces"]->get_order_data(1000);
$cart = usces_get_ordercartdata(1000); $c = $cart[0];
$u = get_option("usces");
global $wpdb; $post = get_post($wpdb->get_var("SELECT ID FROM {$wpdb->posts} WHERE post_mime_type=\"item\" AND post_status=\"publish\" ORDER BY ID LIMIT 1"));
$thumb = get_post_thumbnail_id($post->ID); $file = get_attached_file($thumb);
echo json_encode(["dec"=>usces_get_deco_order_id(1000),"total"=>$o["order_item_total_price"] ?? null,
 "sku"=>$c["sku_code"],"qty"=>$c["quantity"],"name"=>usces_get_ordercart_meta_value("option",$c["cart_id"],"名入れのお名前"),
 "company"=>$u["company_name"] ?? null,"itemCode"=>$GLOBALS["usces"]->getItemCode($post->ID),
 "imageFile"=>str_replace(wp_upload_dir()["basedir"]."/","",$file),"imageUrl"=>wp_get_attachment_url($thumb),"imageSha"=>hash_file("sha256",$file)], JSON_UNESCAPED_UNICODE);' 2>/dev/null | tail -1)
echo "$WJ" > "$WORK/welcart-read.json"
WR="$WORK/welcart-read.json"
check 'Welcart 注文番号（表示用）' '00009001' "$(node -p 'require(process.argv[1]).dec' "$WR")"
check 'Welcart 明細 SKU・数量' 'DRILL-BEAR-PK 2' "$(node -p 'const j=require(process.argv[1]); j.sku+" "+j.qty' "$WR")"
check 'Welcart 名入れ（改行含む）' '山田 花子\nHanako' "$(node -p 'JSON.stringify(require(process.argv[1]).name).slice(1,-1)' "$WR")"
check 'Welcart 店の設定（会社名）' '架空商店（復元練習）' "$(node -p 'require(process.argv[1]).company' "$WR")"
check 'Welcart 商品コード' 'DRILL-BEAR' "$(node -p 'require(process.argv[1]).itemCode' "$WR")"
check 'Welcart 商品写真がバックアップ時と同じ' "$(awk -v f="./$(node -p 'require(process.argv[1]).imageFile' "$WR")" '$2==f{print $1}' "$SET/Welcart/uploads-sha256.txt")" "$(node -p 'require(process.argv[1]).imageSha' "$WR")"
IMGURL=$(node -p 'require(process.argv[1]).imageUrl' "$WR")
check 'Welcart 商品写真がWebで開ける（HTTP）' '200 image/jpeg' "$(docker run --rm --network ${P}_drill curlimages/curl:latest -s -o /dev/null -w '%{http_code} %{content_type}' "$IMGURL" 2>/dev/null)"

echo '--- 新HP（ブラウン版）: 置いてあったファイルと商品画像'
check '新HP 公開ファイルがバックアップ時と同じ' "$(sha256sum < "$SET/新HP/deployed-sha256.txt" | cut -d' ' -f1)" "$(docker exec $P-wp-1 sh -c 'cd /var/www/html/renewal-demo && find . -type f -exec sha256sum {} + | sort -k2' | sha256sum | cut -d' ' -f1)"
check '新HP サーバーだけにあった差分も戻った' 'yes' "$(docker exec $P-wp-1 test -f /var/www/html/renewal-demo/drill-server-only.html && echo yes)"
check '新HP 商品ページがWebで開ける' '200' "$(docker run --rm --network ${P}_drill curlimages/curl:latest -s -o /dev/null -w '%{http_code}' http://wp/renewal-demo/item.html 2>/dev/null)"

echo
if [ $FAIL = 0 ]; then echo "すべて合格（$(wc -l < "$RESULTS")項目）"; else echo "不合格があります（$RESULTS）"; fi
exit $FAIL

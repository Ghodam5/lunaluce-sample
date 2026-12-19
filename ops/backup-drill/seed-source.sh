#!/usr/bin/env bash
# 元の環境（lldrill-src）を立てて、架空データを入れる。本番のデータは使わない。
# 必要: docker（compose）・node 22・git・php(gd)。Welcart の zip を展開したフォルダを WELCART_DIR に。
#   WELCART_DIR=/path/usc-e-shop WP_JA_ZIP=/path/ja.zip SITE_REPO=/path/lunaluce-sample bash seed-source.sh
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
P=${SRC_PROJECT:-lldrill-src}
: "${WELCART_DIR:?Welcart(usc-e-shop)を展開したフォルダ}" "${SITE_REPO:?lunaluce-sample の clone}"
WORK=${DRILL_WORK:-/tmp/lldrill}; mkdir -p "$WORK"
# 新OMSの作業用サーバー(work.js)は oms-v2-print-presets-ops の版を使う（本番の構成と同じ部品）
OMS_OPS_REF=${OMS_OPS_REF:-origin/oms-v2-print-presets-ops}
git -C "$SITE_REPO" show "$OMS_OPS_REF:ops/vps/oms-app/work.js" > "$WORK/work.js"
export OMS_WORK_JS="$WORK/work.js"
DC="docker compose -f $HERE/compose.yaml -p $P"
W="$DC run --rm -T wpcli wp"

$DC up -d --wait oms-db wp-db wp oms-app
for i in $(seq 60); do docker exec $P-wp-1 test -f /var/www/html/wp-config.php && break; sleep 1; done

echo '--- 新OMS: 受注連携の3表（welcart-intake の 001〜003）と架空注文'
for f in "$HERE"/seed/oms-00*.sql; do docker exec -i $P-oms-db-1 mysql -uroot -pdrill-only-root oms < "$f"; done
docker exec -i $P-oms-db-1 mysql -uroot -pdrill-only-root oms <<'SQL'
INSERT INTO orders (channel, source_site, channel_order_id, display_number, placed_at_utc, currency, amount, source_hash)
VALUES ('WELCART','drill.invalid','9001','00009001','2026-12-19 01:23:45','JPY',20260.00, UNHEX(SHA2('drill-9001',256)));
SET @o = LAST_INSERT_ID();
INSERT INTO order_items VALUES
 (@o,'1','901','DRILL-BEAR','DRILL-BEAR-PK','架空ぬいぐるみ（ピンク）',2,9800.00,
  JSON_OBJECT('名入れのお名前', '山田 花子\nHanako', '刺繍の色', 'ゴールド', '受付版', 'drill-v1')),
 (@o,'2','902','DRILL-CARD','DRILL-CARD','架空メッセージカード',1,660.00, JSON_OBJECT());
INSERT INTO welcart_order_delivery VALUES (@o,'2026-12-27','16時〜18時');
INSERT INTO welcart_order_shipment VALUES (@o, JSON_OBJECT('name','架空 太郎','zip','000-0000','address','架空県架空市1-2-3','tel','000-0000-0000'));
SQL

echo '--- 新OMS: アカウント（架空）と印刷設定・担当・制作修正（本物の work.js のAPIで保存）'
docker exec -i $P-oms-app-1 node - <<'JS'
const fs = require('fs'), crypto = require('crypto');
const hash = p => { const s = crypto.randomBytes(16); return 'scrypt$' + s.toString('base64') + '$' + crypto.scryptSync(p, s, 64, { N: 16384, r: 8, p: 1 }).toString('base64'); };
const now = '2026-12-19T00:00:00.000Z';
fs.mkdirSync('/auth', { recursive: true });
fs.writeFileSync('/auth/auth.json', JSON.stringify({ users: [
  { name: 'drill-admin', display: '練習管理者', role: 'admin', owner: true, active: true, createdAt: now, createdBy: '練習', hash: hash('drill-only-pass') },
  { name: 'drill-worker', display: '練習作業員', role: 'worker', active: true, createdAt: now, createdBy: 'drill-admin', hash: hash('drill-only-pass') }
], sessions: {}, invites: [], resets: [], requests: [], log: [] }), { mode: 0o600 });
JS
docker restart $P-oms-app-1 >/dev/null; sleep 2
docker exec -i $P-oms-app-1 node - <<'JS'
const call = async (path, role, user, body) => {
  const r = await fetch('http://127.0.0.1:8071/work-api' + path, { method: body ? 'POST' : 'GET',
    headers: { 'x-oms-user': user, 'x-oms-role': role, 'x-forwarded-host': 'oms.drill', origin: 'https://oms.drill', 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined });
  const j = await r.json(); if (!j.ok) throw Error(path + ' ' + r.status + ' ' + JSON.stringify(j)); return j;
};
const seal = { paper: 'A4', family: 'Yu Mincho', field: 'name', copies: 'quantity', heading: '',
  values: { cols: 4, rows: 10, width: 48, height: 25, left: 9, top: 10, gapX: 2, gapY: 2.5, size: 12 } };
const card = { paper: 'A5', family: 'Noto Serif JP', field: 'combined', copies: 'line', heading: 'Thank you',
  values: { cols: 1, rows: 2, width: 120, height: 90, left: 14, top: 10, gapX: 0, gapY: 5, size: 14 } };
(async () => {
  await call('/print-presets?scope=team', 'admin', 'drill-admin', { kind: 'seal', id: '11111111-1111-4111-8111-111111111111', name: '共通・A4ミニシール40面', revision: null, settings: seal });
  await call('/print-presets?format=named', 'admin', 'drill-admin', { kind: 'card', id: '22222222-2222-4222-8222-222222222222', name: '自分用・A5カード2面', revision: null, settings: card });
  const order = { number: '9001', lineIds: ['L1', 'L2'], lines: [
    { quantity: 2, parts: [{ kind: 'name', text: '山田 花子\nHanako' }] },
    { quantity: 1, parts: [{ kind: 'message', text: 'ありがとう' }] }] };
  await call('/print-assignments', 'admin', 'drill-admin', { action: 'assign', worker: 'drill-worker', expected: [{ number: '9001', revision: null }], orders: [order] });
  await call('/print-order-edits', 'admin', 'drill-admin', { number: '9001', action: 'save', version: 0, changed: ['L1'],
    lines: [{ id: 'L1', quantity: 2, parts: [{ kind: 'name', text: '山田 花子\nHANAKO' }] }, { id: 'L2', quantity: 1, parts: [{ kind: 'message', text: 'ありがとう' }] }] });
  console.log('OMS作業データを保存しました');
})().catch(e => { console.error(e.message); process.exit(1); });
JS

echo '--- WordPress 7.2＋Welcart（架空の店）'
docker cp "$WELCART_DIR" $P-wp-1:/var/www/html/wp-content/plugins/usc-e-shop
if [ -n "${WP_JA_ZIP:-}" ]; then
  docker cp "$WP_JA_ZIP" $P-wp-1:/tmp/ja.zip
  docker exec $P-wp-1 php -r '$z=new ZipArchive;$z->open("/tmp/ja.zip");@mkdir("/var/www/html/wp-content/languages");$z->extractTo("/var/www/html/wp-content/languages");'
fi
docker exec $P-wp-1 chown -R www-data:www-data /var/www/html/wp-content
$W core is-installed 2>/dev/null || $W core install --url=http://wp --title='LunaLuce 復元練習（架空）' \
  --admin_user=drill-admin --admin_password=drill-only-pass --admin_email=drill@example.invalid --skip-email
$W option update WPLANG ja
$W plugin activate usc-e-shop
# 架空の商品写真（毎回同じ画素にならないよう日時を入れる → 復元後にハッシュで同一か確かめる）
php -r '$i=imagecreatetruecolor(800,800);imagefill($i,0,0,imagecolorallocate($i,232,200,205));imagestring($i,5,300,390,"DRILL-BEAR ".date("c"),imagecolorallocate($i,90,60,40));imagejpeg($i,$argv[1],90);' "$WORK/DRILL-BEAR.jpg"
docker exec $P-wp-1 mkdir -p /var/www/html/wp-content/drill-in
docker cp "$WORK/DRILL-BEAR.jpg" $P-wp-1:/var/www/html/wp-content/drill-in/DRILL-BEAR.jpg
docker exec $P-wp-1 chown -R www-data:www-data /var/www/html/wp-content/drill-in
$W eval '
global $wpdb; $p = $wpdb->prefix;
$id = wp_insert_post(["post_title"=>"架空ぬいぐるみ（ピンク）","post_status"=>"publish","post_type"=>"post","post_mime_type"=>"item","post_content"=>"復元練習用の架空商品"]);
$wpdb->insert("{$p}usces_item", ["post_id"=>$id,"itemCode"=>"DRILL-BEAR","itemName"=>"架空ぬいぐるみ（ピンク）","itemOrderAcceptable"=>0,"itemShipping"=>0,"main_price"=>9800]);
$wpdb->insert("{$p}usces_skus", ["post_id"=>$id,"code"=>"DRILL-BEAR-PK","name"=>"ピンク","cprice"=>0,"price"=>9800,"unit"=>"個","stocknum"=>"9","stock"=>0,"gp"=>0,"sort"=>0]);
require_once ABSPATH."wp-admin/includes/image.php"; require_once ABSPATH."wp-admin/includes/file.php"; require_once ABSPATH."wp-admin/includes/media.php";
$f = ["name"=>"DRILL-BEAR.jpg","tmp_name"=>WP_CONTENT_DIR."/drill-in/DRILL-BEAR.jpg"];
$att = media_handle_sideload($f, $id, "DRILL-BEAR"); if (is_wp_error($att)) { echo $att->get_error_message(); exit(1); }
set_post_thumbnail($id, $att);
$wpdb->insert("{$p}usces_order", ["order_email"=>"drill@example.invalid","order_name1"=>"架空","order_name2"=>"太郎","order_pref"=>"架空県","order_address1"=>"架空市1-2-3","order_tel"=>"000-0000-0000","order_delivery"=>"","order_cart"=>"","order_delivery_time"=>"16時〜18時","order_payment_name"=>"銀行振込（練習）","order_item_total_price"=>20260,"order_shipping_charge"=>0,"order_date"=>"2026-12-19 10:23:45","order_status"=>"","order_delivery_date"=>"2026-12-27"]);
$oid = $wpdb->insert_id;
$wpdb->insert("{$p}usces_ordercart", ["order_id"=>$oid,"group_id"=>0,"row_index"=>0,"post_id"=>$id,"item_code"=>"DRILL-BEAR","item_name"=>"架空ぬいぐるみ（ピンク）","sku_code"=>"DRILL-BEAR-PK","sku_name"=>"ピンク","price"=>9800,"quantity"=>2,"unit"=>"個"]);
$cid = $wpdb->insert_id;
$wpdb->insert("{$p}usces_ordercart_meta", ["cart_id"=>$cid,"meta_type"=>"option","meta_key"=>"名入れのお名前","meta_value"=>"山田 花子\nHanako"]);
$wpdb->insert("{$p}usces_ordercart_meta", ["cart_id"=>$cid,"meta_type"=>"option","meta_key"=>"刺繍の色","meta_value"=>"ゴールド"]);
$wpdb->insert("{$p}usces_order_meta", ["order_id"=>$oid,"meta_key"=>"dec_order_id","meta_value"=>"00009001"]);
$u = get_option("usces"); $u["company_name"] = "架空商店（復元練習）"; update_option("usces", $u);
echo "Welcart: 商品 post $id / 写真 $att / 注文 $oid / 明細 $cid\n";'
docker exec $P-wp-1 rm -rf /var/www/html/wp-content/drill-in

echo '--- ブラウン版: Gitの版から公開用一式を作り、WordPressの下に置く（Hostinger検証店と同じ置き方）'
SITE_COMMIT=$(git -C "$SITE_REPO" rev-parse HEAD)
(cd "$SITE_REPO" && node tools/build-site.cjs --check && node tools/build-release.cjs >/dev/null)
docker exec $P-wp-1 rm -rf /var/www/html/renewal-demo
docker cp "$SITE_REPO/release" $P-wp-1:/var/www/html/renewal-demo
docker exec $P-wp-1 sh -c 'echo "<!-- drill: 検証店だけに後から入った差分の例 -->" > /var/www/html/renewal-demo/drill-server-only.html; chown -R www-data:www-data /var/www/html/renewal-demo'
echo "$SITE_COMMIT" > "$WORK/site-commit.txt"
echo "元の環境の準備が終わりました（ブラウン版 $SITE_COMMIT）"

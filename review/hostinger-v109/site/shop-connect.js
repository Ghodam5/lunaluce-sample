/* v93 茶色のページ（top-design・category-design・item-design）だけで読む「つなぎ口」。
   Hostinger の検証先（WordPress＋Welcart の renewal-demo など）に置いたときだけ、次を順番どおりに読み込む。
     shop-connect.js         … catalog.js の前：Welcart の販売用データ（/?lunaluce_sales_feed=1、mu-plugin lunaluce-sales-feed.php）
                            → welcart-sales-merge.js（SKUで今の商品に価格・在庫を重ね、Welcartにしか無い商品は足す）
     shop-connect-listing.js … catalog.js のあと：新OMSの「出す・出さない」（oms-listing.js、mu-plugin luna-oms-v2-link.php が書く）
   GitHub Pages（*.github.io）・手元（file:// と localhost）では何もしない＝今までどおりファイルの商品で表示する。
   試すとき：?connect=1 で強制的に読む／?connect=0 で読まない。読み込みに失敗しても、ページはファイルの商品のまま出る。 */
(function(){
'use strict';
var s=document.currentScript;
var q=(location.search.match(/[?&]connect=([01])/)||[])[1];
var host=location.hostname;
var on=false; // この検証コピーでは表示用データを使う。
var v=((s&&s.getAttribute('src')||'').match(/\?v=(\d+)/)||[])[1]||'';
function load(src){document.write('<script src="'+src+'"><\/script>');}
window.LUNA_CONNECT={on:on,stages:[],
 // catalog.js のあと（shop-connect-listing.js から呼ぶ）：新OMSで「出さない」にした商品を一覧から外す
 listing:function(){if(!on)return;load('oms-listing.js?t='+Math.floor(Date.now()/60000));this.stages.push('listing');}};
if(!on)return;
load('/?lunaluce_sales_feed=1');load('welcart-sales-merge.js?v='+v);
window.LUNA_CONNECT.stages.push('sales');
})();

// OMSから反映した商品だけを、検証カタログの読み込み前に追加する。
if (location.hostname === "methodic-ivory-capybara-47.hostingersite.com" && location.pathname.startsWith("/renewal-options-qa/")) {
  document.write('<script src="/?luna_oms_hostinger_catalog=1"><\/script>');
}

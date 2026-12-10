/* Welcart の販売用データ(window.WELCART_SALES)を、新HPの商品データに重ねる。
 * 置き場所: renewal-demo/welcart-sales-merge.js（v93〜 GitHub の lunaluce-sample にも同じものを置く。茶色のページは shop-connect.js が Hostinger のときだけ読む）
 * 読み込み順: product-data.js → /?lunaluce_sales_feed=1 → このファイル → catalog.js
 * 結び付けは SKU(品番)。つながらない時は何もしない(今までどおりファイルの商品で表示)。 */
(function(){
'use strict';
var feed=window.WELCART_SALES,data=window.SAMPLE_CATALOG;
window.WELCART_LINK={ok:false,linked:{}};
if(!feed||!feed.ok||!data||!Array.isArray(data.products)||!Array.isArray(feed.items))return;
var products=data.products,bySku=Object.create(null);
products.forEach(function(p){(p.skus||[]).forEach(function(s){var c=String(s.code||'').toLowerCase();if(c&&!(c in bySku))bySku[c]=p});var c=String(p.code||'').toLowerCase();if(c&&!(c in bySku))bySku[c]=p});
function minPrice(skus){var v=skus.map(function(s){return s.price}).filter(function(n){return n>0});return v.length?Math.min.apply(null,v):0}
feed.items.forEach(function(w){
 if(!w||!Array.isArray(w.skus)||!w.skus.length)return;
 var p=null;w.skus.some(function(s){p=bySku[String(s.code).toLowerCase()]||null;return !!p});
 if(!p)p=bySku[String(w.code||'').toLowerCase()]||null;
 var skus=w.skus.map(function(s){return {code:s.code,t:s.name||w.name,price:s.price,basisPrice:s.price,soldout:!!s.soldout,stock:s.statusName||''}});
 if(p){ // 既にある商品：価格・在庫だけWelcartに合わせる
  var old=Object.create(null);(p.skus||[]).forEach(function(s){old[String(s.code).toLowerCase()]=s});
  skus.forEach(function(s){var o=old[String(s.code).toLowerCase()];if(o){s.t=o.t||s.t}});
  p.skus=skus;
 }else{ // まだ無い商品：最小限の形で足す
  p={id:'wc'+w.post_id,code:w.code||skus[0].code,title:w.name,image:w.image||'',sourceUrl:w.url,size:'',material:'',contents:'',expiry:'',allergens:'',storage:'',
   description:'',notice:'',category:'',categories:w.cats||['petit'],subs:(w.subs&&w.subs.length)?w.subs:['other'],tags:[],skus:skus,
   spec:{code:w.code||skus[0].code,pid:'wc'+w.post_id,fields:[],skus:[],minq:null,notes:[]},
   minq:1,minnote:'',hasName:false,petit:(w.cats||[]).indexOf('petit')>=0,seal:false,pack:1,
   photos:w.image?[{src:w.image,alt:w.name+' 商品写真1',width:700,height:700}]:[]};
  products.push(p);
 }
 p.price=minPrice(skus)||p.price||0;p.basisPrice=p.price;
 p.welcart={postId:w.post_id,url:w.url,soldout:skus.every(function(s){return s.soldout})};
 window.WELCART_LINK.linked[p.id]=p.welcart;
});
window.WELCART_LINK.ok=true;window.WELCART_LINK.generated=feed.generated;
// 商品詳細：つながった商品は「カートに入れる」をWelcartの商品ページへ(第1段階。Welcart本来のカートで注文→OMS)
document.addEventListener('click',function(e){
 var b=e.target.closest&&e.target.closest('button.btn.co');if(!b||!/item(?:-design)?\.html/.test(location.pathname))return;
 var id=new URLSearchParams(location.search).get('id');var p=window.ShopCatalog&&ShopCatalog.get(id);
 if(!p||!p.welcart)return;
 e.preventDefault();e.stopImmediatePropagation();
 if(p.welcart.soldout){b.textContent='売り切れ';b.disabled=true;return}
 location.href=p.welcart.url;
},true);
})();

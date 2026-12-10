/* Welcart の販売用データ(window.WELCART_SALES)を、新HPの商品データに重ねる。
 * 置き場所: renewal-demo/welcart-sales-merge.js（v93〜 GitHub の lunaluce-sample にも同じものを置く。茶色のページは shop-connect.js が Hostinger のときだけ読む）
 * 読み込み順: product-data.js → /?lunaluce_sales_feed=1 → このファイル → catalog.js
 * 結び付けは SKU(品番)。つながらない時は何もしない(今までどおりファイルの商品で表示)。
 * v102: 既にある商品は「同じSKUの価格・在庫だけ」を上書きし、選択肢(o)・SKUごとの写真・名前は残す
 *       （以前は SKU を丸ごと作り直していたため、ベビープーのような選択肢つき商品の選択が壊れた）。
 *       1商品にまとめた商品（Welcart では別の商品）は、SKUごとに Welcart の商品ページを覚える。
 *       売り切れは最初から「売り切れ」と出す。つながった商品のボタンは「カートに入れる」。 */
(function(){
'use strict';
var feed=window.WELCART_SALES,data=window.SAMPLE_CATALOG;
window.WELCART_LINK={ok:false,linked:{}};
if(!feed||!feed.ok||!data||!Array.isArray(data.products)||!Array.isArray(feed.items))return;
var products=data.products,bySku=Object.create(null);
function low(v){return String(v==null?'':v).toLowerCase()}
products.forEach(function(p){(p.skus||[]).forEach(function(s){var c=low(s.code);if(c&&!(c in bySku))bySku[c]=p});var c=low(p.code);if(c&&!(c in bySku))bySku[c]=p});
function minPrice(skus){var v=skus.map(function(s){return s.price}).filter(function(n){return n>0});return v.length?Math.min.apply(null,v):0}
feed.items.forEach(function(w){
 if(!w||!Array.isArray(w.skus)||!w.skus.length)return;
 var p=null;w.skus.some(function(s){p=bySku[low(s.code)]||null;return !!p});
 if(!p)p=bySku[low(w.code)]||null;
 var link={postId:w.post_id,url:w.url};
 if(p){ // 既にある商品：同じSKUの価格・在庫だけWelcartに合わせる（ほかの項目はそのまま）
  var have=Object.create(null);(p.skus||[]).forEach(function(s,i){var c=low(s.code);(have[c]=have[c]||[]).push(i)});
  var one=(p.skus||[]).length===1&&w.skus.length===1;
  w.skus.forEach(function(ws){
   var idx=have[low(ws.code)]||(one?[0]:null);
   if(!idx){ // Welcart にだけある種類：最小限の形で足す
    p.skus.push({code:ws.code,t:ws.name||w.name,price:ws.price,basisPrice:ws.price,soldout:!!ws.soldout,stock:ws.statusName||'',welcart:link});return}
   idx.forEach(function(i){var s=p.skus[i];s.price=ws.price;s.basisPrice=ws.price;s.soldout=!!ws.soldout;s.stock=ws.statusName||'';s.welcart=link});
  });
 }else{ // まだ無い商品：最小限の形で足す
  var skus=w.skus.map(function(s){return {code:s.code,t:s.name||w.name,price:s.price,basisPrice:s.price,soldout:!!s.soldout,stock:s.statusName||'',welcart:link}});
  p={id:'wc'+w.post_id,code:w.code||skus[0].code,title:w.name,image:w.image||'',sourceUrl:w.url,size:'',material:'',contents:'',expiry:'',allergens:'',storage:'',
   description:'',notice:'',category:'',categories:w.cats||['petit'],subs:(w.subs&&w.subs.length)?w.subs:['other'],tags:[],skus:skus,
   spec:{code:w.code||skus[0].code,pid:'wc'+w.post_id,fields:[],skus:[],minq:null,notes:[]},
   minq:1,minnote:'',hasName:false,petit:(w.cats||[]).indexOf('petit')>=0,seal:false,pack:1,
   photos:w.image?[{src:w.image,alt:w.name+' 商品写真1',width:700,height:700}]:[]};
  products.push(p);
 }
 var linked=p.skus.filter(function(s){return s.welcart});
 p.price=minPrice(p.skus)||p.price||0;p.basisPrice=p.price;
 p.welcart={postId:linked[0].welcart.postId,url:linked[0].welcart.url,soldout:linked.every(function(s){return s.soldout})};
 window.WELCART_LINK.linked[p.id]=p.welcart;
});
window.WELCART_LINK.ok=true;window.WELCART_LINK.generated=feed.generated;
// 商品詳細：つながった商品は「カートに入れる」をWelcartの商品ページへ(第1段階。Welcart本来のカートで注文→OMS)
function isItem(){return /item(?:-design)?\.html/.test(location.pathname)}
function current(){var id=new URLSearchParams(location.search).get('id');var p=window.ShopCatalog&&ShopCatalog.get(id);return p&&p.welcart?p:null}
function pickedSku(p){var sel=document.getElementById('product-sku');var i=sel?Number(sel.value)||0:0;return p.skus[i]||p.skus[0]}
function paint(){
 if(!isItem())return;var p=current(),b=document.querySelector('button.btn.co');if(!p||!b)return;
 var s=pickedSku(p);
 if(!s||!s.welcart){b.disabled=true;b.textContent='この種類は準備中です';return}
 if(s.soldout){b.disabled=true;b.textContent='売り切れ';return}
 b.disabled=false;b.textContent='カートに入れる';
}
// 選択肢ボタンは select に bubbles なしの change を送るので、capture で受ける。描き直しの後にも合わせる
document.addEventListener('change',function(e){if(e.target&&e.target.id==='product-sku')setTimeout(paint,0)},true);
document.addEventListener('click',function(e){if(e.target.closest&&e.target.closest('.popt-val'))setTimeout(paint,0)});
document.addEventListener('DOMContentLoaded',paint);window.addEventListener('load',paint);
document.addEventListener('click',function(e){
 var b=e.target.closest&&e.target.closest('button.btn.co');if(!b||!isItem())return;
 var p=current();if(!p)return;
 e.preventDefault();e.stopImmediatePropagation();
 var s=pickedSku(p);
 if(!s||!s.welcart||s.soldout){paint();return}
 location.href=s.welcart.url;
},true);
})();

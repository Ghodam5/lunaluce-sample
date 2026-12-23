/* 商品の選択肢（v80）。1商品に「男の子・女の子」「お名前の刺繍」など自由な名前の選択肢を持たせ、
   選んだ組み合わせのSKU（値段・商品コード）に切り替え、値ごとの写真に入れ替える。
   データは site-src/products/ID.json の product.options と skus[].o（選んだ値の並び）。 */
(function(){
'use strict';
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
/* 見た目は共通CSSを変えずにこのファイルだけで持つ（共通部品の保護のため） */
var CSS=".fnotice:empty{display:none} .popt{display:grid;gap:14px;margin:4px 0 14px} .popt-axis{border:0;margin:0;padding:0;min-width:0} .popt-axis legend{font-weight:700;font-size:14px;margin-bottom:8px;padding:0} .popt-axis legend .rq{font-style:normal;font-size:11px;color:#fff;background:var(--coral,#b45c52);border-radius:4px;padding:1px 6px;margin-left:4px;vertical-align:1px} .popt-vals{display:flex;flex-wrap:wrap;gap:8px} .popt-val{display:inline-flex;align-items:center;gap:8px;min-height:48px;padding:8px 14px;border:1.5px solid #d6cfc4;border-radius:10px;background:#fff;color:inherit;font:inherit;font-size:14px;cursor:pointer;text-align:left} .popt-val span{display:grid;line-height:1.3} .popt-val small{font-size:11px;color:var(--sub,#606a73)} .popt-val b{font-size:12px;color:var(--coral-d,#bf3c29);font-weight:700;white-space:nowrap} .popt-val[aria-pressed=\"true\"]{border-color:var(--teal,#217c77);box-shadow:0 0 0 1px var(--teal,#217c77) inset;background:#f1f8f7} .popt-val:disabled{opacity:.4;cursor:not-allowed} .popt-val:focus-visible{outline:3px solid var(--teal,#217c77);outline-offset:2px} .popt-sw{width:18px;height:18px;border-radius:50%;border:1px solid rgba(0,0,0,.15);flex:none} .popt-picked{margin:0;font-size:13px;color:var(--sub,#606a73)} .cart-opts{margin:4px 0;display:grid;gap:2px;font-size:13px} .cart-opts div{display:flex;gap:6px;flex-wrap:wrap} .cart-opts dt{color:var(--sub,#606a73)} .cart-opts dt::after{content:\"：\"} .cart-opts dd{margin:0;font-weight:700} .cart-opts small{font-weight:400;color:var(--sub,#606a73)}";
function style(){if(document.getElementById('product-options-style'))return;var el=document.createElement('style');el.id='product-options-style';el.textContent=CSS;document.head.appendChild(el)}
style();
function has(p){return !!(p&&Array.isArray(p.options)&&p.options.length&&p.skus.every(function(s){return Array.isArray(s.o)&&s.o.length===p.options.length}))}
function yen(n){return n.toLocaleString('ja-JP')+'円'}
/* その値を選んだときの最安値の差（例：漢字 +1,000円）。値段が同じなら出さない。 */
function diff(p,axis,value){
 var base=Math.min.apply(null,p.skus.map(function(s){return s.price})),
     mine=p.skus.filter(function(s){return s.o[axis]===value}).map(function(s){return s.price});
 if(!mine.length)return '';var d=Math.min.apply(null,mine)-base;return d>0?'＋'+yen(d):'';
}
function skuIndex(p,picked){for(var i=0;i<p.skus.length;i++){if(p.skus[i].o.every(function(v,a){return v===picked[a]}))return i}return -1}
/* カートや受注に残す「選んだ内容」。名前・値・補足（刺繍糸の色など）を文字で持つ。 */
function describe(p,skuIdx){
 if(!has(p)||!p.skus[skuIdx])return [];
 return p.options.map(function(ax,a){var v=p.skus[skuIdx].o[a],val=ax.values.find(function(x){return x.v===v})||{};return {name:ax.name,value:v,note:val.note||''}});
}
function text(list){return list.map(function(x){return x.name+'：'+x.value+(x.note?'（'+x.note+'）':'')}).join('／')}
function html(p){
 if(!has(p))return '';
 var first=p.skus[0].o;
 return '<div class="popt" data-product-options>'+p.options.map(function(ax,a){
  return '<fieldset class="popt-axis"><legend>'+esc(ax.name)+' <em class="rq">必須</em></legend><div class="popt-vals">'+ax.values.map(function(val){
   var d=diff(p,a,val.v),on=val.v===first[a];
   return '<button type="button" class="popt-val" data-axis="'+a+'" data-value="'+esc(val.v)+'" aria-pressed="'+on+'">'+(val.sw?'<i class="popt-sw" style="background:'+esc(val.sw)+'"></i>':'')+'<span>'+esc(val.v)+(val.note?'<small>'+esc(val.note)+'</small>':'')+'</span>'+(d?'<b>'+d+'</b>':'')+'</button>';
  }).join('')+'</div></fieldset>';
 }).join('')+'<p class="popt-picked" aria-live="polite"></p></div>';
}
/* 選んだ値に写真があれば、その写真を先頭にし、続けて共通の写真を並べる。 */
function photosFor(p,picked){
 var i=skuIndex(p,picked);if(i>=0&&Array.isArray(p.skus[i].photos)&&p.skus[i].photos.length)return p.skus[i].photos;
 var own=[];p.options.forEach(function(ax,a){var val=ax.values.find(function(x){return x.v===picked[a]});if(val&&Array.isArray(val.photos))own=own.concat(val.photos)});
 if(!own.length)return null;
 return own.concat(Array.isArray(p.commonPhotos)?p.commonPhotos:[]);
}
function bind(host,p,select,onChange){
 var box=host.querySelector('[data-product-options]');if(!box||!select)return;
 var picked=p.skus[Number(select.value)||0].o.slice(),lastPhotos='';
 function paint(){
  box.querySelectorAll('.popt-val').forEach(function(b){
   var a=Number(b.dataset.axis),on=picked[a]===b.dataset.value,test=picked.slice();test[a]=b.dataset.value;
   var i=skuIndex(p,test);b.setAttribute('aria-pressed',String(on));b.disabled=i<0;
  });
  var i=skuIndex(p,picked);
  box.querySelector('.popt-picked').textContent=i<0?'この組み合わせはお選びいただけません':'選択中：'+text(describe(p,i))+'　'+yen(p.skus[i].price);
  if(i>=0&&String(i)!==select.value){select.value=String(i);select.dispatchEvent(new Event('change'))}
  var photos=photosFor(p,picked),key=photos?photos.map(function(x){return x.src}).join('|'):'';
  if(photos&&key!==lastPhotos){lastPhotos=key;var gal=host.querySelector('.gal');if(gal&&window.ProductDetail){var set={photos:photos};gal.innerHTML=ProductDetail.gallery(p,set);ProductDetail.bind(gal,p,set)}else{var img=host.querySelector('.gal img');if(img)img.src=photos[0].src}}
  if(onChange)onChange(i);
 }
 box.addEventListener('click',function(e){var b=e.target.closest('.popt-val');if(!b||b.disabled)return;picked[Number(b.dataset.axis)]=b.dataset.value;
  /* 選べない組み合わせになったら、ほかの選択肢を選べる値に寄せる */
  if(skuIndex(p,picked)<0){var a=Number(b.dataset.axis),alt=p.skus.find(function(s){return s.o[a]===picked[a]});if(alt)picked=alt.o.slice()}
  paint()});
 paint();
}
/* カート・注文確認で、選んだ値の写真（女の子ならピンクの写真）を出す */
function image(p,row){if(!has(p)||!row||!p.skus[row.sku])return p.image;var sp=p.skus[row.sku].photos;if(Array.isArray(sp)&&sp[0])return sp[0].src;var o=p.skus[row.sku].o,src='';p.options.forEach(function(ax,a){var val=ax.values.find(function(x){return x.v===o[a]});if(!src&&val&&val.photos&&val.photos[0])src=val.photos[0].src});return src||p.image}
/* 名入れの入力欄のうち、選んだ選択肢に関係ない欄（例：メッセージを選んだときのイニシャル欄）を外した商品の写しを返す。
   欄の番号（f0, f1…）がずれないよう、外す欄は「表示だけの空の欄」に置き換える。 */
function forRow(p,row){if(!p.spec||!row||!p.skus[row.sku])return p;
 var sku=p.skus[row.sku];if(!p.spec.fields.some(function(f){return f.when}))return p;
 var fields=p.spec.fields.map(function(f){
  if(!f.when)return f;
  var visible=f.when.codes ? f.when.codes.includes(sku.code) : (f.when.in||[]).includes(sku.o?.[f.when.axis]);
  return visible ? f : {k:f.k,part:'notice',label:'',req:false};
 });
 return Object.assign({},p,{spec:Object.assign({},p.spec,{fields:fields})});}
window.ProductOptions={forRow:forRow,image:image,has:has,html:html,bind:bind,describe:describe,text:text,skuIndex:skuIndex};
})();

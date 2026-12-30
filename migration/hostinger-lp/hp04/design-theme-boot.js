/* v89 茶色デザインの入口。全ページの頭で読むが、 で開いたとき（茶色のページから進んだとき）と *-design.html のときだけ動く。
   普段の今のページ（ なし）では何もしない。 */
(function(){'use strict';var d=document,h=d.documentElement,design=!!window.LUNA_WP||/-design\.html$/i.test(location.pathname);

h.classList.add('td-theme');
/* v110 新しいヘッダー（≡さがす・丸いナビ・Cart）は、ヘッダーが読まれたその場で作る（林さん指示 2026-12-25）。
   前は design-theme.js が全部読み終わってから差し替えていたので、その間、前の検索の枠が見えていた。作ったあとの動きは今まで通り design-theme.js。 */
var mo=null;
function head(){var b=d.body,pc=d.querySelector('header.hd .hd-pc');if(!b||!pc||!pc.nextElementSibling)return;if(mo){mo.disconnect();mo=null;}
 myPage();
 if(d.querySelector('.td-pill'))return;var sbox=pc.querySelector('.sbox');if(!sbox)return;
 var t=b.classList.contains('td-page')?'':'top-design.html';
 var find=d.createElement('button');find.type='button';find.className='td-pill-find td-hd-find';find.setAttribute('data-open-menu','');find.innerHTML='<span aria-hidden="true">≡</span>さがす';
 find.addEventListener('click',function(){b.classList.add('menu-open');});
 var pill=d.createElement('nav');pill.className='td-pill td-pill-hd';pill.setAttribute('aria-label','さがす');
 pill.innerHTML='<a href="'+t+'#td-find">シーン</a><a href="'+t+'#td-rank">ランキング</a><a href="'+t+'#td-find">予算</a><a href="feature-list.html">特集</a><a href="company.html">工房</a>'
  +'<form class="td-pill-search" action="category-design.html" role="search"><input type="hidden" name="g" value="all"><input type="search" name="q" placeholder="さがす" aria-label="商品をさがす"></form>'
  +'<a class="td-pill-cart" href="/usces-cart/">Cart<b>0</b></a>';
 pc.prepend(find);sbox.replaceWith(pill);b.classList.add('td-hd-pill');}
/* 上の「ログイン」は、下のバーと同じ「マイページ」にそろえる（林さん指示 2026-12-25） */
function myPage(){d.querySelectorAll('header.hd a[href="/usces-member/"]').forEach(function(a){
 a.setAttribute('href','/usces-member/');var s=a.querySelector('span');
 if(s){s.textContent='マイページ';a.setAttribute('aria-label','マイページ');}else if(a.lastChild&&a.lastChild.nodeType===3)a.lastChild.nodeValue='マイページ';});}
if(window.MutationObserver){mo=new MutationObserver(head);mo.observe(h,{childList:true,subtree:true});d.addEventListener('DOMContentLoaded',head);}
// design-theme.js が読み終わる前に押されたリンクも、茶色のまま進ませる（押した瞬間に行き先を直す）
var MAP={'top.html':'top-design.html','category.html':'category-design.html','item.html':'item-design.html'};
d.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href]');if(!a||a.hasAttribute('data-keep'))return;
 var u=a.getAttribute('href'),m=u.match(/^([a-z0-9_-]+\.html)(\?[^#]*)?(#.*)?$/i);if(!m||/-design\.html$/i.test(m[1]))return;
 if(MAP[m[1]]){a.setAttribute('href',MAP[m[1]]+(m[2]||'')+(m[3]||''));return;}
 },true);
if(design)return;
var v=((d.currentScript&&d.currentScript.src)||'').split('?v=')[1]||'';
function css(u){var l=d.createElement('link');l.rel='stylesheet';l.href=u;d.head.appendChild(l);}
// v110 茶色の見た目は、画面に出る前に読む（あとから足すと、一瞬だけ前の緑の見た目が出る）
if(d.readyState==='loading')d.write('<link rel="stylesheet" href="design-theme.css?v='+v+'">');else css('design-theme.css?v='+v);css('https://fonts.googleapis.com/css2?family=Shippori+Mincho:wght@500;600&family=Cormorant+Garamond:ital,wght@0,500;0,600;1,500&display=swap');
var s=d.createElement('script');s.src='design-theme.js?v='+v;d.head.appendChild(s);})();

/* Welcartのカートの数を、上と下のカートに出す */
window.LunaCart=function(){fetch('/?luna_cart=1',{credentials:'same-origin',cache:'no-store'}).then(function(r){return r.json()}).then(function(x){window.LUNA_CART_N=x.n;function put(){document.querySelectorAll('.hd .cnt,.td-pill-cart b').forEach(function(e){if(e.textContent!==String(x.n))e.textContent=x.n});document.querySelectorAll('a.tab.cart').forEach(function(a){a.href='/usces-cart/';[].forEach.call(a.childNodes,function(t){if(t.nodeType===3&&/カート/.test(t.textContent))t.textContent='カート（'+x.n+'）'})})}put();setTimeout(put,800);setTimeout(put,2500)}).catch(function(){})};
if(!window.LUNA_WP){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',function(){setTimeout(LunaCart,0)});else LunaCart()}
window.addEventListener('pageshow',function(e){if(e.persisted&&window.LunaCart)LunaCart()});

;/* HP04_BROWN_NAV_V3 */
(function(root){
  'use strict';
  const migrationSource='https://methodic-ivory-capybara-47.hostingersite.com';
  const allowed=new Set(["/lp/top-design.html", "/lp/name-preview.html", "/lp/shipping.html", "/lp/category-design.html", "/lp/campaign.html", "/lp/shopping-guide.html", "/lp/naire.html", "/lp/telephone-order.html", "/lp/fax-order.html", "/lp/wedding-guide.html", "/lp/faq.html", "/lp/overseas-shipping.html", "/lp/contact.html", "/lp/bulk-order.html", "/lp/monitor.html", "/lp/partners.html", "/lp/charity-santa.html", "/lp/bridal-bag.html", "/lp/preparedness-gift.html", "/lp/neko.html", "/lp/new-arrivals.html", "/lp/sale.html", "/lp/brands.html", "/lp/speed.html", "/lp/columns.html", "/lp/news.html", "/lp/bulk-pricing.html", "/lp/tailor-input.html", "/lp/survey.html", "/lp/option.html", "/lp/company.html", "/lp/ranking.html", "/lp/article.html", "/lp/product-guide.html", "/lp/legal.html", "/lp/privacy.html", "/lp/campaign-5yen.html", "/lp/noshi.html", "/lp/email-help.html"]);
  const item=/^\/item\/[^/]+\.html$/;
  const native=p=>item.test(p)||p==='/usces-cart/';
  const explicitOff=u=>['luna','td'].some(k=>u.searchParams.getAll(k).some(v=>v!=='1'));
  function isPreview(page,theme){ return /^https?:$/.test(page.protocol)&&!explicitOff(page)&&((allowed.has(page.pathname)&&theme.staticBrown)||(native(page.pathname)&&theme.welcartBrown)); }
  function add(href,name){const i=href.indexOf('#'),b=i<0?href:href.slice(0,i),a=i<0?'':href.slice(i);return b+(b.endsWith('?')||b.endsWith('&')?'':b.includes('?')?'&':'?')+name+'=1'+a;}
  function previewHref(href,base,pageOrigin=new URL(base).origin){if(!href||href.startsWith('#'))return href;let u;try{u=new URL(href,base)}catch{return href}
    if((u.origin!==pageOrigin&&u.origin!==migrationSource)||explicitOff(u)||(!native(u.pathname)&&!allowed.has(u.pathname)))return href;
    let out=u.pathname+u.search+u.hash; if(!u.searchParams.has('luna'))out=add(out,'luna'); if(allowed.has(u.pathname)&&!u.searchParams.has('td'))out=add(out,'td'); return out;
  }
  if(typeof module!=='undefined'){module.exports={isPreview,previewHref,allowed};return;}
  const d=root.document,page=new URL(root.location.href); const eligible=()=>isPreview(page,{staticBrown:d.documentElement.classList.contains('td-theme')||d.body?.classList.contains('td-theme'),welcartBrown:d.body?.classList.contains('wp-theme-lunaluce-brown')});
  function patch(a){if(!eligible()||!a?.matches('a[href]')||a.closest('form')||a.hasAttribute('download')||a.hasAttribute('data-keep'))return;const h=a.getAttribute('href'),next=previewHref(h,d.baseURI,page.origin);if(next!==h)a.setAttribute('href',next);}
  function full(){if(eligible())d.querySelectorAll('a[href]').forEach(patch);}
  function start(){full();new MutationObserver(rs=>{for(const rec of rs){if(rec.type==='attributes'){if(rec.attributeName==='class'){if(rec.target===d.documentElement||rec.target===d.body)full();}else patch(rec.target);}else for(const n of rec.addedNodes){if(n.nodeType!==1)continue;patch(n);n.querySelectorAll('a[href]').forEach(patch);}}}).observe(d.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['href','class']});root.addEventListener('click',e=>patch(e.target.closest?.('a[href]')),true);}
  if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',start,{once:true});else start();
})(typeof window==='undefined'?globalThis:window);

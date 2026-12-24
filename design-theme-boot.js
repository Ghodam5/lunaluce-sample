/* v89 茶色デザインの入口。全ページの頭で読むが、?td=1 で開いたとき（茶色のページから進んだとき）と *-design.html のときだけ動く。
   普段の今のページ（?td=1 なし）では何もしない。 */
(function(){'use strict';var d=document,h=d.documentElement,design=/-design\.html$/i.test(location.pathname);
if(!design&&!/(?:^|&)td=1(?:&|$)/.test(location.search.slice(1)))return;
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
 pill.innerHTML='<a href="'+t+'#td-find">シーン</a><a href="'+t+'#td-rank">ランキング</a><a href="'+t+'#td-find">予算</a><a href="feature-list.html?td=1">特集</a><a href="company.html?td=1">工房</a>'
  +'<form class="td-pill-search" action="category-design.html" role="search"><input type="hidden" name="g" value="all"><input type="search" name="q" placeholder="さがす" aria-label="商品をさがす"></form>'
  +'<a class="td-pill-cart" href="sample-cart.html?td=1">Cart<b>0</b></a>';
 pc.prepend(find);sbox.replaceWith(pill);b.classList.add('td-hd-pill');}
/* 上の「ログイン」は、下のバーと同じ「マイページ」にそろえる（林さん指示 2026-12-25） */
function myPage(){d.querySelectorAll('header.hd a[href^="login.html"]').forEach(function(a){
 a.setAttribute('href','mypage.html?td=1');var s=a.querySelector('span');
 if(s){s.textContent='マイページ';a.setAttribute('aria-label','マイページ');}else if(a.lastChild&&a.lastChild.nodeType===3)a.lastChild.nodeValue='マイページ';});}
if(window.MutationObserver){mo=new MutationObserver(head);mo.observe(h,{childList:true,subtree:true});d.addEventListener('DOMContentLoaded',head);}
// design-theme.js が読み終わる前に押されたリンクも、茶色のまま進ませる（押した瞬間に行き先を直す）
var MAP={'top.html':'top-design.html','category.html':'category-design.html','item.html':'item-design.html'};
d.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href]');if(!a||a.hasAttribute('data-keep'))return;
 var u=a.getAttribute('href'),m=u.match(/^([a-z0-9_-]+\.html)(\?[^#]*)?(#.*)?$/i);if(!m||/-design\.html$/i.test(m[1]))return;
 if(MAP[m[1]]){a.setAttribute('href',MAP[m[1]]+(m[2]||'')+(m[3]||''));return;}
 var q=m[2]||'';if(!/[?&]td=1(?:&|$)/.test(q))a.setAttribute('href',m[1]+(q?q+'&td=1':'?td=1')+(m[3]||''));},true);
if(design)return;
var v=((d.currentScript&&d.currentScript.src)||'').split('?v=')[1]||'';
function css(u){var l=d.createElement('link');l.rel='stylesheet';l.href=u;d.head.appendChild(l);}
// v110 茶色の見た目は、画面に出る前に読む（あとから足すと、一瞬だけ前の緑の見た目が出る）
if(d.readyState==='loading')d.write('<link rel="stylesheet" href="design-theme.css?v='+v+'">');else css('design-theme.css?v='+v);css('https://fonts.googleapis.com/css2?family=Shippori+Mincho:wght@500;600&family=Cormorant+Garamond:ital,wght@0,500;0,600;1,500&display=swap');
var s=d.createElement('script');s.src='design-theme.js?v='+v;d.head.appendChild(s);})();

/* v87 茶色デザインの共通の動き。top-design.html・category-design.html・item-design.html だけで読む。今のページには効かない。
   1) ページ内のリンクを茶色版へつなぐ（top/category/item → *-design）
   2) PC幅：丸いナビをヘッダーの検索欄の位置へ。「≡ さがす」は画面の左端、ロゴはその右
   3) ヘッダーは一番上では透明、スクロールしたら薄い茶色を敷く */
(()=>{'use strict';
const MAP={'top.html':'top-design.html','category.html':'category-design.html','item.html':'item-design.html'};
const RE=/^(top|category|item)\.html(?=$|[?#])/;
function fixUrl(v){if(!v)return v;const m=v.match(RE);return m?MAP[m[0]]+v.slice(m[0].length):v;}
function fixEl(el){
 if(el.hasAttribute('data-keep'))return;
 if(el.matches('a[href]')){const h=el.getAttribute('href'),n=fixUrl(h);if(n!==h)el.setAttribute('href',n);}
 if(el.matches('form[action]')){const h=el.getAttribute('action'),n=fixUrl(h);if(n!==h)el.setAttribute('action',n);}
}
function fixAll(root){if(root.nodeType!==1)return;fixEl(root);root.querySelectorAll('a[href],form[action]').forEach(fixEl);}
fixAll(document.body);
// 商品一覧など、あとから描かれる部分もつなぐ
new MutationObserver(ms=>ms.forEach(m=>{if(m.type==='attributes')fixEl(m.target);else m.addedNodes.forEach(fixAll);})).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['href','action']});

// 丸いナビ：トップ案にはモザイクの上に置いてある。ほかのページではここで作る
const onTop=!!document.querySelector('.td#td-top');
let pill=document.querySelector('.td-pill'),made=false;
if(!pill){
 const t=onTop?'':'top-design.html';made=true;
 pill=document.createElement('nav');pill.className='td-pill';pill.setAttribute('aria-label','さがす');
 pill.innerHTML='<button type="button" class="td-pill-find" data-open-menu><span aria-hidden="true">≡</span>さがす</button>'
  +'<a href="'+t+'#td-find">シーン</a><a href="'+t+'#td-rank">ランキング</a><a href="'+t+'#td-find">予算</a><a href="feature-list.html">特集</a><a href="company.html">工房</a>'
  +'<form class="td-pill-search" action="category-design.html" role="search"><input type="hidden" name="g" value="all"><input type="search" name="q" placeholder="さがす" aria-label="商品をさがす"></form>'
  +'<a class="td-pill-cart" href="sample-cart.html">Cart<b>0</b></a>';
}
const hdEl0=document.querySelector('header.hd'),hdPc=document.querySelector('header.hd .hd-pc');
if(hdPc){const find=pill.querySelector('.td-pill-find'),logo=pill.querySelector('.td-pill-logo'),sbox=hdPc.querySelector('.sbox');
 if(find){find.classList.add('td-hd-find');hdPc.prepend(find);if(made&&!hdEl0.hasAttribute('data-shared-menu'))find.addEventListener('click',()=>document.body.classList.add('menu-open'));}
 if(logo)logo.remove();
 pill.classList.add('td-pill-hd');
 if(sbox)sbox.replaceWith(pill);else hdPc.querySelector('.logo')?.after(pill);
 document.body.classList.add('td-hd-pill');}
// Cartの数は、ヘッダーのカートの数（demo-cart.js が書き換える）をそのまま写す
const pillCnt=pill.querySelector('.td-pill-cart b'),hdCnt=document.querySelector('.hd .cnt');
if(pillCnt&&hdCnt){const sync=()=>{pillCnt.textContent=hdCnt.textContent.trim()||'0';};sync();new MutationObserver(sync).observe(hdCnt,{childList:true,characterData:true,subtree:true});}
const hdEl=document.querySelector('header.hd');
if(hdEl){let fr=0;const st=()=>{fr=0;hdEl.classList.toggle('td-hd-scrolled',scrollY>8);};st();addEventListener('scroll',()=>{if(!fr)fr=requestAnimationFrame(st);},{passive:true});}
})();

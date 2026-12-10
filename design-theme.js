/* v87〜 茶色デザインの共通の動き。top-design.html・category-design.html・item-design.html と、?td=1 で開いたページ（v89〜、共通の頭の部品が読み込む）だけで動く。今のページの普段の表示には効かない。
   1) ページ内のリンクを茶色版へつなぐ（top/category/item → *-design）
   2) PC幅：丸いナビをヘッダーの検索欄の位置へ。「≡ さがす」は画面の左端、ロゴはその右
   3) ヘッダーは一番上では透明、スクロールしたら薄い茶色を敷く */
(()=>{'use strict';
function main(){
const MAP={'top.html':'top-design.html','category.html':'category-design.html','item.html':'item-design.html'};
const RE=/^(top|category|item)\.html(?=$|[?#])/;
const SKIP=/^(?:[a-z][a-z0-9+.-]*:|\/\/|#|oms\/)/i;
// トップ・商品一覧・商品ページは茶色版へ。そのほかのページは ?td=1 を付けて茶色で開く（design-theme-boot は共通の頭の部品）
function fixUrl(v){if(!v||SKIP.test(v))return v;const m=v.match(RE);if(m)return MAP[m[0]]+v.slice(m[0].length);
 const x=v.match(/^([a-z0-9_-]+\.html)(\?[^#]*)?(#.*)?$/i);if(!x||/-design\.html$/i.test(x[1]))return v;
 const q=x[2]||'';if(/[?&]td=1(?:&|$)/.test(q))return v;return x[1]+(q?q+'&td=1':'?td=1')+(x[3]||'');}
function fixEl(el){
 if(el.hasAttribute('data-keep'))return;
 if(el.matches('a[href]')){const h=el.getAttribute('href'),n=fixUrl(h);if(n!==h)el.setAttribute('href',n);}
 // 説明と見比べのページ（index.html）のスマホの見本も茶色のページを映す（v94）
 if(el.matches('iframe[src]')){const h=el.getAttribute('src'),n=fixUrl(h);if(n!==h)el.setAttribute('src',n);}
 if(el.matches('form[action]')){const h=el.getAttribute('action'),n=fixUrl(h);if(n===h)return;
  // GETの送信では action の ?以降が消えるので、td=1 は隠し欄で渡す
  const t=n.match(/^([^?#]*)/)[1];if((el.method||'get').toLowerCase()==='get'&&/td=1/.test(n)&&!/-design\.html$/.test(t)){el.setAttribute('action',t);if(!el.querySelector('input[name="td"]')){const i=document.createElement('input');i.type='hidden';i.name='td';i.value='1';el.append(i);}}else el.setAttribute('action',n);}
}
function fixAll(root){if(root.nodeType!==1)return;fixEl(root);root.querySelectorAll('a[href],form[action],iframe[src]').forEach(fixEl);}
fixAll(document.body);
// 商品一覧など、あとから描かれる部分もつなぐ
new MutationObserver(ms=>ms.forEach(m=>{if(m.type==='attributes')fixEl(m.target);else m.addedNodes.forEach(fixAll);})).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['href','action','src']});

// 右の欄の「カテゴリ」「ご予算から」「人気の検索ワード」の箱は、茶色のページでは出さない（v88・v89 林さん指示）
document.querySelectorAll('.side .box2').forEach(b=>{const h=b.querySelector('h3');if(h&&/^(カテゴリ|カテゴリ・特集|ご予算から|人気の検索ワード)$/.test(h.textContent.trim()))b.hidden=true;});
const sc=document.getElementById('sidecat');if(sc)sc.hidden=true;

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
// v93 横から出るメニュー（さがす）のアイコンと矢印の位置をそろえる（茶色のページだけ。共通のメニューの部品は変えない）
//  1) 行の終わりの「›」を、カテゴリの「＋」と同じ右端へ　2) アイコンの無い「すべて見る」を、となりの行の文字の位置にそろえる
//  3) アイコンの無い「名入れ」の検索ワードに、メニュー内の「お名入れについて」と同じアイコンを付ける
function tidyDrawer(){const d=document.querySelector('.drawer');if(!d||d.dataset.tdTidy)return;
 if(!d.querySelector('.cico'))return; // アイコン（catico.js）がまだのときは、あとでもう一度
 d.dataset.tdTidy='1';
 d.querySelectorAll('a').forEach(a=>{const t=a.lastChild;if(t&&t.nodeType===3&&/\s*›\s*$/.test(t.nodeValue)){t.nodeValue=t.nodeValue.replace(/\s*›\s*$/,'');const s=document.createElement('span');s.className='td-arr';s.setAttribute('aria-hidden','true');s.textContent='›';a.appendChild(s);a.classList.add('td-has-arr');}});
 d.querySelectorAll('.acc ul').forEach(ul=>{if(!ul.querySelector('a.has-cico'))return;ul.querySelectorAll('a:not(.has-cico)').forEach(a=>{const k=document.createElement('span');k.className='cico td-ico-space';k.setAttribute('aria-hidden','true');a.prepend(k);a.classList.add('has-cico','td-noico');});});
 const pen=d.querySelector('.cico[data-icon="personalize"]');
 d.querySelectorAll('.chip:not(.has-cico)').forEach(c=>{if(pen&&/名入れ/.test(c.textContent)){const k=pen.cloneNode(true);c.prepend(k);c.classList.add('has-cico');}});}
tidyDrawer();if(!document.querySelector('.drawer[data-td-tidy]')){addEventListener('load',tidyDrawer);document.addEventListener('click',e=>{if(e.target.closest('[data-open-menu]'))tidyDrawer();},true);}
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',main);else main();
})();

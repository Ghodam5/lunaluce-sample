/* v87〜 茶色デザインの共通の動き。top-design.html・category-design.html・item-design.html と、?td=1 で開いたページ（v89〜、共通の頭の部品が読み込む）だけで動く。今のページの普段の表示には効かない。
   1) ページ内のリンクを茶色版へつなぐ（top/category/item → *-design）
   2) PC幅：丸いナビをヘッダーの検索欄の位置へ。「≡ さがす」は画面の左端、ロゴはその右
   3) ヘッダーは一番上では透明、スクロールしたら薄い茶色を敷く */
(()=>{'use strict';
function main(){
/* v95 ヘッダーのキャンペーンの入口は「5円でご縁」だけでなく、LINE・SNSのクーポンや季節のキャンペーンも入るので、まとめた言葉にする（茶色のページだけ）。言葉はOMS「新トップの一番上」→ top-design.json hero.campaignLabel → build-site が data-td-label に書く */
document.querySelectorAll('.cp-fav').forEach(a=>{const w=a.getAttribute('data-td-label')||'開催中のキャンペーン';a.querySelectorAll('.lf,.ls').forEach(el=>{const t=el.firstChild;if(t&&t.nodeType===3)t.nodeValue=w;});});
const onTop=!!document.querySelector('.td#td-top');
const MAP={'top.html':'top-design.html','category.html':'category-design.html','item.html':'item-design.html'};
const RE=/^(top|category|item)\.html(?=$|[?#])/;
const SKIP=/^(?:[a-z][a-z0-9+.-]*:|\/\/|#|oms\/)/i;
// トップ・商品一覧・商品ページは茶色版へ。そのほかのページは ?td=1 を付けて茶色で開く（design-theme-boot は共通の頭の部品）
function fixUrl(v){
 if(onTop&&v==='#rank')return '#td-rank';
 if(v==='top.html#rank')return 'top-design.html#td-rank';
 if(!v||SKIP.test(v))return v;const m=v.match(RE);if(m)return MAP[m[0]]+v.slice(m[0].length);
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

// 茶色版のドロワー・スマホヘッダーも、PCと同じキーワード検索へ送る。
document.querySelectorAll('.drawer form.sbox, .hd-search form.sbox').forEach(form=>{
 const input=form.querySelector('input:not([type="hidden"])');
 if(!input)return;
 form.removeAttribute('onsubmit');
 form.action='category-design.html';
 form.method='get';
 form.setAttribute('role','search');
 input.name='q';
 input.setAttribute('aria-label','商品をさがす');
 form.insertAdjacentHTML('afterbegin','<input type="hidden" name="g" value="all">');
});

// 丸いナビ：トップ案にはモザイクの上に置いてある。ほかのページではここで作る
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
/* v95 名入れができる商品の帯：リンクにマウスを合わせると、その商品の代表の写真をカーソルの横に出す（茶色のページだけ・マウスのある画面だけ。「一覧へ」は帯の商品の写真を並べる） */
(()=>{
if(!window.matchMedia||!matchMedia('(hover:hover) and (pointer:fine)').matches)return;
const SEL='.sample-trial-links a';
const idOf=a=>{const m=(a.getAttribute('href')||'').match(/[?&]id=([^&#]+)/);return m?decodeURIComponent(m[1]):'';};
const imgOf=id=>{const C=window.ShopCatalog,p=C&&id&&C.get(id);return p&&p.image?p.image:'';};
const imgsOf=a=>{const one=imgOf(idOf(a));if(one)return[one];const box=a.closest('.sample-trial-links');return box?[...box.querySelectorAll('a')].filter(x=>x!==a).map(x=>imgOf(idOf(x))).filter(Boolean).slice(0,3):[];};
let tip=null,cur=null;
const make=()=>{if(tip)return tip;const s=document.createElement('style');s.textContent='.td-trial-tip{position:fixed;left:0;top:0;z-index:9999;pointer-events:none;display:flex;gap:6px;padding:6px;background:#fff;border:1px solid rgba(145,118,71,.35);border-radius:12px;box-shadow:0 10px 28px rgba(60,40,20,.22);opacity:0;transform:translateY(4px);transition:opacity .15s,transform .15s}.td-trial-tip.on{opacity:1;transform:none}.td-trial-tip img{display:block;width:200px;height:200px;object-fit:cover;border-radius:8px;background:#f3ece2}.td-trial-tip.many img{width:120px;height:120px}';document.head.appendChild(s);tip=document.createElement('div');tip.className='td-trial-tip';tip.setAttribute('aria-hidden','true');document.body.appendChild(tip);return tip;};
const place=e=>{if(!tip)return;const r=tip.getBoundingClientRect(),g=18;let x=e.clientX+g,y=e.clientY+g;if(x+r.width>innerWidth-8)x=e.clientX-g-r.width;if(y+r.height>innerHeight-8)y=e.clientY-g-r.height;tip.style.left=Math.max(8,x)+'px';tip.style.top=Math.max(8,y)+'px';};
const hide=()=>{cur=null;if(tip)tip.classList.remove('on');};
document.addEventListener('mouseover',e=>{const a=e.target.closest&&e.target.closest(SEL);if(!a||a===cur||!document.body.classList.contains('td-theme'))return;const list=imgsOf(a);if(!list.length){hide();return;}cur=a;const t=make();t.classList.toggle('many',list.length>1);t.innerHTML=list.map(u=>'<img alt="" src="'+u.replace(/"/g,'&quot;')+'">').join('');place(e);t.classList.add('on');});
document.addEventListener('mousemove',e=>{if(cur)place(e);});
document.addEventListener('mouseout',e=>{if(cur&&!(e.relatedTarget&&cur.contains(e.relatedTarget))&&e.target.closest&&e.target.closest(SEL)===cur)hide();});
addEventListener('scroll',hide,{passive:true});
})();

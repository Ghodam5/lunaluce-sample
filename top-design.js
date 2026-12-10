/* v84 新トップ案（top-design.html だけで読む）。今のトップ（top.html）では読まない。
   1 Tweaks：一番上の写真（モザイク／アーチ）・情報量（今のまま／すっきり案）・動きの有無。はじめの形はOMS（top-design-data.js）
   2 3つの方法でさがす：タブ切り替え
   3 スクロールで段が現れる
   4 アーチ写真がマウスに合わせて少し動く・工房の写真がスクロールに合わせて動く
   5 結婚式の一日：ゆっくり横に流れる（マウスを乗せる・触ると止まる、ドラッグ・ホイールで動かせる）
   6 Ranking：カテゴリのタブ、行にマウスを乗せると写真が浮かんでついてくる */
(()=>{'use strict';
const root=document.getElementById('td-top');if(!root)return;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const store={get:k=>{try{return localStorage.getItem(k)}catch(e){return null}},set:(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}}};
const reduce=window.matchMedia('(prefers-reduced-motion: reduce)');
const fine=window.matchMedia('(hover:hover) and (pointer:fine)');

/* 1 Tweaks
   はじめに出す型・情報量は OMS のサイトビルダー「新トップの一番上」で決める（top-design-data.js = window.TOP_DESIGN）。
   右下の Tweaks（見比べ用）で選んだものは、このブラウザだけに保存する。OMSで「見比べボタンを出さない」にしたら、ブラウザの保存は使わない。 */
const D=window.TOP_DESIGN||{type:'mosaic',visitorSwitch:true,layout:{mode:'full',simple:{hide:[],rowsMax:99}}};
const q=new URLSearchParams(location.search);
const pick=(key,saved,list,def)=>{const v=q.get(key)||(D.visitorSwitch?store.get(saved):null)||def;return list.includes(v)?v:def;};
let hero='arch'; // v98 一番上はアーチ型に決定（モザイク型はページに無い）
let layout=pick('layout','td-layout',['full','simple'],D.layout.mode);
let motion=q.get('motion')||(D.visitorSwitch?store.get('td-motion'):null)||'on';if(!['on','off'].includes(motion))motion='on';
const moving=()=>motion==='on'&&!reduce.matches;
// すっきり案：決めた段を隠し、商品の段は上から決めた数だけにする（消さずに隠すだけ。今のままに戻せる）
function applyLayout(){const simple=layout==='simple',hide=new Set(simple?D.layout.simple.hide:[]);
 root.classList.toggle('td-simple',simple);
 root.querySelectorAll('[data-td-sec]').forEach(el=>{el.classList.toggle('td-off',hide.has(el.dataset.tdSec));});
 const rows=root.querySelector('[data-td-sec="rows"]');
 if(rows){let n=0;[...rows.children].forEach(el=>{if(el.matches('.td-rows-head')||el.matches('.td-rows-more'))return;if(!el.hidden)n++;el.classList.toggle('td-off',simple&&!el.hidden&&n>D.layout.simple.rowsMax);});
  let more=rows.querySelector('.td-rows-more');
  if(simple&&n>D.layout.simple.rowsMax){if(!more){more=document.createElement('p');more.className='td-rows-more';more.innerHTML='<a href="category.html?g=all">ほかのカテゴリも見る <span aria-hidden="true">→</span></a>';rows.appendChild(more);}more.hidden=false;}
  else if(more)more.hidden=true;}}
function apply(){root.dataset.hero=hero;root.classList.toggle('no-motion',motion==='off');applyLayout();
 document.querySelectorAll('input[name="td-hero"]').forEach(i=>i.checked=i.value===hero);
 document.querySelectorAll('input[name="td-layout"]').forEach(i=>i.checked=i.value===layout);
 document.querySelectorAll('input[name="td-motion"]').forEach(i=>i.checked=i.value===motion);}
apply();
// 期間つきの段は placement-visibility.js があとから出す・隠す（hidden を付け外し）ので、そのたびに数え直す
{const rows=root.querySelector('[data-td-sec="rows"]');if(rows&&'MutationObserver' in window)new MutationObserver(()=>applyLayout()).observe(rows,{attributes:true,attributeFilter:['hidden'],subtree:true});}
const tw=document.querySelector('[data-td-tweaks]');
if(tw&&!D.visitorSwitch&&!q.has('tweaks'))tw.hidden=true;
if(tw){const btn=tw.querySelector('.td-tweaks-btn'),panel=tw.querySelector('.td-tweaks-panel');
 btn.addEventListener('click',()=>{const open=panel.hidden;panel.hidden=!open;btn.setAttribute('aria-expanded',String(open));});
 document.addEventListener('click',e=>{if(!panel.hidden&&!tw.contains(e.target)){panel.hidden=true;btn.setAttribute('aria-expanded','false');}});
 tw.addEventListener('change',e=>{const t=e.target;if(t.name==='td-hero'){hero=t.value;store.set('td-hero',hero);}if(t.name==='td-layout'){layout=t.value;store.set('td-layout',layout);}if(t.name==='td-motion'){motion=t.value;store.set('td-motion',motion);}apply();});}

/* 1b 一番上の写真：商品を選んだ枠は、いまの商品データ（Welcartにつながっていれば、その価格・在庫を重ねたあと）の写真を使う。
   商品が見つからない・写真が無いときは、ページに書いてある写真（OMSで選んだ代わりの画像）のまま */
if(window.ShopCatalog)root.querySelectorAll('img[data-td-product]').forEach(im=>{const id=im.dataset.tdProduct,p=ShopCatalog.get(id),fb=im.dataset.tdFallback;
 // 別の商品にまとめた（IDが変わる）・出さない商品は、その商品の写真にしない（代わりの画像のまま）
 const ok=p&&String(p.id)===String(id)&&p.active!==false&&p.image;
 const src=ok?p.image:fb;if(src&&im.getAttribute('src')!==src){im.src=src;if(ok&&im.alt)im.alt=p.title||im.alt;}});

/* 2 3つの方法 */
const tabs=[...root.querySelectorAll('[data-td-tab]')];
tabs.forEach(b=>b.addEventListener('click',()=>{tabs.forEach(x=>{x.classList.toggle('on',x===b);x.setAttribute('aria-selected',String(x===b));});
 root.querySelectorAll('[data-td-panel]').forEach(p=>{const on=p.dataset.tdPanel===b.dataset.tdTab;p.hidden=!on;p.classList.toggle('on',on);});}));

// フッターの3つのリンクと、従来の売れ筋へのブックマークを引き継ぐ。
const tabForHash={'#f1':'scene','#f2':'item','#f3':'budget'};
const sectionForHash={'#f1':'td-find','#f2':'td-find','#f3':'td-find','#td-find':'td-find','#rank':'td-rank','#td-rank':'td-rank'};
function openSectionHash(){
 const hash=location.hash;
 const section=document.getElementById(sectionForHash[hash]);
 if(!section||!section.getClientRects().length)return;
 const tab=tabForHash[hash];
 if(tab)tabs.find(button=>button.dataset.tdTab===tab)?.click();
 section.classList.add('in');
 const header=document.querySelector('header.hd');
 const align=()=>{
  const position=header&&getComputedStyle(header).position;
  const cover=position==='fixed'||position==='sticky'?Math.max(0,header.getBoundingClientRect().bottom):0;
  const top=scrollY+section.getBoundingClientRect().top-cover-12;
  if(Math.abs(top-scrollY)>1)scrollTo({top,behavior:'instant'});
 };
 align();
 // スクロールでスマホのヘッダーが固定・縮小した位置を使って合わせ直す。
 requestAnimationFrame(()=>requestAnimationFrame(()=>{if(location.hash===hash)align();}));
}
addEventListener('hashchange',openSectionHash);
addEventListener('pageshow',openSectionHash);
document.addEventListener('click',event=>{
 if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
 const link=event.target.closest('a[href]');
 // 同じフッターリンクを再度押しても hashchange は起きない。
 if(!link||link.href!==location.href||!sectionForHash[link.hash]||(link.target&&link.target!=='_self'))return;
 event.preventDefault();
 openSectionHash();
});

// モザイクの丸いナビの「予算」は予算のタブを開いてから移る
document.querySelectorAll('[data-td-go]').forEach(l=>l.addEventListener('click',()=>{const t=root.querySelector('[data-td-tab="'+l.dataset.tdGo+'"]');if(t)t.click();}));

// ヘッダーへの丸いナビの移動・Cartの数・透明なヘッダーは design-theme.js（茶色デザインの共通）

/* 3 スクロールで現れる */
const rev=[...root.querySelectorAll('.td-reveal')];
if('IntersectionObserver' in window){const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target);}}),{rootMargin:'0px 0px -8% 0px',threshold:.06});rev.forEach(r=>io.observe(r));}
else rev.forEach(r=>r.classList.add('in'));

/* 4 写真の小さな動き */
const archWrap=root.querySelector('.td-arch-wrap'),archImg=root.querySelector('.td-arch img');
if(archWrap&&archImg){root.querySelector('.td-hero-arch').addEventListener('pointermove',e=>{if(!moving()||!fine.matches)return;
 const r=archWrap.getBoundingClientRect(),x=(e.clientX-(r.left+r.width/2))/r.width,y=(e.clientY-(r.top+r.height/2))/r.height;
 archImg.style.setProperty('--px',(-x*14).toFixed(1)+'px');archImg.style.setProperty('--py',(-y*14).toFixed(1)+'px');});}
const studio=root.querySelector('.td-studio-ph img');
if(studio){let ticking=false;const par=()=>{ticking=false;if(!moving())return studio.style.setProperty('--par','0px');const r=studio.parentElement.getBoundingClientRect(),c=(r.top+r.height/2-innerHeight/2)/innerHeight;studio.style.setProperty('--par',(c*-36).toFixed(1)+'px');};
 addEventListener('scroll',()=>{if(!ticking){ticking=true;requestAnimationFrame(par);}},{passive:true});par();}

/* 5 結婚式の一日：ゆっくり横に流れる */
const rail=root.querySelector('.td-day-rail');
if(rail){const track=rail.querySelector('.td-day-track');
 // 端まで流れたら最初に戻れるよう、同じカードを後ろにもう1組つなげる（読み上げ・タブ移動はしない）
 [...track.children].forEach(c=>{const d=c.cloneNode(true);d.setAttribute('aria-hidden','true');d.tabIndex=-1;d.querySelectorAll('img').forEach(i=>i.loading='lazy');track.appendChild(d);});
 let hold=false,down=false,moved=false,sx=0,sl=0,last=0,acc=0;
 const half=()=>track.scrollWidth/2;
 function step(t){const dt=last?Math.min(t-last,60):16;last=t;
  if(moving()&&!hold&&!down&&rail.scrollWidth>rail.clientWidth+4){acc+=dt*.03;const n=Math.floor(acc);if(n){acc-=n;rail.scrollLeft+=n;}}
  if(rail.scrollLeft>=half())rail.scrollLeft-=half();requestAnimationFrame(step);}
 requestAnimationFrame(step);
 rail.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse')hold=true;});
 rail.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse')hold=false;});
 rail.addEventListener('touchstart',()=>{hold=true;clearTimeout(rail._t);},{passive:true});
 const release=()=>{clearTimeout(rail._t);rail._t=setTimeout(()=>hold=false,2500);};
 rail.addEventListener('touchend',release,{passive:true});rail.addEventListener('touchcancel',release,{passive:true});
 rail.addEventListener('focusin',()=>hold=true);rail.addEventListener('focusout',()=>hold=false);
 rail.querySelectorAll('img').forEach(i=>i.draggable=false);
 rail.addEventListener('pointerdown',e=>{if(e.pointerType!=='mouse'||e.button!==0)return;down=true;moved=false;sx=e.clientX;sl=rail.scrollLeft;});
 addEventListener('pointermove',e=>{if(!down)return;const dx=e.clientX-sx;if(!moved&&Math.abs(dx)>5){moved=true;rail.classList.add('dragging');}if(moved)rail.scrollLeft=sl-dx;});
 addEventListener('pointerup',()=>{if(!down)return;down=false;if(moved){rail.classList.remove('dragging');setTimeout(()=>moved=false,0);}});
 rail.addEventListener('click',e=>{if(moved){e.preventDefault();e.stopPropagation();}},true);
 // 縦のホイールはページのスクロールに使う（ここでは横に変えない）。横のホイール・トラックパッドはそのまま横に動く
}

/* 6 Ranking */
const C=window.ShopCatalog,rk=root.querySelector('#td-rank');
if(C&&rk){
 const list=rk.querySelector('.td-rank-list'),tabBox=rk.querySelector('.td-rank-tabs'),fl=rk.querySelector('.td-rank-float'),flImg=fl.querySelector('img');
 const groups=[{label:'総合',ids:(window.TOP_RANKING?.ids||[])}];
 // カテゴリ別：ページの下にある商品の段（今のトップと同じ並び）から順番を読む
 root.querySelectorAll('[data-td-rank]').forEach(w=>{const ids=[...new Set([...w.querySelectorAll('a[href*="item.html?id="]')].map(a=>new URL(a.getAttribute('href'),location.href).searchParams.get('id')))].filter(Boolean);if(ids.length)groups.push({label:w.dataset.tdRank,ids});});
 const sub=p=>p.category||'';
 function show(g){const items=g.ids.map(id=>C.get(id)).filter(Boolean).slice(0,10);
  list.innerHTML=items.map((p,i)=>'<li style="animation-delay:'+(i*40)+'ms"><a href="item.html?id='+esc(p.id)+'" data-img="'+esc(p.image)+'"><span class="no">'+String(i+1).padStart(2,'0')+'</span><img src="'+esc(p.image)+'" alt="" loading="lazy" width="44" height="44"><span class="nm">'+esc(p.title)+'<small>'+esc(sub(p))+'</small></span>'+(p.hasName?'<span class="tag">名入れ</span>':'<span class="tag none"></span>')+'<span class="pr">'+Number(p.price).toLocaleString('ja-JP')+'<small>円'+(p.skus&&p.skus.some(s=>s.price!==p.price)?'〜':'')+'</small></span></a></li>').join('');}
 tabBox.innerHTML=groups.map((g,i)=>'<button type="button" role="tab" aria-selected="'+(i?'false':'true')+'"'+(i?'':' class="on"')+'>'+esc(g.label)+'</button>').join('');
 tabBox.querySelectorAll('button').forEach((b,i)=>b.addEventListener('click',()=>{tabBox.querySelectorAll('button').forEach(x=>{x.classList.toggle('on',x===b);x.setAttribute('aria-selected',String(x===b));});show(groups[i]);}));
 show(groups[0]);
 // 行にマウスを乗せると、ほかの行を薄くして写真を浮かべる（スマホでは出さない）
 let fx=0,fy=0,tx=0,ty=0,raf=0;
 const loop=()=>{fx+=(tx-fx)*.18;fy+=(ty-fy)*.18;fl.style.left=fx+'px';fl.style.top=fy+'px';raf=Math.abs(tx-fx)+Math.abs(ty-fy)>.5?requestAnimationFrame(loop):0;};
 list.addEventListener('pointermove',e=>{if(!fine.matches)return;const a=e.target.closest('a');if(!a)return;
  const li=a.parentElement;if(!li.classList.contains('on')){list.querySelectorAll('li.on').forEach(x=>x.classList.remove('on'));li.classList.add('on');list.classList.add('hovering');if(flImg.getAttribute('src')!==a.dataset.img)flImg.src=a.dataset.img;fl.classList.add('on');}
  tx=e.clientX+90;ty=e.clientY-20;if(!fl.style.left){fx=tx;fy=ty;}if(!moving()){fx=tx;fy=ty;}if(!raf)raf=requestAnimationFrame(loop);});
 list.addEventListener('pointerleave',()=>{list.classList.remove('hovering');list.querySelectorAll('li.on').forEach(x=>x.classList.remove('on'));fl.classList.remove('on');});
}
})();

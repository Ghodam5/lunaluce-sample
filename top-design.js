/* v84 新トップ案（top-design.html だけで読む）。今のトップ（top.html）では読まない。
   1 Tweaks：一番上の写真（モザイク／アーチ）と動きの有無を切り替える（このブラウザに保存、?hero=arch でも開ける）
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

/* 1 Tweaks */
const q=new URLSearchParams(location.search);
let hero=q.get('hero')||store.get('td-hero')||'mosaic';if(!['mosaic','arch'].includes(hero))hero='mosaic';
let motion=q.get('motion')||store.get('td-motion')||'on';if(!['on','off'].includes(motion))motion='on';
const moving=()=>motion==='on'&&!reduce.matches;
function apply(){root.dataset.hero=hero;root.classList.toggle('no-motion',motion==='off');
 document.querySelectorAll('input[name="td-hero"]').forEach(i=>i.checked=i.value===hero);
 document.querySelectorAll('input[name="td-motion"]').forEach(i=>i.checked=i.value===motion);}
apply();
const tw=document.querySelector('[data-td-tweaks]');
if(tw){const btn=tw.querySelector('.td-tweaks-btn'),panel=tw.querySelector('.td-tweaks-panel');
 btn.addEventListener('click',()=>{const open=panel.hidden;panel.hidden=!open;btn.setAttribute('aria-expanded',String(open));});
 document.addEventListener('click',e=>{if(!panel.hidden&&!tw.contains(e.target)){panel.hidden=true;btn.setAttribute('aria-expanded','false');}});
 tw.addEventListener('change',e=>{const t=e.target;if(t.name==='td-hero'){hero=t.value;store.set('td-hero',hero);}if(t.name==='td-motion'){motion=t.value;store.set('td-motion',motion);}apply();});}

/* 2 3つの方法 */
const tabs=[...root.querySelectorAll('[data-td-tab]')];
tabs.forEach(b=>b.addEventListener('click',()=>{tabs.forEach(x=>{x.classList.toggle('on',x===b);x.setAttribute('aria-selected',String(x===b));});
 root.querySelectorAll('[data-td-panel]').forEach(p=>{const on=p.dataset.tdPanel===b.dataset.tdTab;p.hidden=!on;p.classList.toggle('on',on);});}));

// モザイクの丸いナビの「予算」は予算のタブを開いてから移る
root.querySelectorAll('[data-td-go]').forEach(l=>l.addEventListener('click',()=>{const t=root.querySelector('[data-td-tab="'+l.dataset.tdGo+'"]');if(t)t.click();}));

// モザイクの丸いナビのCartの数は、ヘッダーのカートの数（demo-cart.js が書き換える）をそのまま写す
const pillCnt=root.querySelector('.td-pill-cart b'),hdCnt=document.querySelector('.hd .cnt');
if(pillCnt&&hdCnt){const sync=()=>{pillCnt.textContent=hdCnt.textContent.trim()||'0';};sync();new MutationObserver(sync).observe(hdCnt,{childList:true,characterData:true,subtree:true});}

// PC幅：丸いナビをヘッダーの検索欄の位置へ移し、「さがす」を画面の左端、ロゴをその右に置く（共通ヘッダーのHTMLは変えない）
const hdPc=document.querySelector('header.hd .hd-pc'),pill=root.querySelector('.td-pill');
if(hdPc&&pill){const find=pill.querySelector('.td-pill-find'),logo=pill.querySelector('.td-pill-logo'),sbox=hdPc.querySelector('.sbox');
 if(find){find.classList.add('td-hd-find');hdPc.prepend(find);}
 if(logo)logo.remove();
 pill.classList.add('td-pill-hd');
 if(sbox)sbox.replaceWith(pill);else hdPc.querySelector('.logo')?.after(pill);
 document.body.classList.add('td-hd-pill');}
// ヘッダーは一番上では透明（下の茶色が見える）。スクロールしたら文字が読めるよう薄く色を敷く
const hdEl=document.querySelector('header.hd');
if(hdEl){let fr=0;const st=()=>{fr=0;hdEl.classList.toggle('td-hd-scrolled',scrollY>8);};st();addEventListener('scroll',()=>{if(!fr)fr=requestAnimationFrame(st);},{passive:true});}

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

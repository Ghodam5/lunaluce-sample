(()=>{'use strict';
const S=window.ShopServices,C=window.ShopCatalog;if(!S||!C)return;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const money=n=>n.toLocaleString('ja-JP')+'円';
function card(p,remove){return '<article class="service-product"><a href="item.html?id='+encodeURIComponent(p.id)+'">'+(p.image?'<img src="'+esc(p.image)+'" alt="" loading="lazy" width="160" height="130">':'')+'<h3>'+esc(p.title)+'</h3><p>'+money(p.price)+'<small> 税込</small></p></a>'+(remove?'<button type="button" data-unsave="'+p.id+'" aria-label="'+esc(p.title)+'をお気に入りから外す">お気に入りから外す</button>':'')+'</article>';}
function mountSaved(kind,parent,before){let sec=document.getElementById('saved-'+kind);if(!sec){sec=document.createElement('section');sec.id='saved-'+kind;sec.className='saved-area service-anchor';if(before)before.before(sec);else parent.append(sec);}const ids=S.ids(kind),products=ids.map(id=>C.get(id)).filter(Boolean),title=kind==='favorites'?'お気に入り商品':'最近見た商品';sec.innerHTML='<h2><img src="images/ui/'+(kind==='favorites'?'heart':'clock')+'.svg" alt="" width="36" height="36" style="vertical-align:middle;margin-right:8px">'+title+'</h2><p>このブラウザに保存した商品です。別の端末や実会員アカウントとは同期しません。</p>'+(products.length?'<div class="service-products">'+products.map(p=>card(p,kind==='favorites')).join('')+'</div>':'<div class="service-empty">'+(kind==='favorites'?'商品ページの「お気に入りに追加」から、気になる商品をまとめられます。':'商品ページを開くと、ここからもう一度見られます。')+' <a href="category.html?g=all">商品を探す ›</a></div>')+(kind==='recent'&&products.length?'<button type="button" class="saved-toggle" data-clear-recent>閲覧履歴を消す</button>':'');}
const main=document.querySelector('main'),isMember=!!document.getElementById('purchase-history'),item=document.getElementById('sample-item');let current=item&&C.get(new URLSearchParams(location.search).get('id')||'ecoflavor-104-101');
if(current&&document.getElementById('product-buy')){S.visit(current.id);const button=document.createElement('button');button.type='button';button.className='saved-toggle';button.id='favorite-product';document.getElementById('product-buy').before(button);button.addEventListener('click',()=>{if(!S.toggle(current.id)){button.textContent='保存できません。ブラウザの保存設定をご確認ください。';}});}
function saved(){if(isMember){const coupon=document.getElementById('member-coupons');mountSaved('favorites',main,coupon);mountSaved('recent',main,coupon);}const b=document.getElementById('favorite-product');if(b){const yes=S.ids('favorites').includes(current.id);b.textContent=yes?'♥ お気に入りに登録済み':'♡ お気に入りに追加';b.setAttribute('aria-pressed',String(yes));}}
saved();window.addEventListener('luna:saved-products',saved);window.addEventListener('storage',e=>{if(e.key?.startsWith('lunaluce-favorites')||e.key?.startsWith('lunaluce-recent'))saved();});
document.addEventListener('click',e=>{const remove=e.target.closest('[data-unsave]');if(remove)S.toggle(remove.dataset.unsave);if(e.target.closest('[data-clear-recent]'))S.clear('recent');});
if(isMember){const nav=document.querySelector('.account-nav');if(nav){nav.insertAdjacentHTML('beforeend','<a href="#saved-favorites">お気に入り</a><a href="#saved-recent">最近見た商品</a>');}}
// Current SKU display, grounded in the dated backup. Never changes the original master.
if(current){
 const form=document.getElementById('product-buy');
 if(form){
  const status=document.createElement('div'),feedback=document.getElementById('product-feedback');
  status.className='service-stock';
  const select=document.getElementById('product-sku');
  const liveBlock='Welcart検証店でこのSKUを購入できません。';
  form.before(status);
  function stock(){
   const st=S.stock(current,current.skus[select?Number(select.value):0]?.code);
   const source=st.live?'Welcart検証店の販売情報です。':esc(st.date||'未確認')+'のバックアップに基づく表示です。本番公開時に最新情報へ更新します。';
   status.innerHTML='<span class="product-state-tag'+(st.blocked?' blocked':'')+'">'+st.label+'</span><small>'+source+'</small>';
   for(const b of document.querySelectorAll('.pcbuy,.sticky-buy button')){
    b.disabled=st.blocked;
    b.setAttribute('aria-disabled',String(st.blocked));
   }
   if(st.blocked)feedback.textContent=st.live?liveBlock:'このSKUはバックアップ時点で販売を停止しています。別のタイプまたは商品をお選びください。';
   else if(st.live&&feedback.textContent===liveBlock)feedback.textContent='';
  }
  function refresh(){
   const pending=S.refreshStock(current);
   stock();
   pending.then(stock);
  }
  if(S.stock(current,current.skus[0]?.code).live){
   refresh();
   window.addEventListener('pageshow',event=>{if(event.persisted)refresh();});
  }else stock();
  select?.addEventListener('change',stock);
 }
}
function calendar(host,delta=0){const cfg=SITE_SETTINGS.calendar,oms=cfg.oms&&Array.isArray(cfg.oms.holidays)?cfg.oms:null,now=new Date(),d=new Date(now.getFullYear(),now.getMonth()+delta,1),y=d.getFullYear(),m=d.getMonth(),count=new Date(y,m+1,0).getDate(),base=cfg.base.split('&').map(v=>v.split('=')[1].split(',')),key=y+'-'+(m+1);let body='<tr>'+Array(d.getDay()).fill('<td></td>').join('');for(let day=1;day<=count;day++){const wd=new Date(y,m,day).getDay();let flag=base[Math.min(4,Math.floor((day-1)/7))]?.[wd]||'';if(cfg.exclude[key]?.includes(day))flag='';if(cfg.include[key]?.includes(day))flag='all';const iso=y+'-'+String(m+1).padStart(2,'0')+'-'+String(day).padStart(2,'0');if(oms&&iso>=oms.from&&iso<=oms.to)flag=oms.holidays.includes(iso)?'all':oms.halfDays.includes(iso)?'am':'';body+='<td class="'+(flag==='all'?'off':flag?'partial':'')+'" aria-label="'+(m+1)+'月'+day+'日 '+(flag==='all'?'休業':flag?'一部休業':'営業設定')+'">'+day+'</td>';if(wd===6&&day!==count)body+='</tr><tr>';}body+='</tr>';host.innerHTML='<div class="calendar-nav"><button type="button" aria-label="前の月">‹</button><b>'+y+'年'+(m+1)+'月</b><button type="button" aria-label="次の月">›</button></div><table><caption class="sr-only">営業日カレンダー</caption><thead><tr>'+['日','月','火','水','木','金','土'].map(x=>'<th scope="col">'+x+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody></table><p class="calendar-source">■ 休業日　<span style="color:#80580a">■ 一部休業</span><br>'+(oms?'営業日：'+oms.updatedAt+'更新':'本店の公開設定：'+cfg.fetchedAt+'取得')+'<br>最新のお知らせもご確認ください。</p>';host.querySelectorAll('button').forEach((b,i)=>b.addEventListener('click',()=>calendar(host,delta+(i?1:-1))));}
document.querySelectorAll('.cal').forEach(host=>calendar(host));
document.querySelectorAll('[data-safe-form]').forEach(form=>{
 const result=form.querySelector('.service-form-result');
 function clearResult(){result.textContent='';}
 form.addEventListener('submit',e=>e.preventDefault());
 form.addEventListener('input',clearResult);
 form.querySelector('[data-form-review]').addEventListener('click',()=>{
  clearResult();
  if(!form.reportValidity())return;
  const p=form.elements.password,c=form.elements.password_confirmation;
  if(p&&c&&p.value!==c.value){
   c.setCustomValidity('パスワードが一致していません');
   c.reportValidity();
   c.addEventListener('input',()=>c.setCustomValidity(''),{once:true});
   return;
  }
  result.textContent='入力内容を確認しました。接続準備中のため、送信・登録・保存は行っていません。';
 });
});
const shipping=document.getElementById('shipping-table');if(shipping)shipping.innerHTML='<table class="service-table"><thead><tr><th>お届け先</th><th>送料（税込）</th></tr></thead><tbody>'+SITE_SETTINGS.shipping.regions.map(x=>'<tr><th scope="row">'+x.name+'</th><td>'+(SITE_SETTINGS.shipping.verified&&Number.isFinite(x.fee)?money(x.fee):'本番の料金を確認中')+'</td></tr>').join('')+'</tbody></table>';
const bulk=document.getElementById('bulk-product');if(bulk){bulk.innerHTML=C.products.map(p=>'<option value="'+p.id+'">'+esc(p.title)+'</option>').join('');function price(){const p=C.get(bulk.value),q=Number(document.getElementById('bulk-qty').value);document.getElementById('bulk-result').textContent=Number.isInteger(q)&&q>0&&q<=999?money(S.unit(p,0,q))+' × '+q+(p.pack===50?'セット':'個')+' ＝ '+money(S.unit(p,0,q)*q)+'（税込・送料別）。数量別価格が未登録の商品は通常単価です。':'1〜999の整数で入力してください。';}bulk.addEventListener('change',price);document.getElementById('bulk-qty').addEventListener('input',price);price();}
const brands=document.getElementById('brand-filters');if(brands){const names=Object.keys(SITE_SETTINGS.brands);brands.innerHTML='<button type="button" class="chip" data-brand="all">すべて</button>'+names.map(n=>'<button type="button" class="chip" data-brand="'+esc(n)+'">'+esc(n)+'</button>').join('');function show(name){document.getElementById('brand-products').innerHTML=C.products.filter(p=>PRODUCT_SERVICES[p.id]?.brands.length&&(name==='all'||PRODUCT_SERVICES[p.id].brands.includes(name))).map(p=>card(p)).join('');brands.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.brand===name)));}brands.addEventListener('click',e=>{const b=e.target.closest('[data-brand]');if(b)show(b.dataset.brand);});show('all');}
const speed=document.getElementById('speed-products');if(speed){const products=C.products.filter(p=>PRODUCT_SERVICES[p.id]?.speed);speed.innerHTML=products.length?products.map(p=>card(p)).join(''):'<p class="service-empty">現在の279商品の中では、スピード対応の登録を確認できませんでした。ご使用日をお知らせいただき、対応できる商品をお問い合わせください。</p>';}
// Give existing guide pages a short visual entry without changing printable forms.
const guide=document.querySelector('.support-page:not(.service-page) .guide-content');if(guide&&!document.querySelector('.service-steps')){guide.insertAdjacentHTML('afterbegin','<div class="service-grid"><a class="service-card" href="shipping.html"><img src="images/ui/parcel.svg" alt="" width="52" height="52"><div><strong>お届け・送料を確認</strong><span>地域と商品の条件をチェック</span></div></a><a class="service-card" href="contact.html"><img src="images/ui/mail.svg" alt="" width="52" height="52"><div><strong>迷ったらご相談</strong><span>商品番号とご使用日を添えて</span></div></a></div>');}
})();

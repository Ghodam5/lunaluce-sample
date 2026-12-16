const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.resolve(__dirname,'..');
function env(denied=false){const map=new Map(),window={dispatchEvent(){},SITE_SETTINGS:{shipping:{verified:false,regions:[{name:'東海',fee:500}]}},PRODUCT_SERVICES:{'1':{sourceDate:'2026-11-12',skus:{a:{code:'2'}},tiers:[{min:10,unitPrice:80}],tiersVerified:false}}};const c={window,Event:class{},localStorage:{getItem(k){if(denied)throw Error();return map.get(k)},setItem(k,v){if(denied)throw Error();map.set(k,v)}}};vm.runInNewContext(fs.readFileSync(path.join(root,'site-services-core.js'),'utf8'),c);return {s:window.ShopServices,w:window,map};}
test('お気に入り・閲覧履歴はIDだけ・件数上限・重複なし・保存拒否時も安全',()=>{const {s,map}=env();s.toggle('1');assert.equal(s.ids('favorites')[0],'1');s.toggle('1');assert.equal(s.ids('favorites').length,0);for(let i=0;i<30;i++)s.visit(String(i));s.visit('29');assert.equal(s.ids('recent').length,12);assert.equal(s.ids('recent')[0],'29');assert.equal(new Set(s.ids('recent')).size,12);for(let i=1;i<=279;i++)s.toggle(String(i));assert.equal(s.ids('favorites').length,279);assert.ok(s.ids('favorites').includes('1'));s.clear('recent');assert.equal(s.ids('recent').length,0);assert.equal(s.ids('favorites').length,279);assert.equal(env(true).s.visit('1'),false);assert.equal(env(true).s.ids('recent').length,0);});
test('SKU販売停止・未確認送料・未確認割引を推測しない',()=>{const {s,w}=env(),p={id:'1',skus:[{code:'A',price:100}]};assert.equal(s.stock(p,'A').blocked,true);assert.equal(s.stock(p,'X').label,'販売状況を確認中');assert.equal(s.unit(p,0,20),100);w.PRODUCT_SERVICES['1'].tiersVerified=true;assert.equal(s.unit(p,0,20),80);assert.equal(s.unit(p,0,9),100);assert.equal(s.shipping('東海'),null);w.SITE_SETTINGS.shipping.verified=true;assert.equal(s.shipping('東海'),500);});
test('試算は数量・選択・単価変更で再確認を要求する',()=>{const {s,w}=env(),p={id:'1',skus:[{code:'A',price:100}]};w.ShopCatalog={get:()=>p};const rows=[{id:'1',sku:0,qty:2}];const a=s.signature(rows,{});rows[0].qty=3;assert.notEqual(s.signature(rows,{}),a);const b=s.signature(rows,{});p.skus[0].price=200;assert.notEqual(s.signature(rows,{}),b);assert.notEqual(s.signature(rows,{packing:true}),s.signature(rows,{}));});

test('接続準備中のフォームは入力変更・再確認で古い確認表示を消し、送信しない',()=>{
 const source=fs.readFileSync(path.join(root,'site-services-ui.js'),'utf8');
 for(const name of ['contact','login','register','survey']){
  const html=fs.readFileSync(path.join(root,name+'.html'),'utf8');
  assert.ok(html.includes('data-safe-form="'+name+'"'));
  const events={},result={textContent:''};
  let valid=true;
  const button={addEventListener(event,callback){events[event]=callback;}};
  const form={elements:{},reportValidity:()=>valid,
   addEventListener(event,callback){events[event]=callback;},
   querySelector(selector){return selector==='[data-form-review]'?button:result;}};
  const document={addEventListener(){},querySelector:()=>null,getElementById:()=>null,
   querySelectorAll:selector=>selector==='[data-safe-form]'?[form]:[]};
  const unavailable=()=>assert.fail('Network or storage used by '+name);
  vm.runInNewContext(source,{document,window:{ShopServices:{},ShopCatalog:{},addEventListener(){}},
   fetch:unavailable,XMLHttpRequest:unavailable,localStorage:{getItem:unavailable,setItem:unavailable}});
  events.click();
  assert.match(result.textContent,/送信・登録・保存は行っていません/);
  events.input();
  assert.equal(result.textContent,'',name+' input');
  events.click();
  valid=false;
  events.click();
  assert.equal(result.textContent,'',name+' invalid review');
  let canceled=false;
  events.submit({preventDefault(){canceled=true;}});
  assert.ok(canceled,name+' submit');
 }
});

test('Welcart検証店では同じSKUの変化を反映し、売切・失敗・SKUなしを購入可にしない',async()=>{
 const source=fs.readFileSync(path.join(root,'site-services-core.js'),'utf8');
 const p={id:'1',code:'hf61404'};
 const window={location:{origin:'https://methodic-ivory-capybara-47.hostingersite.com',pathname:'/renewal-demo/item.html'},
  PRODUCT_SERVICES:{'1':{skus:{hf61404:{code:'0'}}}}};
 let rows,fail=false,calls=0;
 window.fetch=async(url,options)=>{
  calls++;
  assert.equal(url,'/?lunaluce_sales_feed=1');
  assert.equal(options.cache,'no-store');
  if(fail)throw Error('offline');
  return {ok:true,text:async()=> 'window.WELCART_SALES='+JSON.stringify({ok:true,items:[{code:p.code,skus:rows}]})+';'};
 };
 vm.runInNewContext(source,{window,AbortSignal});
 const {stock,refreshStock}=window.ShopServices;
 assert.equal(stock(p,p.code).blocked,true);
 rows=[{code:p.code,status:0,stocknum:6,soldout:false}];
 await refreshStock(p);
 assert.equal(stock(p,p.code).blocked,false);
 rows=[{code:p.code,status:1,stocknum:1,soldout:false}];
 const pending=refreshStock(p);
 assert.equal(stock(p,p.code).blocked,true);
 await pending;
 assert.equal(stock(p,p.code).label,'残りわずか');
 rows=[{code:p.code,status:2,stocknum:0,soldout:true}];
 await refreshStock(p);
 assert.equal(stock(p,p.code).label,'売り切れ');
 assert.equal(stock(p,p.code).blocked,true);
 rows=[{code:'different',status:0,stocknum:6,soldout:false}];
 await refreshStock(p);
 assert.equal(stock(p,p.code).blocked,true);
 fail=true;
 await refreshStock(p);
 assert.equal(stock(p,p.code).blocked,true);
 window.location.origin='https://example.test';
 await refreshStock(p);
 assert.equal(calls,5);
 assert.equal(stock(p,p.code).blocked,false);
});

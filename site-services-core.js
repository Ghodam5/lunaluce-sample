/* サンプルの保存・販売設定。個人情報や認証情報は保存しない。 */
(()=>{'use strict';
const read=k=>{try{const x=JSON.parse(localStorage.getItem(k)||'[]');return Array.isArray(x)?x.filter(v=>typeof v==='string'&&/^\d+$/.test(v)).slice(0,k===keys.recent?12:1000):[];}catch{return [];}};
const keys={favorites:'lunaluce-favorites-v1',recent:'lunaluce-recent-v1'};
function write(k,ids){try{localStorage.setItem(keys[k],JSON.stringify([...new Set(ids)].slice(0,k==='recent'?12:1000)));window.dispatchEvent(new Event('luna:saved-products'));return true;}catch{return false;}}
// 検証店の公開フィードで照合済みの2商品だけを対象にする。
const qaOrigin='https://methodic-ivory-capybara-47.hostingersite.com';
const qaCodes=new Set(['hf61404','kashi-xmas']);
const qaStock=p=>window.location?.origin===qaOrigin&&window.location.pathname.startsWith('/renewal-demo/')&&qaCodes.has(p.code);
const unconfirmed=()=>({label:'在庫を確認できません',blocked:true});
let feedItems=null,stockRequest=0;
async function refreshStock(p){
 if(!qaStock(p))return;
 const request=++stockRequest;
 feedItems=null;
 try{
  const response=await window.fetch('/?lunaluce_sales_feed=1',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)});
  if(!response.ok) return;
  const content=await response.text();
  const payload=content.match(/^\s*window\.WELCART_SALES\s*=\s*(\{[\s\S]*\})\s*;?\s*$/);
  if(!payload)return;
  const result=JSON.parse(payload[1]);
  if(request===stockRequest&&result.ok===true&&Array.isArray(result.items))feedItems=result.items;
 }catch{
  // 値を取得できないときは静的な在庫で購入可と表示しない。
 }
}
function liveStock(p,sku){
 const products=feedItems?.filter(item=>item?.code===p.code);
 const matches=products?.length===1&&Array.isArray(products[0].skus)
  ?products[0].skus.filter(item=>item?.code===sku):[];
 const row=matches.length===1?matches[0]:null;
 if(!row)return unconfirmed();
 if(row.soldout===true||row.status===2||row.stocknum===0)return {code:'2',label:'売り切れ',blocked:true};
 if(row.soldout!==false||![0,1].includes(row.status)||!Number.isSafeInteger(row.stocknum)||row.stocknum<1)return unconfirmed();
 return {code:String(row.status),label:row.status===1?'残りわずか':'在庫あり',blocked:false};
}
const svc={refreshStock,ids:kind=>read(keys[kind]),toggle(id){const a=read(keys.favorites);return write('favorites',a.includes(id)?a.filter(x=>x!==id):[id,...a]);},visit(id){return write('recent',[id,...read(keys.recent).filter(x=>x!==id)]);},clear(kind){return write(kind,[]);},stock(p,sku){if(qaStock(p))return {...liveStock(p,sku),live:true};const row=window.PRODUCT_SERVICES?.[p.id];const s=row?.skus?.[String(sku).toLowerCase()];const code=s?.code;return {code,label:({'0':'在庫あり','1':'残りわずか','2':'売り切れ','3':'入荷待ち','4':'販売終了'})[code]||'販売状況を確認中',blocked:['2','3','4'].includes(code),date:row?.sourceDate};},unit(p,index,qty){const sku=p.skus[index]||p.skus[0],tiers=window.PRODUCT_SERVICES?.[p.id];let n=sku.price;if(tiers?.tiersVerified)for(const t of [...tiers.tiers].sort((a,b)=>a.min-b.min))if(qty>=t.min&&(!t.sku||t.sku===sku.code))n=t.unitPrice;return n;},signature(rows,options){const prices=rows.map(r=>{const p=window.ShopCatalog?.get(r.id);return p?svc.unit(p,r.sku,r.qty):null;});const s=JSON.stringify([rows,options||{},prices]);let h=2166136261;for(let i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619);return (h>>>0).toString(16);},shipping(region){const c=window.SITE_SETTINGS?.shipping;const r=c?.regions.find(x=>x.name===region);return c?.verified&&Number.isFinite(r?.fee)?r.fee:null;}};
window.ShopServices=Object.freeze(svc);
})();

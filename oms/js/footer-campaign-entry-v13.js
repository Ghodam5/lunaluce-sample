/* New OMS site builder only; no publish, data writes, auth changes or external access. */
(()=>{
 'use strict';
 const HOST='oms-v2.srv2050136.hstgr.cloud';
 if(location.hostname!==HOST||location.protocol!=='https:'||!/^\/oms\/(?:index\.html)?$/.test(location.pathname))return;
 const ID='luna-footer-campaign-v13';
 function install(){
  const tab=document.querySelector('[data-part="tab-builder"]');
  if(!tab||tab.querySelector('#'+ID))return;
  const lead=[...tab.children].find(n=>n.matches('.builder-lead'));
  if(!lead)return; // Fail closed when the verified UI structure changes.
  const row=document.createElement('p');row.id=ID;row.className='builder-lead';
  const link=document.createElement('a');link.href='/oms/campaign-editor-v13.html';link.target='_blank';link.rel='noopener';
  link.textContent='フッターのキャンペーン管理 ↗';
  const help=document.createElement('small');help.textContent='　8点編集・下書き保存。ここからサイトへの公開は行いません。';
  row.append(link,help);lead.after(row);
 }
 let pending=false;
 function queue(){
  if(pending)return;pending=true;
  queueMicrotask(()=>{pending=false;install();});
 }
 function start(){
  const app=document.getElementById('app');if(!app)return;
  install();new MutationObserver(queue).observe(app,{childList:true,subtree:true});
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});
 else start();
})();

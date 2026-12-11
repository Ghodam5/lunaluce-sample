/* New OMS site builder only; no publish, data writes, auth changes or external access. */
/* サイトビルダーの中に「キャンペーン編集」の入口を出す。編集画面の「サイトビルダーに戻る」は /oms/#builder に戻り、ここでサイトビルダーのタブを開き直す。 */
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
  const row=document.createElement('div');row.id=ID;
  row.style.cssText='display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin:0 0 14px;padding:10px 14px;border:1px solid #e2d5c8;border-radius:10px;background:#fbf7f2';
  const title=document.createElement('strong');title.textContent='キャンペーンページ（開催中のキャンペーン）';
  const link=document.createElement('a');link.href='/oms/campaign-editor-v13.html';
  link.textContent='キャンペーンの編集を開く →';
  link.style.cssText='display:inline-block;padding:7px 14px;border-radius:8px;background:#674439;color:#fff;font-weight:650;text-decoration:none';
  const help=document.createElement('small');help.textContent='8枚のバナーの編集・下書き保存。ここからサイトへの公開は行いません。編集画面の「サイトビルダーに戻る」でここへ戻れます。';
  help.style.cssText='flex-basis:100%;color:#64534b';
  row.append(title,link,help);lead.after(row);
 }
 // 編集画面から戻ってきたとき（/oms/#builder）は、サイトビルダーのタブを開く
 function openBuilderFromHash(){
  if(location.hash!=='#builder')return true;
  const btn=document.querySelector('[data-action="switch-tab"][data-tab="builder"]');
  if(!btn)return false;
  btn.click();
  history.replaceState(null,'',location.pathname+location.search);
  return true;
 }
 let pending=false,hashDone=false;
 function queue(){
  if(pending)return;pending=true;
  queueMicrotask(()=>{pending=false;if(!hashDone)hashDone=openBuilderFromHash();install();});
 }
 function start(){
  const app=document.getElementById('app');if(!app)return;
  hashDone=openBuilderFromHash();install();new MutationObserver(queue).observe(app,{childList:true,subtree:true});
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});
 else start();
})();

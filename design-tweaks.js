(()=>{'use strict';
 const key='luna-top-design-v1';
 const defaults={palette:'sakura',font:'mincho',hero:'original',card:'glass'};
 let state={...defaults};
 try{const saved=JSON.parse(localStorage.getItem(key)||'{}');for(const k of Object.keys(defaults))if(typeof saved[k]==='string')state[k]=saved[k];}catch(_){}
 const panel=document.createElement('details');panel.className='design-tweaks';
 panel.innerHTML='<summary>デザイン調整</summary><div class="design-tweaks-body"><p>このブラウザで見え方を切り替えます。</p><label>配色<select data-setting="palette"><option value="sakura">さくら</option><option value="ivory">アイボリー</option><option value="sage">セージ</option><option value="original">元の配色</option></select></label><label>見出し<select data-setting="font"><option value="mincho">明朝</option><option value="gothic">ゴシック</option></select></label><label>メイン写真<select data-setting="hero"><option value="original">FLAVOR</option><option value="rose">プチギフト</option><option value="gift">贈りもの</option></select></label><label>カード<select data-setting="card"><option value="glass">ガラス風</option><option value="plain">プレーン</option><option value="arch">アーチ</option></select></label><button type="button" data-reset>初期設定に戻す</button></div>';
 document.body.append(panel);
 const root=document.documentElement;
 const image=()=>document.querySelector('.main-bn .ph img');
 let original;
 function apply(){for(const [k,v] of Object.entries(state))root.dataset['design'+k[0].toUpperCase()+k.slice(1)]=v;panel.querySelectorAll('select').forEach(el=>{el.value=state[el.dataset.setting]||defaults[el.dataset.setting];});const img=image();if(img){if(!original)original={src:img.getAttribute('src'),srcset:img.getAttribute('srcset'),alt:img.alt};const alternatives={rose:['images/1824.jpg','プチギフト'],gift:['images/pb-goen.jpg','名入れプチギフト']};const selected=alternatives[state.hero];if(selected){img.removeAttribute('srcset');img.src=selected[0];img.alt=selected[1];}else{img.src=original.src;img.alt=original.alt;if(original.srcset)img.setAttribute('srcset',original.srcset);else img.removeAttribute('srcset');}}}
 panel.addEventListener('change',e=>{if(!e.target.matches('select'))return;state[e.target.dataset.setting]=e.target.value;try{localStorage.setItem(key,JSON.stringify(state));}catch(_){}apply();});
 panel.querySelector('[data-reset]').addEventListener('click',()=>{state={...defaults};try{localStorage.removeItem(key);}catch(_){}apply();});
 apply();
})();

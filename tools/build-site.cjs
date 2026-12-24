const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),src=path.join(root,'site-src');
const read=p=>fs.readFileSync(p,'utf8').replace(/\r\n/g,'\n');
const digest=p=>crypto.createHash('sha256').update(read(p)).digest('hex');
const args=new Set(process.argv.slice(2));
const styleFiles=require('./styles.cjs').build(args.has('--check'));
const pageContract=require('./page-contract.cjs'),contract=pageContract.load(root);
require('./components.cjs').check();
require('./notice-templates.cjs').build(args.has('--check'));require('./product-layout.cjs').build(args.has('--check'));require('./site-texts.cjs').build(args.has('--check'));require('./store-info.cjs').build(args.has('--check'));require('./top-design.cjs').build(args.has('--check'));
require('./products.cjs').build(args.has('--check'));
require('./home-sections.cjs').build(args.has('--check'));
require('./site-content.cjs').build(args.has('--check'));
pageContract.checkScripts(root);
const version=JSON.parse(read(path.join(src,'version.json'))).version;
if(!Number.isSafeInteger(version)||version<1)throw Error('Invalid version');
const pages=JSON.parse(read(path.join(src,'pages.json')));
const sharedFiles=[...new Set(fs.readdirSync(path.join(src,'shared')).filter(f=>f.endsWith('.html')).map(f=>'site-src/shared/'+f).concat(['header-scroll.js','hscroll.js','catico.js','notes-resize.js','navigation-position.js','page-share.js','site-services-core.js','site-services-ui.js','rail-controls.js','placement-visibility.js','pilot-inputs.js','touch-guard.js','site-src/styles/manifest.json','site-src/page-contract.json'],styleFiles).concat(fs.readdirSync(path.join(root,'images/social')).filter(f=>f.endsWith('.svg')).map(f=>'images/social/'+f)))];
const hashes=Object.fromEntries(sharedFiles.sort().map(f=>[f,digest(path.join(root,f))]));
const lock=path.join(src,'shared.lock.json');
if(args.has('--update-shared-lock'))fs.writeFileSync(lock,JSON.stringify(hashes,null,2)+'\n');
if(!fs.existsSync(lock))throw Error('Common parts lock missing');
const expected=JSON.parse(read(lock));
const changed=Object.keys({...hashes,...expected}).filter(k=>hashes[k]!==expected[k]);
if(changed.length)throw Error('共通部分が変更されています。林さんの指示対象か確認してください。承認済みの共通変更だけ --update-shared-lock で記録します:\n'+changed.join('\n'));
function render(text,vars,stack=[]){
 text=text.replace(/{{@\s*([a-z0-9-]+\/[a-z0-9-]+)\s*}}/g,(_,name)=>{if(stack.includes('@'+name))throw Error('Recursive section '+name);return render(read(path.join(src,'sections',name+'.html')),vars,[...stack,'@'+name]);});
 text=text.replace(/{{>\s*([\w-]+)\s*}}/g,(_,name)=>{if(stack.includes(name))throw Error('Recursive include '+name);const p=path.join(src,'shared',name+'.html');return render(read(p),vars,[...stack,name]);});
 text=text.replace(/{{#(\w+)}}([\s\S]*?){{\/\1}}/g,(_,k,body)=>vars[k]?body:'');
 function value(k,chain=[]){if(!(k in vars))throw Error('Unknown variable '+k);if(chain.includes(k))throw Error('Recursive variable '+k);return String(vars[k]).replace(/{{(\w+)}}/g,(_,name)=>value(name,[...chain,k]));}
 text=text.replace(/{{(\w+)}}/g,(_,k)=>value(k));
 if(/{{[>@#/]/.test(text))throw Error('Unresolved template');return text;
}
// v75 表示速度対策：ページが読むCSS（編集元・生成物は今まで通り別々のファイル）を、公開するHTMLでは1つにまとめて読む。
// まとめたリンクには中身のCSS名を data-bundle に書き、決まりの確認（page-contract）はそれを元の並びに戻して行う。まとめたファイルは bundles/ に中身の指紋の名前で置き、同じ組み合わせのページは同じファイルを使う。
// bundles/ は1つ下のフォルダなので、CSSの中の写真の場所には ../ を付ける。
const bundleDir=path.join(root,'bundles'),bundles=new Map(),cssLink=/<link rel="stylesheet" href="([a-z0-9-]+\.css)\?v=\d+">/g;
function bundleCss(html){
 const end=html.indexOf('</head>'),head=html.slice(0,end),files=[...head.matchAll(cssLink)].map(m=>m[1]);
 if(files.length<2)return html;
 const text=files.map(f=>'/* '+f+' */\n'+read(path.join(root,f)).replace(/url\((["']?)(?![a-z][a-z0-9+.-]*:|\/|#)([^)"']+)\1\)/gi,(_,q,u)=>'url('+q+'../'+u+q+')')).join('\n');
 const name='bundles/'+crypto.createHash('sha256').update(text).digest('hex').slice(0,12)+'.css';bundles.set(name,text);
 if(!args.has('--check')){if(!fs.existsSync(bundleDir))fs.mkdirSync(bundleDir);const dest=path.join(root,name);if(!fs.existsSync(dest)||read(dest)!==text)fs.writeFileSync(dest,text);}
 let first=true;return head.replace(cssLink,()=>first?(first=false,'<link rel="stylesheet" href="'+name+'?v='+version+'" data-bundle="'+files.map(f=>f+'?v='+version).join(' ')+'">'):'')+html.slice(end);
}
// v98 送料無料の金額は本文に数字を書かず、OMSの「お店の案内・送料・税率」（store-info.json）の値を差し込む（{{storeFree}}＝20,000 など、{{storeFreeBasis}}＝税別/税込）
const storeShip=JSON.parse(read(path.join(src,'store-info.json'))).shipping;
const storeVars={storeFreeAmount:storeShip.freeThreshold,storeFree:Number(storeShip.freeThreshold).toLocaleString('ja-JP'),storeFreeBasis:storeShip.freeBasis==='excl'?'税別':'税込'};
let stale=[];for(const [file,settings] of Object.entries(pages)){
 if(path.basename(file)!==file||!file.endsWith('.html'))throw Error('Invalid page path');
 const source=read(path.join(src,'pages',file));
 pageContract.checkSource(file,source,contract);
 if(!source.includes('{{> services-head}}')||!source.includes('{{> services-script}}'))throw Error('サイト共通サービスが不足しています: '+file);
 if(!source.includes('{{> share-head}}')||!source.includes('{{> share-script}}'))throw Error('SNS共通パーツが不足しています: '+file);
 let out=render(source,{stripAttributes:'',...storeVars,...settings,version});
 // トップのメッセージのカード（site-src/home-promos の kind: message）は最初からページに書く（見出しを検索に読ませるため）
 if(out.includes('<!--home-message-cards-->'))out=out.replace('<!--home-message-cards-->',()=>require('./home-message.cjs').html(require('./promos.cjs').load(),{pageHasH1:out.includes('<!--td-hero-->')}));
 // 新トップ案の一番上の写真（site-src/top-design.json、OMSの「新トップの一番上」）も最初からページに書く
 if(out.includes('<!--td-hero-->'))out=out.replace('<!--td-hero-->',()=>require('./top-design.cjs').heroHtml());
 // 「説明と見比べ」のリンクは、OMSで出さないにしたら全ページから外す（ページ index.html は残す。v94）
 if(!require('./top-design.cjs').sampleGuide())out=out.replace(/｜<a href="index\.html">説明と見比べ<\/a>/g,'');
 out=require('./top-design.cjs').withCampaignLabel(out);
 // v98 茶色のページは、キャンペーンの入口の文字を最初から「開催中のキャンペーン」等（OMSの言葉）にする（JSが動く前・検索で「5円でご縁」だけが説明なしに出ないように）
 if(/<body class="[^"]*\btd-theme\b/.test(out)){const w=require('./top-design.cjs').campaignLabel();out=out.replace(/(<a class="cp-fav"[^>]*>(?:<svg[\s\S]*?<\/svg>)?<span class="l[fs]">)5円でご縁キャンペーン/g,(_,pre)=>pre+w).replace(/(<span class="l[fs]">)5円でご縁キャンペーン/g,(_,pre)=>pre+w);}
 // v98 見本（GitHub Pages・VPSの検証先）は検索に出さない。公開用（tools/build-release.cjs）ではこの行を消す
 out=out.replace(/<head>/,'<head><meta name="robots" content="noindex,nofollow" data-sample-only>');
 // v98 商品カードの名前を整え（★・社内の4桁番号を外す）、入数が分かる商品は1個あたりの値段を書く（product-display.js と同じ決まり。商品データは変えない）
 {const D=require('../product-display.js');out=out.replace(/(<a class="prod"(?:(?!<\/a>)[\s\S])*?<h3>)([^<]*)(<\/h3><div class="price">)([\d,]+)(円<small> 税込<\/small>)/g,(_,a,t,b,pr,c)=>a+D.name(t)+b+pr+c+D.perUnitHtml(t,Number(pr.replace(/,/g,''))));out=out.replace(/(<a class="prod"[^>]*><div class="ph"><img [^>]*?alt=")([^"]*)/g,(_,a,t)=>a+D.name(t));}
 // 既に配信済みのv109の送料関連JSと旧キャッシュを区別する。
 if(version===109)out=out.replace(/((?:src)="(?:site-settings|store-info-data|cart-page|item-page)\.js\?v=109)"/g,'$1&amp;ship=3980incl-r1"');
 // v109のうちに直したヘッダーの部品も、ブラウザに残った前のファイルを使わせない。
 if(version===109)out=out.replace(/(src="(?:design-theme(?:-boot)?|header-scroll)\.js\?v=109)"/g,'$1&amp;hd=r2"');
 out=bundleCss(out);
 pageContract.checkRendered(file,out,contract,root);
 const dest=path.join(root,file);
 if(args.has('--check')){if(!fs.existsSync(dest)||read(dest)!==out)stale.push(file);}
 else if(!fs.existsSync(dest)||read(dest)!==out)fs.writeFileSync(dest,out);
}
if(args.has('--check'))for(const [name,text] of bundles){const dest=path.join(root,name);if(!fs.existsSync(dest)||read(dest)!==text)stale.push(name);}
for(const f of fs.existsSync(bundleDir)?fs.readdirSync(bundleDir):[]){const name='bundles/'+f;if(bundles.has(name))continue;if(args.has('--check'))stale.push(name+'（使われていない）');else fs.unlinkSync(path.join(bundleDir,f));}
const orphan=fs.readdirSync(root).filter(f=>f.endsWith('.html')&&!(f in pages));if(orphan.length)throw Error('Page config missing: '+orphan.join(','));
if(stale.length)throw Error('生成HTMLと編集元が不一致です。node tools/build-site.cjs を実行してください:\n'+stale.join('\n'));
console.log((args.has('--check')?'確認':'生成')+'完了：'+Object.keys(pages).length+'ページ／v'+version+'（共通部分の保護も一致）');

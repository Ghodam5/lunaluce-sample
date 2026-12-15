// Real Chromium, actual work.html and isolated test work.js, synthetic users only.
const { chromium }=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http'),cp=require('node:child_process');
const {once}=require('node:events');
(async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'oms-qr-browser-'));
  let browser, server, work;
  try {
    fs.writeFileSync(path.join(dir,'auth.json'),JSON.stringify({users:[
      {name:'testworker',role:'worker',createdAt:'test'}, {name:'testother',role:'worker',createdAt:'test'}]}));
    const port=19500+Math.floor(Math.random()*1000);
    work=cp.spawn(process.execPath,[path.resolve(process.env.OMS_QA_WORK_JS)],{env:{...process.env,WORK_PORT:String(port),AUTH_DIR:dir},stdio:['ignore','pipe','inherit']});
    await Promise.race([once(work.stdout,'data'),once(work,'exit').then(()=>{throw Error('work failed to start')})]);
    const request=async(p,method='GET',body,role='admin',user='testadmin')=>{
      const r=await fetch('http://127.0.0.1:'+port+'/work-api'+p,{method,headers:{'content-type':'application/json','x-oms-user':user,'x-oms-role':role,'x-forwarded-host':'oms.test',origin:'http://oms.test'},body:body?JSON.stringify(body):undefined});
      return {status:r.status,body:await r.json()};
    };
    for(const id of ['QR-A','QR-B']){
      assert.equal((await request('/card','POST',{card:{id,productName:id==='QR-A'?'OWN-PRODUCT':'OTHER-PRODUCT',steps:[{id:'pick',label:'Pick'}]}})).status,200);
    }
    const assign=async(id,worker,action='assign')=>{
      const r=await request('/qr-assignments?ids='+id);
      assert.equal((await request('/qr-assignments','POST',{action,worker,expected:r.body.assignments})).status,200);
    };
    await assign('QR-A','testworker'); await assign('QR-B','testother');
    server=http.createServer(async(req,res)=>{
      try{
        const u=new URL(req.url,'http://localhost');
        if(u.pathname==='/admin-fixture'){res.writeHead(200,{'content-type':'text/html'});res.end('<main id="qr-form"></main><p id="result"></p>');return;}
        if(u.pathname.startsWith('/work-api/')||u.pathname.startsWith('/admin-api/')){
          const chunks=[];for await(const c of req)chunks.push(c);
          const body=chunks.length?JSON.parse(Buffer.concat(chunks)):undefined;
          const isAdmin=u.pathname.startsWith('/admin-api/');
          const r=await request(u.pathname.replace(/^\/(?:work|admin)-api/,'')+u.search,req.method,body,isAdmin?'admin':'worker',isAdmin?'testadmin':'testworker');
          res.writeHead(r.status,{'content-type':'application/json'});res.end(JSON.stringify(r.body));return;
        }
        const p=path.resolve(__dirname,'..','.'+u.pathname);
        assert.ok(p.startsWith(path.resolve(__dirname,'../oms')+path.sep));
        const ext=path.extname(p),ct={'.js':'application/javascript','.css':'text/css','.html':'text/html'}[ext]||'application/octet-stream';
        res.writeHead(200,{'content-type':ct});res.end(fs.readFileSync(p));
      }catch{res.writeHead(404);res.end();}
    });
    server.listen(0,'127.0.0.1');await once(server,'listening');
    browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
    const adminPage=await browser.newPage();
    await adminPage.goto('http://127.0.0.1:'+server.address().port+'/admin-fixture');
    await adminPage.addScriptTag({path:path.join(__dirname,'../oms/js/52-work-log.js')});
    await adminPage.evaluate(()=>{
      window.state={me:{role:'admin'}};
      window.workApi=async(method,p,body)=>{
        const r=await fetch('/admin-api'+p,{method,headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined}),v=await r.json();
        if(!r.ok||!v.ok)throw Error(v.error);return v;
      };
      // Fixture cards were already created through actual server.
      window.sendWorkCard=async()=>true;
      mountQrAssignment(document.getElementById('qr-form'),[{id:'QR-A'}],document.getElementById('result'));
    });
    await adminPage.getByRole('button',{name:'担当解除'}).click();
    await adminPage.getByText('担当を解除しました。',{exact:true}).waitFor();
    await adminPage.getByRole('combobox',{name:'QR作業担当'}).selectOption('testworker');
    await adminPage.getByRole('button',{name:'担当登録'}).click();
    await adminPage.getByText('担当を登録しました。担当作業員がQRで開けます。',{exact:true}).waitFor();
    const page=await browser.newPage({viewport:{width:390,height:844}});
    const url='http://127.0.0.1:'+server.address().port+'/oms/work.html';
    await page.goto(url+'?o=QR-A&l=QR-A,QR-B');
    await page.getByRole('heading',{name:'OWN-PRODUCT'}).waitFor();
    assert.doesNotMatch(await page.locator('#app').innerText(),/QR-B|OTHER-PRODUCT/);
    await page.getByRole('button',{name:'終わった',exact:true}).click();
    await page.getByRole('button',{name:'取り消す',exact:true}).waitFor();
    await page.locator('#cm-text').fill('Fixture comment');
    await page.getByRole('button',{name:'送る',exact:true}).click();
    await page.getByText('Fixture comment',{exact:true}).waitFor();
    await assign('QR-A',null,'release');
    await page.getByRole('button',{name:'最新にする'}).click();
    await page.getByText('この注文は現在の担当ではありません。',{exact:true}).waitFor();
    assert.doesNotMatch(await page.locator('#app').innerText(),/OWN-PRODUCT|Fixture comment/);
    await page.goto(url+'?o=QR-B');
    await page.getByText('この注文は現在の担当ではありません。',{exact:true}).waitFor();
    assert.doesNotMatch(await page.locator('#app').innerText(),/OTHER-PRODUCT/);
    console.log('PASS: admin QR assignment UI, QR landing, scoped list, step, comment and revocation in Chromium');
  }finally{if(browser)await browser.close();if(server)server.close();if(work)work.kill();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});

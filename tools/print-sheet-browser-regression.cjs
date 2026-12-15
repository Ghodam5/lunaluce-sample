// Optional end-to-end check; run with Playwright, Chromium and pdftotext installed.
// Uses a local HTML/JS fixture only, no real OMS account or customer data.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
(async () => {
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'oms-print-pdf-'));
  const browser=await chromium.launch({...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {}),headless:true,args:['--no-sandbox']});
  try {
    const page=await browser.newPage();
    await page.setContent('<button id="open">open</button>');
    await page.addScriptTag({path:path.join(__dirname,'../oms/js/56-label-sheet.js')});
    await page.evaluate(()=>{
      window.escapeHtml=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
      const values={cols:1,rows:3,width:91,height:55,left:15,top:8,gapX:4,gapY:3,size:11};
      const options={paper:'A5',kind:'seal',family:'sans',heading:''};
      let signature='OLD-TEST';
      window.mode='OLD-TEST';
      const layout=text=>printSheetLayout(values,[text,text],options);
      document.querySelector('#open').onclick=()=>{
        window.testWin=openPrintSheetWindow();
        printSheetPreview(layout(signature),window.testWin,async()=>{
          if(window.mode==='REVOKED') throw Error('担当解除');
          if(window.mode!==signature){signature=window.mode;return layout(signature);}
          return null;
        });
      };
    });
    const [popup]=await Promise.all([page.waitForEvent('popup'),page.click('#open')]);
    await popup.locator('button').waitFor();
    const pdfText=async (p,name)=>{
      const file=path.join(tmp,name+'.pdf');
      await p.pdf({path:file,preferCSSPageSize:true,printBackground:true});
      return execFileSync('pdftotext',[file,'-'],{encoding:'utf8'});
    };
    assert.doesNotMatch(await pdfText(popup,'locked-before'),/OLD-TEST/);
    await page.evaluate(()=>{window.mode='NEW-TEST';});
    await popup.getByRole('button').click();
    await popup.locator('main').getByText('NEW-TEST',{exact:true}).first().waitFor();
    assert.equal(await popup.locator('main').getByText('NEW-TEST',{exact:true}).count(),2);
    assert.doesNotMatch(await pdfText(popup,'locked-after-change'),/NEW-TEST/);
    // Capture the real authorized print DOM synchronously at window.print, then render
    // that exact markup as a Chromium PDF (no OS printer dialog in headless Chromium).
    await popup.evaluate(()=>{window.print=()=>{window.printedMarkup=document.documentElement.outerHTML;};});
    await popup.getByRole('button').click();
    const markup=await popup.evaluate(()=>window.printedMarkup);
    assert.match(markup,/oms-print-authorized/);
    const captured=await browser.newPage();
    await captured.setContent(markup);
    const printed=await pdfText(captured,'authorized');
    assert.equal((printed.match(/NEW-TEST/g)||[]).length,2);
    assert.doesNotMatch(printed,/OLD-TEST/);
    assert.doesNotMatch(await pdfText(popup,'locked-again'),/NEW-TEST/);
    await page.evaluate(()=>{window.mode='REVOKED';});
    await popup.getByRole('button').click();
    assert.equal(await popup.locator('main').innerText(),'');
    assert.equal(await popup.getByRole('button').isDisabled(),true);
    assert.doesNotMatch(await pdfText(popup,'revoked'),/NEW-TEST|OLD-TEST/);
    console.log('PASS: Chromium print CSS, updated PDF content & quantity, confirmation and revoked preview');
  } finally {await browser.close();fs.rmSync(tmp,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});

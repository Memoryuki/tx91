const {chromium,firefox}=require('/home/aooster/hapi-custom/node_modules/playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
(async()=>{
 const ff=process.env.TEST_BROWSER==='firefox',base=process.env.TEST_BASE||'https://tx91.memoryuki.cn';
 const browser=await(ff?firefox:chromium).launch({headless:true,...(ff?{executablePath:'/home/aooster/.cache/ms-playwright/firefox-1539/firefox/firefox'}:{})});
 try{
  const context=await browser.newContext({viewport:{width:1280,height:900}}),p=await context.newPage(),errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  await context.addInitScript(()=>{localStorage.setItem('tx91-age-passed','1');localStorage.setItem('tx91-fx-off','1');});
  await p.route('**/api/**',r=>['GET','HEAD'].includes(r.request().method())?r.continue():r.fulfill({json:{ok:true}}));
  p.on('domcontentloaded',()=>p.addStyleTag({content:'.modal-overlay,.ad-popup,.win-popup,.exit-popup{display:none!important}'}).catch(()=>{}));
  for(const file of ['index.html','profile.html','upload.html','members.html','updates.html','admin.html','login.html','ad.html']){
   await p.goto(base+'/'+file,{waitUntil:'domcontentloaded'});await p.waitForSelector('.site-topbar [data-size=mid]');await p.waitForTimeout(250);
   if(file==='login.html'){await p.waitForSelector('.auth-dialog[open]');await p.keyboard.press('Escape');}
   assert.equal(await p.locator('.site-topbar').count(),1);
   assert.equal(await p.locator('.page-nav #account-status').count(),file==='profile.html'?1:0);
   await p.locator('[data-size=mid]').click();await p.waitForTimeout(120);
   await p.evaluate(()=>{window.fontSamples=Array.from(document.querySelectorAll('body *')).filter(e=>!['SCRIPT','STYLE','LINK'].includes(e.tagName)).map(el=>({el,size:parseFloat(getComputedStyle(el).fontSize)}));});
   await p.locator('[data-size=big]').click();await p.waitForTimeout(120);
   const mismatch=await p.evaluate(()=>fontSamples.filter(s=>s.el.isConnected&&Math.abs(parseFloat(getComputedStyle(s.el).fontSize)-s.size*1.25)>.1).map(s=>s.el.tagName+'.'+s.el.className));
   assert.deepEqual(mismatch,[],file+' scales all sampled elements');
   for(const width of [1280,390,320]){
    await p.setViewportSize({width,height:900});await p.waitForTimeout(150);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),file+' overflow '+width);
   }
   const out=path.join(__dirname,'../output/playwright/site-shell');fs.mkdirSync(out,{recursive:true});
   if(file==='upload.html')await p.screenshot({path:path.join(out,'live-'+(ff?'firefox':'chromium')+'-upload.png'),fullPage:true});
   await p.setViewportSize({width:1280,height:900});
  }
  await p.goto(base+'/pmv.html');await p.waitForURL(/category=/);await p.waitForSelector('.site-topbar');
  assert.equal(await p.locator('[data-size=big]').getAttribute('aria-pressed'),'true');
  assert.deepEqual(errors,[]);console.log('PASS public shared bar: eight pages + PMV redirect, all-element scaling, 1280/390/320 widths, saved size; no mutations.',base,ff?'firefox':'chromium');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

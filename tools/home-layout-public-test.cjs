const {chromium}=require('/home/aooster/hapi-custom/node_modules/playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
(async()=>{
  const browser=await chromium.launch({headless:true});
  try{
    const context=await browser.newContext({viewport:{width:1440,height:1000}}),p=await context.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    await context.addInitScript(()=>{localStorage.setItem('tx91-age-passed','1');localStorage.setItem('tx91-fx-off','1');});
    // Verify read-only paths: do not add visits or open media (which increments views).
    await p.route('**/api/visit',r=>r.fulfill({json:{ok:true}}));
    p.on('domcontentloaded',()=>p.addStyleTag({content:'.modal-overlay,.ad-popup,.win-popup,.exit-popup{display:none!important}'}).catch(()=>{}));
    const base=process.env.TEST_BASE||'https://tx91.memoryuki.cn';
    await p.goto(base,{waitUntil:'domcontentloaded'});
    await p.waitForSelector('#rec-title[href]',{timeout:30000});
    const href=await p.locator('#rec-title').getAttribute('href');
    const id=new URL(href,base).searchParams.get('work');
    const response=await context.request.get(base+'/api/catalog/'+encodeURIComponent(id.startsWith('w')?id:'r'+id));assert.equal(response.status(),200);
    assert.equal((await response.json()).title,await p.locator('#rec-title').textContent());
    assert.equal(await p.locator('#rec-btn,#service-btn,.fontsize-box').count(),0);
    assert.equal(await p.locator('.tl-right .fs-link').count(),3);
    const out=path.join(__dirname,'../output/playwright/home-layout');fs.mkdirSync(out,{recursive:true});
    for(const width of [1440,1000,861,860,390,320]){
      await p.setViewportSize({width,height:1000});await p.waitForTimeout(300);
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow at '+width);
      const sizes=await p.evaluate(()=>Array.from(document.querySelectorAll('.sidebar-stack,.mid-stack')).map(e=>e.getBoundingClientRect().height));
      if(width>860)assert.ok(Math.max(...sizes)-Math.min(...sizes)<=1,JSON.stringify(sizes));
      if([1440,390].includes(width))await p.screenshot({path:path.join(out,'live-'+width+'.png'),fullPage:true});
    }
    await p.setViewportSize({width:1440,height:1000});await p.getByLabel('资源分类',{exact:true}).selectOption('PMV专区');await p.waitForTimeout(800);
    assert.equal(await p.locator('#rec-title').getAttribute('href'),href);
    const sizes=await p.evaluate(()=>Array.from(document.querySelectorAll('.sidebar-stack,.mid-stack')).map(e=>e.getBoundingClientRect().height));
    assert.ok(Math.max(...sizes)-Math.min(...sizes)<=1);
    assert.deepEqual(errors,[]);console.log('PASS live homepage:',base,'real resource link, PMV filters, six viewport widths, aligned columns, no JS errors');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

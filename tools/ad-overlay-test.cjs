const {chromium,firefox}=require('/home/aooster/hapi-custom/node_modules/playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const base=process.env.TEST_BASE||'http://127.0.0.1:8795';
const output=path.resolve(__dirname,'../output/playwright/ad-overlay');
const fixture=fs.readFileSync(path.resolve(__dirname,'../output/playwright/sample.webm'));
(async()=>{
 fs.mkdirSync(output,{recursive:true});
 for(const [name,engine] of [['chromium',chromium],['firefox',firefox]]) {
  const browser=await engine.launch({headless:true,...(name==='firefox'?{executablePath:'/home/aooster/.cache/ms-playwright/firefox-1539/firefox/firefox',firefoxUserPrefs:{'network.http.http3.enable':false}}:{args:['--disable-quic']})});
  for(const [width,height] of [[320,568],[390,844],[844,390],[1280,900]]) {
   const context=await browser.newContext({viewport:{width,height},hasTouch:true});
   await context.addInitScript(()=>localStorage.setItem('tx91-age-passed','1'));
   await context.route('**/api/**',async route=>{
    const p=new URL(route.request().url()).pathname;
    if(p==='/api/media/901'){
     const range=route.request().headers().range;
     if(range){const m=/bytes=(\d+)-(\d*)/.exec(range);const start=Number(m[1]),end=m[2]?Math.min(Number(m[2]),fixture.length-1):fixture.length-1;return route.fulfill({status:206,contentType:'video/webm',headers:{'content-range':`bytes ${start}-${end}/${fixture.length}`,'accept-ranges':'bytes'},body:fixture.subarray(start,end+1)});}
     return route.fulfill({contentType:'video/webm',body:fixture});
    }
    let data={ok:true};
    if(p==='/api/auth/me')data={user:null};
    if(p==='/api/stats')data={total:1,today:1,online:1};
    if(p==='/api/resources')data=[{id:901,owner:999,title:'背景视频测试',category:'高清无码',desc:'原片',size:fixture.length,sizeText:'0.03 MB',date:'2026-10-13',downloads:0,stars:5,hd:'HD',dur:'00:03',badge:'new',emoji:'🎬',mediaType:'video/webm',mediaUrl:'/api/media/901',downloadUrl:'/api/download/901'}];
    await route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
   });
   const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto(base,{waitUntil:'domcontentloaded'});await page.waitForSelector('.vcard');
   const url=page.url();
   // A real touch/click on an advertising entry must not open a tab or navigate.
   await page.locator('#topads .topad').first().tap();await page.waitForSelector('#ad-modal:not([hidden])');
   assert.equal(page.url(),url);assert.equal(context.pages().length,1);
   assert.ok(await page.locator('.wrap').isVisible());
   assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('#ad-modal')).position),'fixed');
   assert.equal(await page.evaluate(()=>document.documentElement.classList.contains('modal-open')),true);
   const bounds=await page.locator('#ad-modal-close').boundingBox();assert.ok(bounds.y>=0&&bounds.y+bounds.height<=height&&bounds.width>=44);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true);
   await page.screenshot({path:path.join(output,name+'-'+width+'-overlay.png')});
   await page.locator('#ad-modal-close').tap();await page.waitForSelector('#ad-modal[hidden]',{state:'attached'});
   // A scrolled document and its exact media element survive the overlay cycle.
   await page.evaluate(()=>window.scrollTo(0,Math.min(450,document.documentElement.scrollHeight-innerHeight)));
   const scroll=await page.evaluate(()=>window.scrollY);
   await page.evaluate(()=>document.querySelector('#topads .topad').click());
   await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.id),'ad-modal-close');
   await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>window.scrollY),scroll);
   await page.locator('.vcard[data-id="901"]').first().click();
   await page.waitForFunction(()=>document.querySelector('.real-media')?.readyState>=2);
   await page.locator('.real-media').evaluate(async m=>{window.savedMedia=m;await m.play();m.currentTime=1;});
   await page.evaluate(()=>document.querySelector('#topads .topad').click());
   await page.locator('#ad-modal-close').tap();
   assert.equal(await page.evaluate(()=>document.querySelector('.real-media')===window.savedMedia&&!window.savedMedia.paused),true);
   assert.equal(await page.locator('#player-modal').isVisible(),true);
   await page.locator('#player-close').click();
   await page.evaluate(()=>document.querySelector('#topads .topad').click());
   await page.locator('#ad-modal').click({position:{x:2,y:2}});assert.equal(await page.locator('#ad-modal').isVisible(),false);
   assert.equal(context.pages().length,1);assert.deepEqual(errors,[]);
   await context.close();console.log(name+' '+width+'x'+height+': in-page overlay, preserved page/scroll/video, close/Escape/backdrop, no new tabs PASS');
  }
  await browser.close();
 }
})().catch(e=>{console.error(e);process.exit(1)});

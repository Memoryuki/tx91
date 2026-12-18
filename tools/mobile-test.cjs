const {chromium,firefox}=require('/home/aooster/hapi-custom/node_modules/playwright');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const base=process.env.TEST_BASE || 'http://127.0.0.1:8795';
const output=path.resolve(__dirname,'../output/playwright/mobile');
const fixtures=path.resolve(__dirname,'../output/playwright');
const sizes=[[320,568],[360,640],[375,812],[390,844],[430,932],[768,1024],[844,390],[960,540],[1280,900]];
const resource={id:901,title:'手机资源测试_'+ '长标题'.repeat(30),category:'高清无码',desc:'很长的资源简介'.repeat(60),size:264644,sizeText:'0.25 MB',date:'2026-10-12',downloads:1,stars:5,hd:'HD',dur:'00:03',badge:'new',emoji:'🎵',mediaType:'audio/wav',mediaUrl:'/api/media/901',downloadUrl:'/api/download/901',owner:1};
async function noOverflow(page,label) {
 const dims=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,width:document.documentElement.clientWidth}));
 assert.ok(dims.scroll<=dims.width+1,label+' horizontal overflow '+JSON.stringify(dims));
}
async function onScreen(locator,label) {
 const bounds=await locator.boundingBox(); assert.ok(bounds,label+' missing');
 const viewport=locator.page().viewportSize();
 assert.ok(bounds.x>=-1 && bounds.y>=-1 && bounds.x+bounds.width<=viewport.width+1 && bounds.y+bounds.height<=viewport.height+1,label+' offscreen '+JSON.stringify(bounds));
}
(async()=>{
 fs.mkdirSync(output,{recursive:true});
 for(const [name,engine] of [['chromium',chromium],['firefox',firefox]]) {
  const browser=await engine.launch({headless:true,...(name==='firefox'?{executablePath:'/home/aooster/.cache/ms-playwright/firefox-1539/firefox/firefox',firefoxUserPrefs:{'network.http.http3.enable':false}}:{args:['--disable-quic']})});
  for(const [width,height] of sizes.filter(size=>!process.env.TEST_WIDTH || size[0]===Number(process.env.TEST_WIDTH))) {
   const context=await browser.newContext({viewport:{width,height},hasTouch:true,...(name==='chromium'?{isMobile:width<=860}:{})});
   const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/cdn-cgi/rum',route=>route.fulfill({status:204}));
   let user=null, uploads=0,work=null,asset=null;
   await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url()); const endpoint=url.pathname;
    let data={ok:true};
    if(endpoint==='/api/resources')data=[resource,{...resource,id:902,title:'图片预览',mediaType:'image/png',mediaUrl:'/api/media/902'},{...resource,id:903,title:'移动端视频',mediaType:'video/webm',mediaUrl:'/api/media/903'}];
    else if(endpoint==='/api/stats')data={total:3,today:2,online:1};
    else if(endpoint==='/api/health')data={ok:true,maxUploadMb:95};
    else if(endpoint==='/api/auth/me')data={user};
    else if(endpoint==='/api/auth/register' || endpoint==='/api/auth/login'){user={id:1,username:'手机用户_'+ '长'.repeat(24)};data={user};}
    else if(endpoint==='/api/auth/logout'){user=null;}
    else if(endpoint==='/api/members')data=[];
    else if(endpoint==='/api/content/mine')data={works:work?[work]:[],members:[],resources:user?[resource]:[]};
    else if(endpoint==='/api/works'&&route.request().method()==='POST'){const input=route.request().postDataJSON();work={...input,id:'w940',workId:940,domain:'work',owner:1,status:'draft',version:1,assets:[],allAssets:[],publishedAssetIds:[],facts:[],related:[]};data=work;}
    else if(endpoint==='/api/works/940'){
     if(route.request().method()==='PUT'){const input=route.request().postDataJSON();work={...work,...input,version:work.version+1,status:input.publish?'published':'draft',assets:input.assetIds.map(()=>asset),allAssets:[asset],publishedAssetIds:input.publish?[asset.id]:[]};}
     data=work;
    }
    else if(endpoint==='/api/upload'){uploads++;asset={...resource,id:940,origName:'mobile.wav',title:'mobile.wav',mediaUrl:'/api/media/940',downloadUrl:'/api/download/940'};work.allAssets=[asset];data={ok:true,title:'手机上传测试',id:940,category:'高清无码',sizeText:'0.25 MB'};}
    else if(endpoint==='/api/media/901' || endpoint==='/api/media/903'){
     const video=endpoint.endsWith('/903');const contentType=video?'video/webm':'audio/wav';
     const bytes=fs.readFileSync(path.join(fixtures,video?'sample.webm':'sample.wav'));const range=route.request().headers().range;
     if(range){const match=/bytes=(\d+)-(\d*)/.exec(range);const start=Number(match[1]),end=match[2]?Math.min(Number(match[2]),bytes.length-1):bytes.length-1;
      return route.fulfill({status:206,contentType,headers:{'accept-ranges':'bytes','content-range':`bytes ${start}-${end}/${bytes.length}`},body:bytes.subarray(start,end+1)});}
     return route.fulfill({contentType,headers:{'accept-ranges':'bytes'},body:bytes});
    }
    else if(endpoint==='/api/media/902')return route.fulfill({contentType:'image/png',body:fs.readFileSync(path.join(fixtures,'sample.png'))});
    await route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
   });
   await page.goto(base,{waitUntil:'domcontentloaded',timeout:45000}); await page.waitForSelector('#age-gate:not([hidden])');
   await onScreen(page.locator('#age-yes'),'age enter');
   await page.locator('#age-yes').tap();
   await page.waitForSelector('.vcard');
   await noOverflow(page,name+width+' home');
   if(width<=860){
    const order=await page.evaluate(()=>({mid:document.querySelector('.col-mid').getBoundingClientRect().top,left:document.querySelector('.col-left').getBoundingClientRect().top}));
    assert.ok(order.mid<order.left,'resources must precede sidebars');
    const nav=page.locator('#main-nav');assert.equal(await nav.evaluate(el=>getComputedStyle(el).overflowX),'auto');
    if(width<=430)assert.ok(await nav.evaluate(el=>el.scrollWidth>el.clientWidth),'phone navigation must scroll');
    await nav.evaluate(el=>el.scrollLeft=el.scrollWidth);await noOverflow(page,'nav scrolled');
    await onScreen(page.locator('.mobile-dock'),'dock');
    const targets=await page.locator('.tl-left button:not([hidden]),.mobile-dock a').evaluateAll(els=>els.map(e=>e.getBoundingClientRect().height));
    assert.ok(targets.every(h=>h>=44),'44px touch controls');
   }else assert.equal(await page.locator('.mobile-dock').isVisible(),false);
   await page.getByRole('button',{name:'注册',exact:true}).tap();
   await onScreen(page.locator('dialog'),'registration modal');
   assert.equal(await page.locator('dialog [name=password]').evaluate(el=>getComputedStyle(el).fontSize),'16px');
   assert.equal(await page.locator('html').evaluate(el=>el.classList.contains('modal-open')),true);
   if(width<=860)assert.equal(await page.locator('.mobile-dock').isVisible(),false);
   await page.locator('dialog [name=username]').fill('mobile_tester');
   await page.locator('dialog [name=password]').fill('strong-password-123');
   await page.locator('dialog [name=confirm]').fill('strong-password-123');
   await page.locator('dialog button[type=submit]').tap();
   await page.waitForSelector('dialog:not([open])',{state:'attached'});
   await noOverflow(page,'long logged username');
   for(const rid of [901,903]) {
    await page.locator('.vcard[data-id="'+rid+'"]').first().tap();
    await page.waitForFunction(()=>document.querySelector('.real-media')?.readyState>=2);
    await page.locator('.real-media').evaluate(async el=>{await el.play();el.currentTime=1;});
    await page.waitForFunction(()=>document.querySelector('.real-media')?.currentTime>=1);
    if(width===390 && rid===903){
     await page.setViewportSize({width:844,height:390});await noOverflow(page,'live video rotation');
     await page.locator('#player-close').scrollIntoViewIfNeeded();await onScreen(page.locator('#player-close'),'rotated player close');
     assert.ok(await page.locator('.real-media').evaluate(el=>el.readyState)>=2);
     await page.setViewportSize({width,height});
    }
    await page.locator('#player-close').scrollIntoViewIfNeeded();await onScreen(page.locator('#player-close'),'player close');
    await noOverflow(page,'player');await page.screenshot({path:path.join(output,name+'-'+width+'x'+height+'-player-'+rid+'.png')});
    await page.locator('#player-close').tap();
    assert.equal(await page.locator('.real-media').count(),0);
   }
   await page.locator('.vcard[data-id="902"]').first().tap();
   await page.locator('.real-media').evaluate(el=>el.decode());
   await page.locator('#player-close').scrollIntoViewIfNeeded();await page.locator('#player-close').tap();
   await page.screenshot({path:path.join(output,name+'-'+width+'x'+height+'-home.png'),fullPage:true});
   await page.goto(base+'/upload.html',{waitUntil:'domcontentloaded',timeout:45000});await page.waitForFunction(()=>!document.getElementById('btn-upload').disabled);
   await noOverflow(page,'upload');
   if(width<=860){
    for(const id of ['f-kind','f-title','f-category','f-desc']){
     assert.equal(await page.locator('#'+id).evaluate(el=>getComputedStyle(el).fontSize),'16px');
     assert.ok((await page.locator('#'+id).boundingBox()).height>=44);
    }
   }
   await page.locator('#f-kind').selectOption('file');
   await page.locator('#f-title').fill('手机上传测试');
   await page.locator('#f-file').setInputFiles({name:'移动端长文件名_'+ '长'.repeat(45)+'.wav',mimeType:'audio/wav',buffer:fs.readFileSync(path.join(fixtures,'sample.wav'))});
   await noOverflow(page,'long filename');
   await page.locator('#btn-upload').tap();
   try {await page.waitForFunction(()=>document.getElementById('result').textContent.startsWith('已整体保存并发布'));}
   catch(err){await page.screenshot({path:path.join(output,'failure-'+name+'-'+width+'.png'),fullPage:true});console.error(page.url(),await page.locator('#result').textContent(),errors);throw err;}
   assert.equal(uploads,1);
   await noOverflow(page,'upload result');
   await page.screenshot({path:path.join(output,name+'-'+width+'x'+height+'-upload.png'),fullPage:true});
   assert.deepEqual(errors,[]);
   await context.close();console.log(name+' '+width+'x'+height+': no overflow, auth, touch, real audio/video+seek, image, upload UI PASS');
  }
  await browser.close();
 }
})().catch(e=>{console.error(e);process.exit(1);});

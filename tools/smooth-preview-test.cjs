const {chromium,firefox}=require('/home/aooster/hapi-custom/node_modules/playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
const base=process.env.TEST_BASE||'http://127.0.0.1:8795';
(async()=>{const results=[];for(const [name,engine] of [['chromium',chromium],['firefox',firefox]]){
 const browser=await engine.launch({headless:true,...(name==='firefox'?{executablePath:'/home/aooster/.cache/ms-playwright/firefox-1539/firefox/firefox'}:{})});
 const c=await browser.newContext({viewport:{width:390,height:844}}),p=await c.newPage(),requests=[],errors=[];
 p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(/\/api\/(media|playback|previews)\//.test(r.url()))requests.push(r.url());});
 await p.goto(base+'/');await p.waitForSelector('.vcard');assert.equal(requests.length,0);
 const data=await p.evaluate(async()=>await(await fetch('/api/resources')).json());
 const entry=data.find(r=>(r.assets||[r]).some(a=>a.id===2)),assets=data.flatMap(r=>r.assets||[r]),asset=assets.find(a=>a.id===2);
 assert.equal(asset.playbackStatus,'ready');assert.ok(asset.playbackUrl.startsWith('/api/previews/'));
 await p.evaluate(id=>{for(const e of document.querySelectorAll('.modal-overlay'))e.hidden=true;document.querySelector('.vcard[data-id="'+id+'"]').click();},entry.id);
 await p.waitForFunction(()=>document.querySelector('video')?.readyState>=2,null,{timeout:30000});
 assert.equal(await p.locator('#player-dl').textContent(),'下载原视频');assert.equal(await p.locator('video').getAttribute('preload'),'auto');
 assert.ok((await p.locator('video').getAttribute('src')).includes('/api/previews/'));assert.ok((await p.locator('video').getAttribute('poster')).includes('/api/thumbnails/'));
 await p.locator('video').evaluate(v=>v.play());await p.waitForFunction(()=>document.querySelector('video').currentTime>0.2);await p.locator('video').evaluate(v=>v.currentTime=3);await p.waitForFunction(()=>document.querySelector('video').currentTime>=3);
 await p.evaluate(()=>document.querySelector('#player-close').click());assert.equal(await p.locator('video').count(),0);
 assert.ok(!requests.some(u=>/\/api\/(media|playback)\//.test(u)),'UI must never fall back to originals');
 // Pending -> ready and close cancellation. Only the status request is browser-mocked.
 let polls=0,mode='pending';await p.route('**/api/previews/999999',async route=>{polls++;await route.fulfill({json:mode==='ready'?{...asset}: {playbackStatus:mode,playbackUrl:''}});});
 const pending={...asset,id:999999,playbackUrl:'',playbackStatus:'pending',previewStatusUrl:'/api/previews/999999'};
 await p.evaluate(a=>{document.body.replaceChildren();let host=document.createElement('div');document.body.append(host);window.v=TX91Content.viewer(host,{kind:'video',assets:[a]});},pending);
 await p.waitForFunction(()=>document.querySelector('.content-notice')?.textContent.includes('处理中'));
 assert.equal(await p.locator('video').count(),0);mode='ready';await p.waitForFunction(()=>document.querySelector('video')?.readyState>=2,null,{timeout:15000});await p.evaluate(()=>v.close());
 mode='pending';await p.evaluate(a=>{let host=document.createElement('div');document.body.append(host);window.v=TX91Content.viewer(host,{kind:'video',assets:[a]});},pending);await p.waitForTimeout(200);await p.evaluate(()=>v.close());let stopped=polls;await p.waitForTimeout(2300);assert.equal(polls,stopped);assert.equal(await p.locator('video').count(),0);
 mode='error';await p.evaluate(a=>{let host=document.createElement('div');document.body.append(host);window.v=TX91Content.viewer(host,{kind:'video',assets:[a]});},pending);await p.waitForFunction(()=>document.querySelector('.content-notice')?.textContent.includes('处理失败'));assert.equal(await p.locator('video').count(),0);
 assert.ok(!requests.some(u=>/\/api\/(media|playback)\//.test(u)));assert.deepEqual(errors,[]);
 results.push({browser:name,readyPlayback:true,seek:true,originalDownloadLabel:true,pendingReady:true,closeCancelsPolling:true,failureDoesNotLoadOriginal:true,originalPlaybackRequests:0});await browser.close();}
 fs.writeFileSync('output/smooth-preview/'+(base.startsWith('https:')?'public-':'')+'browser-test.json',JSON.stringify(results,null,2));console.log(JSON.stringify(results,null,2));})().catch(e=>{console.error(e);process.exit(1)});

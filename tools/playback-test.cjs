const {chromium,firefox}=require('/home/aooster/hapi-custom/node_modules/playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
const base=process.env.TEST_BASE||'http://127.0.0.1:8795';
(async()=>{const results=[];for(const [name,engine] of [['chromium',chromium],['firefox',firefox]]){
 const browser=await engine.launch({headless:true,...(name==='firefox'?{executablePath:'/home/aooster/.cache/ms-playwright/firefox-1539/firefox/firefox'}:{})});
 const p=await browser.newPage({viewport:{width:390,height:844}});const errors=[],requests=[];
 p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(/\/api\/(media|playback)\//.test(r.url()))requests.push(r.url());});
 await p.goto(base+'/');await p.waitForSelector('.vcard');assert.equal(requests.length,0,'lists must not fetch videos');
 // Use H.264 resource for cross-browser decode; HEVC support is device dependent.
 const data=await p.evaluate(async()=>await(await fetch('/api/resources')).json());
 const assets=data.flatMap(r=>r.assets||[r]);const selected=assets.find(a=>a.id===56),next=assets.find(a=>a.id===57);assert.ok(selected.playbackUrl.includes('/api/playback/'));assert.ok(next);
 await p.evaluate(({selected,next})=>{document.body.replaceChildren();const host=document.createElement('div');document.body.append(host);window.viewer=TX91Content.viewer(host,{title:'播放验证',kind:'video',assets:[selected,next]});},{selected,next});
 await p.waitForFunction(()=>document.querySelector('video')?.readyState>=2,null,{timeout:30000});
 assert.equal(await p.locator('video').count(),1);assert.equal(await p.locator('video').getAttribute('preload'),'auto');assert.ok((await p.locator('video').getAttribute('poster')).includes('/api/thumbnails/'));assert.ok((await p.locator('video').getAttribute('src')).includes('/api/playback/56/'));assert.ok(requests.every(u=>u.includes('/api/playback/56/')),'must buffer only selected track');
 await p.locator('video').evaluate(v=>v.play());await p.waitForFunction(()=>document.querySelector('video').currentTime>0.2);await p.locator('video').evaluate(v=>v.currentTime=5);await p.waitForFunction(()=>document.querySelector('video').currentTime>=5);
 await p.evaluate(()=>window.viewer.close());assert.equal(await p.locator('video').count(),0);assert.deepEqual(errors,[]);
 results.push({browser:name,passed:true,selectedOnly:true,seek:true,closed:true});await browser.close();}
 console.log(JSON.stringify(results,null,2));fs.writeFileSync('output/playback-diagnosis/'+(base.startsWith('https:')?'public-':'')+'viewer-test.json',JSON.stringify(results,null,2));})().catch(e=>{console.error(e);process.exit(1)});

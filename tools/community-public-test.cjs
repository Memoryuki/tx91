// Read-only public acceptance. Never create accounts, uploads, comments or management writes.
const {chromium,firefox}=require('/home/aooster/hapi-custom/node_modules/playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
const base='https://tx91.memoryuki.cn',out='output/community';
(async()=>{const results=[];for(const [name,engine] of [['chromium',chromium],['firefox',firefox]]){
 const browser=await engine.launch({headless:true,...(name==='firefox'?{executablePath:'/home/aooster/.cache/ms-playwright/firefox-1539/firefox/firefox'}:{})});
 const c=await browser.newContext({viewport:{width:390,height:844}}),p=await c.newPage(),errors=[],media=[];
 p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(/\/api\/(media|previews|playback)\//.test(r.url()))media.push(r.url());});
 await p.route('**/api/visit',r=>r.fulfill({json:{ok:true}}));
 await p.goto(base+'/');await p.waitForSelector('.vcard');await p.evaluate(()=>{for(const n of document.querySelectorAll('.modal-overlay'))n.hidden=true;});
 const catalogue=await p.evaluate(async()=>await(await fetch('/api/catalog')).json());assert.ok(catalogue.total>12);assert.equal(await p.locator('.vcard').count(),12);assert.equal(media.length,0);
 const first=await p.locator('.vcard').evaluateAll(ns=>ns.map(n=>n.dataset.id));assert.equal(new Set(first).size,first.length);
 await p.locator('#sections').getByRole('button',{name:'下一页',exact:true}).click();await p.waitForFunction(id=>document.querySelector('.vcard').dataset.id!==id,first[0]);const second=await p.locator('.vcard').evaluateAll(ns=>ns.map(n=>n.dataset.id));assert.ok(second.every(id=>!first.includes(id)));
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await p.screenshot({path:out+'/public-home-'+name+'.png',fullPage:true});
 const all=await p.evaluate(async()=>await(await fetch('/api/resources')).json()),video=all.find(r=>(r.assets||[r]).some(a=>a.id===2)),asset=(video.assets||[video]).find(a=>a.id===2);
 await p.goto(base+'/?work='+video.id);await p.waitForFunction(()=>document.querySelector('video')?.readyState>=2,null,{timeout:30000});
 assert.ok(new URL(await p.locator('video').getAttribute('src'),base).pathname.startsWith('/api/previews/'));assert.equal(await p.locator('#player-dl').textContent(),'下载原视频');await p.locator('video').evaluate(v=>v.play());await p.waitForFunction(()=>document.querySelector('video').currentTime>0.2);await p.locator('video').evaluate(v=>v.currentTime=3);await p.waitForFunction(()=>document.querySelector('video').currentTime>=3);
 await p.waitForSelector('.discussion');assert.ok((await p.locator('.discussion').textContent()).includes('登录后可评论'));assert.equal(await p.locator('.discussion form').isVisible(),false);
 await p.evaluate(()=>document.querySelector('#player-close').click());assert.equal(await p.locator('video').count(),0);assert.equal(await p.locator('.discussion').count(),0);
 assert.ok(!media.some(u=>/\/api\/(media|playback)\//.test(u)));
 const statuses=await p.evaluate(async()=>{const out={};for(const path of ['/api/admin/overview','/api/admin/resources','/api/admin/backups','/api/admin/comments','/api/trash'])out[path]=(await fetch(path)).status;return out;});assert.ok(Object.values(statuses).every(v=>v===401));
 await p.goto(base+'/admin.html');await p.waitForFunction(()=>document.querySelector('#admin-message').textContent.includes('仅指定管理员'));assert.equal(await p.locator('#admin-tabs').isVisible(),false);
 const original=await c.request.head(base+asset.downloadUrl);assert.ok(original.ok());assert.equal(Number(original.headers()['content-length']),asset.size);
 assert.deepEqual(errors,[]);results.push({browser:name,publicPagination:true,deduplicated:true,noInitialOriginalRequests:true,deepLink:true,previewPlayback:true,seek:true,commentsGuestGate:true,adminApis401:true,originalDownloadSize:asset.size,noMutation:true});await browser.close();
}fs.writeFileSync(out+'/public-browser.json',JSON.stringify(results,null,2));console.log(results);})().catch(e=>{console.error(e);process.exit(1)});

// Read-only production acceptance: no accounts/uploads/profile mutations.
const {chromium,firefox}=require('/home/aooster/hapi-custom/node_modules/playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const base='https://tx91.memoryuki.cn',out=path.resolve(__dirname,'../output/refinement');
(async()=>{const results=[];for(const [name,engine] of [['chromium',chromium],['firefox',firefox]]){
const browser=await engine.launch({headless:true,...(name==='firefox'?{executablePath:'/home/aooster/.cache/ms-playwright/firefox-1539/firefox/firefox'}:{})});
const c=await browser.newContext({viewport:{width:390,height:844}});const p=await c.newPage();let originals=[],errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(r.url().includes('/api/media/'))originals.push(r.url());});
const start=Date.now();await p.goto(base+'/');await p.waitForSelector('.vcard');await p.waitForFunction(()=>Array.from(document.querySelectorAll('.vthumb img')).slice(0,4).every(i=>i.complete&&i.naturalWidth>0));
assert.ok((await p.title()).startsWith('糖心91资源站 - '));assert.equal(originals.length,0);assert.equal(await p.locator('.vmeta').filter({hasText:'下载'}).count(),0);assert.equal(await p.locator('.vmeta').filter({hasText:'上传者'}).count(),0);
const links=await p.locator('.vcard .profile-link').count();assert.ok(links>0);const url=await p.locator('.vcard .profile-link').first().getAttribute('href');
await p.evaluate(()=>{for(const e of document.querySelectorAll('.modal-overlay'))e.hidden=true;});await p.screenshot({path:out+'/live-home-'+name+'.png',fullPage:true});
const firstCoverMs=Date.now()-start;await p.goto(new URL(url,base).href);await p.waitForFunction(()=>!document.querySelector('#profile-card').hidden);assert.equal(await p.locator('#edit-profile').isVisible(),false);assert.equal(await p.locator('#security-box').isVisible(),false);assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
await p.goto(base+'/upload.html');await p.waitForFunction(()=>document.querySelector('#account-status').textContent==='未登录');assert.equal(await p.locator('#my-resources').count(),0);assert.equal(await p.getByText('查看最新版本',{exact:true}).isVisible(),false);assert.equal(await p.locator('.mobile-dock a',{hasText:'个人中心'}).count(),1);
assert.equal((await c.request.get(base+'/api/profile')).status(),401);assert.deepEqual(errors,[]);results.push({browser:name,linkedCards:links,originalListRequests:originals.length,initialVisitIncludingScreenshotMs:firstCoverMs,passed:true});await browser.close();}
fs.writeFileSync(out+'/public-test.json',JSON.stringify(results,null,2));console.log(JSON.stringify(results,null,2));})().catch(e=>{console.error(e);process.exit(1);});

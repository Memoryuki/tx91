// Read-only public acceptance; all application mutations are absent/intercepted.
const {chromium,firefox}=require('/home/aooster/hapi-custom/node_modules/playwright');const assert=require('node:assert/strict'),fs=require('node:fs');
const base='https://tx91.memoryuki.cn';
(async()=>{const results=[];for(const [name,engine] of [['chromium',chromium],['firefox',firefox]]){
 const b=await engine.launch({headless:true,...(name==='firefox'?{executablePath:'/home/aooster/.cache/ms-playwright/firefox-1539/firefox/firefox'}:{})}),c=await b.newContext({viewport:{width:390,height:844}}),p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.route('**/api/visit',r=>r.fulfill({json:{ok:true}}));
 await p.goto(base+'/updates.html');await p.waitForSelector('.update-site');await p.waitForSelector('.update-upload');assert.equal(await p.locator('#release-editor').isVisible(),false);
 const colors=await p.evaluate(()=>['site','upload'].map(k=>getComputedStyle(document.querySelector('.update-'+k)).backgroundColor));assert.notEqual(colors[0],colors[1]);
 assert.ok((await p.locator('.update-upload a').first().getAttribute('href')).startsWith('/profile.html?id='));const href=await p.locator('.update-upload a').nth(1).getAttribute('href');assert.ok(/^\/(\?work=|members.html\?id=)/.test(href));
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await p.screenshot({path:'output/updates/public-'+name+'.png',fullPage:true});
 await p.locator('#update-kind').selectOption('site');await p.waitForFunction(()=>document.querySelectorAll('.update-upload').length===0);assert.equal(await p.locator('.update-site').count(),5);
 await p.locator('#update-day').fill('2026-10-12');await p.locator('#update-day').dispatchEvent('change');await p.waitForFunction(()=>document.querySelectorAll('.update-site').length===1);assert.ok((await p.locator('.update-site').textContent()).includes('资源站上线'));
 await p.locator('#update-clear').click();await p.waitForFunction(()=>document.querySelectorAll('.update-site').length===5);await p.locator('#update-kind').selectOption('upload');await p.waitForSelector('.update-upload');assert.equal(await p.locator('.update-site').count(),0);
 assert.ok((await p.locator('.update-upload').first().textContent()).includes('历史补录'));const first=await p.locator('.update-upload a').nth(1).getAttribute('href');await p.getByRole('button',{name:'下一页',exact:true}).click();await p.waitForFunction(first=>document.querySelector('.update-upload p a:nth-of-type(2)').getAttribute('href')!==first,first);
 await p.locator('.update-upload p a').first().click();await p.waitForSelector('#profile-name');assert.ok(await p.locator('#profile-name').textContent());
 await p.goto(base+'/');await p.waitForSelector('#main-nav a[href="updates.html"]');assert.deepEqual(errors,[]);
 results.push({browser:name,historySince:'2026-10-12',siteNotes:5,distinctCards:true,typeAndDateFilters:true,pagination:true,uploadProfileLink:true,resourceDeepLinks:true,guestReadOnly:true,mobile:true});await b.close();
}fs.writeFileSync('output/updates/public-browser.json',JSON.stringify(results,null,2));console.log(results);})().catch(e=>{console.error(e);process.exit(1)});

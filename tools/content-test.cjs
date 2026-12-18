const {chromium,firefox}=require('/home/aooster/hapi-custom/node_modules/playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const base=process.env.TEST_BASE||'http://127.0.0.1:8795';
if(!/^http:\/\/127\.0\.0\.1:879[57]$/.test(base))throw Error('This writes isolated staging ONLY. Public acceptance must mock all APIs.');
const fixtures=path.resolve(__dirname,'../output/playwright'),out=path.join(fixtures,'content');fs.mkdirSync(out,{recursive:true});
const png=fs.readFileSync(path.join(fixtures,'sample.png')),webm=fs.readFileSync(path.join(fixtures,'sample.webm'));
const large=path.join(fixtures,'large-upload/full-original.webm');
async function overflow(page){assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true);}
async function api(context,url,method='GET',data){const r=await context.request.fetch(base+url,{method,data});assert.ok(r.ok(),method+' '+url+' '+r.status()+' '+await r.text());return r.json();}
async function ready(page){await page.waitForFunction(()=>!document.getElementById('btn-upload').disabled);}
async function publish(page){await page.locator('#btn-upload').click();await page.waitForFunction(()=>document.getElementById('result').textContent.includes('已整体保存并发布'),null,{timeout:90000});await overflow(page);}
(async()=>{
 for(const [name,engine] of [['chromium',chromium],['firefox',firefox]]){
  const browser=await engine.launch({headless:true,...(name==='firefox'?{executablePath:'/home/aooster/.cache/ms-playwright/firefox-1539/firefox/firefox',firefoxUserPrefs:{'network.http.http3.enable':false}}:{args:['--disable-quic']})});
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true});await context.addInitScript(()=>localStorage.setItem('tx91-age-passed','1'));
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  try{
   await page.goto(base+'/upload.html');await ready(page);await page.locator('#btn-upload').click();
   assert.equal(await page.locator('#result').textContent(),'您还未登陆，请在登陆后上传！');assert.equal(await page.locator('#result a').textContent(),'登陆');
   assert.equal(await page.locator('#upload-limit').isVisible(),false);assert.ok((await page.locator('body').textContent()).includes('支持 MP4、WebM、MP3、WAV、PNG、JPEG、WebP 等格式。'));
   await page.locator('#result a').click();await page.waitForSelector('dialog[open]');await page.locator('#auth-switch').click();
   await page.locator('dialog [name=username]').fill('content_'+name+'_'+Date.now());await page.locator('dialog [name=password]').fill('x');await page.locator('dialog [name=confirm]').fill('x');await page.locator('dialog button[type=submit]').click();
   await page.waitForURL('**/upload.html');await ready(page);
   // Gallery order, draft persistence, actual native FB originals, no injected title markup.
   const title='图集 <img src=x onerror=window.hacked=1>';
   await page.locator('#f-title').fill(title);await page.locator('#f-file').setInputFiles([{name:'one.png',mimeType:'image/png',buffer:png},{name:'two.png',mimeType:'image/png',buffer:Buffer.concat([png,Buffer.from('two')])}]);
   await page.waitForSelector('#previews .asset-row:nth-child(2)');await page.locator('#previews .asset-row').nth(1).getByRole('button',{name:'↑',exact:true}).click();
   await publish(page);let mine=await api(context,'/api/content/mine');const gallery=mine.works.find(w=>w.title===title);assert.equal(gallery.assets.length,2);assert.equal(gallery.assets[0].origName,'two.png');
   const g=await browser.newContext();assert.equal((await g.request.get(base+'/api/media/'+gallery.assets[0].id)).status(),200);await g.close();
   await page.goto(base+'/?work='+gallery.id);await page.waitForSelector('.content-image .real-media');await page.locator('.real-media').evaluate(e=>e.decode());assert.equal(await page.locator('video').count(),0);
   await page.locator('.content-controls').getByRole('button',{name:'下一个 ▶'}).click();assert.ok((await page.locator('.content-status').textContent()).startsWith('2 / 2'));
   await page.keyboard.press('ArrowLeft');assert.ok((await page.locator('.content-status').textContent()).startsWith('1 / 2'));await overflow(page);await page.screenshot({path:path.join(out,name+'-gallery.png')});await page.locator('#player-close').click();
   // Immediate replay: no timers, no navigation and no additional automatic dialogs.
   const replayMs=await page.evaluate(()=>{const start=performance.now();document.getElementById('replay-popup').click();if(document.getElementById('ad-modal').hidden)throw Error('replay not immediate');return performance.now()-start;});assert.ok(replayMs<250);
   await page.locator('#ad-modal-close').click();assert.equal(context.pages().length,1);
   // Two actual videos. Large native upload loses first reply and is interrupted at next chunk.
   await page.goto(base+'/upload.html');await ready(page);await page.locator('#btn-new').click();await page.locator('#f-kind').selectOption('video');await page.locator('#f-title').fill('多段原片_'+name);
   let phase=fs.existsSync(large)?'interrupt':'small',lost=false,blocked=0,offsets=[];
   if(phase==='interrupt')await page.route('**/api/uploads/*/chunk',async route=>{const req=route.request(),offset=Number(req.headers()['x-upload-offset']);offsets.push(offset);if(phase==='interrupt'&&req.postDataBuffer().length===8*1024*1024&&offset===0&&!lost){lost=true;const r=await route.fetch();assert.equal(r.status(),200);return route.abort('failed');}if(phase==='interrupt'&&offset===8*1024*1024){blocked++;return route.abort('failed');}return route.continue();});
   if(phase==='interrupt')await page.locator('#f-file').setInputFiles([path.join(fixtures,'sample.webm'),large]);else await page.locator('#f-file').setInputFiles([{name:'a.webm',mimeType:'video/webm',buffer:webm},{name:'b.webm',mimeType:'video/webm',buffer:webm}]);
   await page.waitForSelector('#previews .asset-row:nth-child(2)');
   if(phase==='interrupt'){
    await page.locator('#btn-upload').click();await page.waitForFunction(()=>!document.getElementById('btn-upload').disabled&&document.getElementById('result').textContent.includes('进度已保存'),null,{timeout:45000});assert.ok(lost&&blocked>=4);phase='resume';const before=offsets.length;
    await page.reload();await ready(page);await page.locator('#f-file').setInputFiles([path.join(fixtures,'sample.webm'),large]);await publish(page);assert.equal(offsets[before],8*1024*1024);
   }else await publish(page);
   mine=await api(context,'/api/content/mine');const video=mine.works.find(w=>w.title==='多段原片_'+name);assert.equal(video.assets.length,2);
   if(fs.existsSync(large)){assert.ok(video.assets[1].size>100*1024*1024);const r=await context.request.get(base+video.assets[1].downloadUrl);assert.equal(crypto.createHash('sha256').update(await r.body()).digest('hex'),crypto.createHash('sha256').update(fs.readFileSync(large)).digest('hex'));}
   await page.goto(base);await page.waitForSelector('.vcard[data-id="'+video.id+'"] .video-cover',{timeout:30000});
   assert.equal(await page.locator('video').count(),0);await page.locator('.vcard[data-id="'+video.id+'"]').first().click();await page.waitForFunction(()=>document.querySelector('video.real-media')?.readyState>=2);
   await page.locator('video.real-media').evaluate(async e=>{await e.play();e.currentTime=.5;});await page.locator('video.real-media').evaluate(e=>e.dispatchEvent(new Event('ended')));await page.waitForFunction(()=>document.querySelector('.content-status')?.textContent.startsWith('2 / 2'));await page.waitForFunction(()=>document.querySelector('video.real-media')?.readyState>=2);
   const oldMedia=await page.locator('video.real-media').elementHandle();await page.evaluate(()=>{const fake=document.createElement('div');fake.id='fake-ndm-controls';document.querySelector('.player-screen').append(fake);});
   await page.setViewportSize({width:844,height:390});await overflow(page);await page.locator('#player-close').click();assert.equal(await page.locator('#fake-ndm-controls,video.real-media').count(),0);assert.equal(await oldMedia.evaluate(e=>e.isConnected||!!e.getAttribute('src')||!e.paused),false);
   await page.setViewportSize({width:390,height:844});
   // Interleaved article; plain-text HTML isn't executable.
   await page.goto(base+'/upload.html?kind=article');await ready(page);await page.locator('#f-title').fill('图文报道_'+name);await page.locator('#f-body').fill('# 活动现场\n前文 <script>window.hacked=1</script>\n[[图片1]]\n后文');await page.locator('#f-file').setInputFiles({name:'report.png',mimeType:'image/png',buffer:png});await page.waitForSelector('#previews .asset-row');await publish(page);
   mine=await api(context,'/api/content/mine');const article=mine.works.find(w=>w.kind==='article');await page.goto(base+'/?work='+article.id);await page.waitForSelector('.player-screen article.content-body');assert.equal(await page.locator('.player-screen video').count(),0);assert.equal(await page.locator('.content-body script').count(),0);assert.equal(await page.locator('.content-body figure').count(),1);assert.equal(await page.evaluate(()=>window.hacked),undefined);await page.screenshot({path:path.join(out,name+'-article.png')});await page.locator('#player-close').click();
   // Member wiki facts, original photos and linked site works.
   await page.goto(base+'/upload.html?kind=member');await ready(page);await page.locator('#f-title').fill('人物_'+name);await page.locator('#f-desc').fill('成员简介');await page.locator('#f-role').fill('摄影师');await page.locator('#f-facts').fill('参与活动：12次\n作品：3部');await page.locator('#f-body').fill('## 经历\n本人事迹');await page.locator('#f-related').fill(gallery.id+'\n'+video.id+'\n'+article.id);await page.locator('#f-file').setInputFiles({name:'member.png',mimeType:'image/png',buffer:png});await page.waitForSelector('#previews .asset-row');await publish(page);
   mine=await api(context,'/api/content/mine');const member=mine.members[0];await page.goto(base+'/members.html?id='+member.memberId);await page.waitForSelector('#member-facts tr');assert.equal(await page.locator('#member-facts tr').count(),2);assert.equal(await page.locator('#member-related a').count(),3);await overflow(page);await page.screenshot({path:path.join(out,name+'-member.png'),fullPage:true});await page.locator('#member-edit').click();await ready(page);assert.equal(await page.locator('#f-role').inputValue(),'摄影师');
   assert.deepEqual(errors,[]);
   console.log(name+': actual gallery/multi-video (>100MiB resume+SHA)/article/wiki/links, covers, close teardown, immediate replay and login PASS');
  }catch(err){
   await page.screenshot({path:path.join(out,name+'-failure.png'),fullPage:true});
   console.error('Failure URL:',page.url(),'result:',await page.locator('#result').textContent().catch(()=>'')); throw err;
  }finally{
   // Delete only this isolated session's containers and their random original names.
   const me=await context.request.get(base+'/api/auth/me');if(me.ok()&&(await me.json()).user){const mine=await api(context,'/api/content/mine');for(const v of [...mine.works,...mine.members])await api(context,(v.domain==='member'?'/api/members/':'/api/works/')+(v.workId||v.memberId),'DELETE');}
   await browser.close();
  }
 }
})().catch(e=>{console.error(e);process.exit(1);});

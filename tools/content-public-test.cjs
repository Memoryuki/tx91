/* All APIs, including reads/media and every write, are browser-local fixtures. */
const {chromium,firefox}=require('/home/aooster/hapi-custom/node_modules/playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const base=process.env.TEST_BASE||'http://127.0.0.1:8795',dir=path.resolve(__dirname,'../output/playwright'),out=path.join(dir,'content-public');fs.mkdirSync(out,{recursive:true});
const png=fs.readFileSync(path.join(dir,'sample.png')),video=fs.readFileSync(path.join(dir,'sample.webm'));
function asset(id,type='image/png'){return {id,owner:1,title:'原件'+id,origName:'原件'+id,size:100,sizeText:'0.01 MB',sha256:'fixture-'+id,mediaType:type,mediaUrl:'/api/media/'+id,downloadUrl:'/api/download/'+id};}
function work(id,kind,assets){return {id:'w'+id,workId:id,domain:'work',owner:1,kind,title:{image:'图片',video:'视频',article:'图文报道'}[kind]||'新内容',category:kind==='article'?'图文报道':'高清无码',desc:'作品简介',body:kind==='article'?'# 报道标题\n前文\n[[图片1]]\n后文':'',date:'2026-10-13',createdAt:id,size:100,sizeText:'0.01 MB',stars:5,downloads:0,role:'',facts:[],related:[],hd:'',dur:'',badge:'',status:'published',version:1,assets,allAssets:assets,publishedAssetIds:assets.map(a=>a.id),mediaType:assets[0]?.mediaType||'',mediaUrl:assets[0]?.mediaUrl||'',downloadUrl:assets[0]?.downloadUrl||''};}
async function overflow(page){assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true);}
(async()=>{for(const [name,engine] of [['chromium',chromium],['firefox',firefox]]){
 const browser=await engine.launch({headless:true,...(name==='firefox'?{executablePath:'/home/aooster/.cache/ms-playwright/firefox-1539/firefox/firefox',firefoxUserPrefs:{'network.http.http3.enable':false}}:{args:['--disable-quic']})});
 for(const [width,height] of [[320,568],[390,844],[844,390],[1280,900]]){
  const context=await browser.newContext({viewport:{width,height},hasTouch:true});await context.addInitScript(()=>localStorage.setItem('tx91-age-passed','1'));
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));let user=null,next=10,uploads=0;
  let works=[work(1,'image',[asset(1),asset(2)]),work(2,'video',[asset(3,'video/webm'),asset(4,'video/webm')]),work(3,'article',[asset(5)])];
  const member={...work(4,'member',[asset(6)]),id:4,domain:'member',memberId:4,name:'成员测试',title:'成员测试',role:'摄影师',facts:[{label:'活动',value:'12次'}],related:[{id:'w2',title:'视频',href:'/?work=w2'}],body:'## 简介\n人物介绍'};const tasks=new Map();
  await context.route('**/api/**',async route=>{
   const req=route.request(),p=new URL(req.url()).pathname,method=req.method();let d={ok:true};
   if(p==='/api/health')d={ok:true,contentFeatures:true,maxUploadMb:null,filebrowserUpload:true,chunkSize:8*1024*1024,userQuotaMb:null,siteQuotaMb:null};
   else if(p==='/api/resources')d=works.filter(w=>w.status==='published');
   else if(p==='/api/members')d=[member];
   else if(p==='/api/members/4')d=member;
   else if(p==='/api/content/mine')d={works,user,members:[member],resources:[]};
   else if(p==='/api/auth/me')d={user};
   else if(p==='/api/auth/register'||p==='/api/auth/login'){user={id:1,username:'预览用户'};d={user};}
   else if(p==='/api/auth/logout'){user=null;d={user};}
   else if(p==='/api/works'&&method==='POST'){const data=req.postDataJSON();d={...work(next++,data.kind,[]),...data,status:'draft'};works.push(d);}
   else if(/^\/api\/works\/\d+$/.test(p)){const w=works.find(w=>w.workId===Number(p.split('/').pop()));d=w;
    if(method==='PUT'){const input=req.postDataJSON();Object.assign(w,input,{version:w.version+1,status:input.publish?'published':'draft',assets:input.assetIds.map(id=>w.allAssets.find(a=>a.id===id)),publishedAssetIds:input.publish?input.assetIds:[]});}
   }
   else if(p==='/api/uploads'&&method==='POST'){const input=req.postDataJSON();d={...input,id:input.requestId,status:'uploading',received:0,chunkSize:8*1024*1024};tasks.set(d.id,d);}
   else if(p.startsWith('/api/uploads/')){const parts=p.split('/');d=tasks.get(parts[3]);if(!d)return route.fulfill({status:404,contentType:'application/json',body:'{"detail":"task not found"}'});if(parts[4]==='chunk'){assert.equal(Number(req.headers()['x-upload-offset']),d.received);d.received+=req.postDataBuffer().length;uploads++;}
    else if(parts[4]==='complete'){d.status='completed';d.resourceId=next+++100;d.sizeText='0.01 MB';works.find(w=>w.workId===d.targetId).allAssets.push({...asset(d.resourceId),origName:d.name,title:d.name});}
    else if(method==='DELETE')d.status='cancelled';
   }
   else if(p.startsWith('/api/media/')){const id=Number(p.split('/').pop()),bytes=[3,4].includes(id)?video:png,contentType=[3,4].includes(id)?'video/webm':'image/png',range=req.headers().range;
    if(range){const m=/bytes=(\d+)-(\d*)/.exec(range),start=Number(m[1]),end=m[2]?Math.min(Number(m[2]),bytes.length-1):bytes.length-1;return route.fulfill({status:206,contentType,headers:{'accept-ranges':'bytes','content-range':`bytes ${start}-${end}/${bytes.length}`},body:bytes.subarray(start,end+1)});}
    return route.fulfill({contentType,body:bytes});
   }
   await route.fulfill({contentType:'application/json',body:JSON.stringify(d)});
  });
  try{
   await page.goto(base,{waitUntil:'domcontentloaded',timeout:45000});await page.waitForSelector('.vcard[data-id="w1"]');await overflow(page);
   await page.locator('.vcard[data-id="w1"]').first().click();await page.locator('.real-media').evaluate(e=>e.decode());await page.locator('.content-controls').getByRole('button',{name:'下一个 ▶'}).click();assert.ok((await page.locator('.content-status').textContent()).startsWith('2 / 2'));await overflow(page);await page.locator('#player-close').click();
   await page.waitForSelector('.vcard[data-id="w2"] .video-cover',{timeout:30000});await page.locator('.vcard[data-id="w2"]').first().click();await page.waitForFunction(()=>document.querySelector('video.real-media')?.readyState>=2);const old=await page.locator('video').elementHandle();await page.locator('.content-playlist button').nth(1).click();await page.locator('#player-close').click();assert.equal(await old.evaluate(e=>e.isConnected||!!e.getAttribute('src')||!e.paused),false);assert.equal(await page.locator('video').count(),0);
   await page.locator('.vcard[data-id="w3"]').last().click();assert.equal(await page.locator('.content-body figure').count(),1);await overflow(page);await page.locator('#player-close').click();
   assert.ok(await page.evaluate(()=>{const t=performance.now();document.getElementById('replay-popup').click();return !document.getElementById('ad-modal').hidden&&performance.now()-t<250;}));await page.locator('#ad-modal-close').click();
   await page.goto(base+'/members.html?id=4');await page.waitForSelector('#member-facts tr');assert.equal(await page.locator('#member-related a').count(),1);await overflow(page);
   await page.goto(base+'/upload.html');await page.waitForFunction(()=>!document.getElementById('btn-upload').disabled);await page.locator('#btn-upload').click();assert.equal(await page.locator('#result').textContent(),'您还未登陆，请在登陆后上传！');await page.locator('#result a').click();await page.waitForSelector('dialog[open]');await page.locator('#auth-switch').click();await page.locator('dialog [name=username]').fill('mock');await page.locator('dialog [name=password]').fill('x');await page.locator('dialog [name=confirm]').fill('x');await page.locator('dialog button[type=submit]').click();await page.waitForURL('**/upload.html');await page.waitForFunction(()=>!document.getElementById('btn-upload').disabled);
   await page.locator('#f-title').fill('多选 UI 验证');await page.locator('#f-file').setInputFiles([{name:'a.png',mimeType:'image/png',buffer:png},{name:'b.png',mimeType:'image/png',buffer:png}]);await page.waitForSelector('#previews .asset-row:nth-child(2)');await page.locator('#btn-upload').click();await page.waitForFunction(()=>document.getElementById('result').textContent.includes('已整体保存并发布'),null,{timeout:15000});assert.equal(uploads,2);await overflow(page);await page.screenshot({path:path.join(out,name+'-'+width+'-upload.png'),fullPage:true});assert.deepEqual(errors,[]);
   console.log(name+' '+width+'x'+height+': mocked grouped upload/gallery/playlist/article/wiki/login/cover/close/replay PASS');
  }catch(e){await page.screenshot({path:path.join(out,name+'-'+width+'-failure.png'),fullPage:true});console.error(page.url(),await page.locator('#result').textContent().catch(()=>''),errors);throw e;}
  finally{await context.close();}
 }
 await browser.close();
}})().catch(e=>{console.error(e);process.exit(1);});

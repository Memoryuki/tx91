// Production acceptance: block all mutation requests, never use live account sessions.
const {chromium,firefox}=require('/home/aooster/hapi-custom/node_modules/playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process'),{createHash}=require('node:crypto');
const base='https://tx91.memoryuki.cn',root=path.resolve(__dirname,'..'),out=path.join(root,'output/playwright/navigation-rss');
const commentTarget=JSON.parse(execFileSync('python3',['-c',`import sqlite3,json
c=sqlite3.connect('file:/home/aooster/homelab/apps/tx91-data/data.db?mode=ro',uri=True)
result=None
for cid,target in c.execute('SELECT id,target FROM comments WHERE deleted=0 ORDER BY id DESC'):
 key=target.split(':')[0]
 if key.startswith('w'):
  ok=c.execute("SELECT 1 FROM contents WHERE id=? AND domain='work' AND status='published' AND deleted_at=0",(key[1:],)).fetchone()
 elif key.startswith('r'):
  ok=c.execute("SELECT 1 FROM resources WHERE id=? AND parent_kind='' AND deleted_at=0 AND filename=?",(key[1:],target.split(':',1)[1])).fetchone()
 else:continue
 if ok:result={'key':key,'id':cid,'url':'/?work='+('w' if key[0]=='w' else '')+key[1:]+'&comment='+str(cid)};break
print(json.dumps(result))`],{encoding:'utf8'}));
(async()=>{const results=[];fs.mkdirSync(out,{recursive:true});for(const [name,engine] of [['chromium',chromium],['firefox',firefox]]){
 const browser=await engine.launch({headless:true,...(name==='firefox'?{executablePath:'/home/aooster/.cache/ms-playwright/firefox-1539/firefox/firefox'}:{})});
 try{
  const context=await browser.newContext({viewport:{width:1280,height:900}}),p=await context.newPage(),errors=[],blocked=[];p.on('pageerror',e=>errors.push(e.message));
  let mocked=false;
  await context.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());if(u.origin!==base)return route.abort();
   if(!['GET','HEAD'].includes(req.method())){blocked.push(u.pathname);return route.fulfill({json:{ok:true,views:0}});}
   if(mocked){
    const fixtures={
     '/api/auth/me':{user:{id:5,username:'验收账号'}},'/api/permissions':{admin:true},
     '/api/profile':{id:5,username:'验收账号',bio:'已填写的资料\n第二行',phone:'123456',email:'test@example.test',student:'s123',custom:[{label:'介绍',value:'公开资料\n第二行',public:true}],visibility:['email']},'/api/content/mine':{works:[],members:[],resources:[]},'/api/trash':{items:[],total:0,page:1,pageSize:20},
     '/api/admin/overview':{counts:{users:5,resources:63,comments:4},originalBytes:400708391,trashBytes:0,disk:{free:100*1024**3},storageBytes:{backups:600000000,previews:25000000,playback:0,thumbnails:1000000,avatars:200000},queue:[],audit:[]},
     '/api/admin/charts':{types:[{label:'视频',count:30},{label:'图片',count:25},{label:'其他文件',count:8}],views:123,uploads:[],members:[]},
     '/api/admin/pmv/sources':[],
     '/api/admin/accounts':{items:[{id:1,username:'验收成员',files:2}],total:1,page:1,pageSize:20}
    };
    if(Object.hasOwn(fixtures,u.pathname))return route.fulfill({json:fixtures[u.pathname]});
   }
   return route.continue();
  });
  await p.goto(base+'/');await p.waitForSelector('.vcard');await p.evaluate(()=>document.querySelectorAll('.modal-overlay:not(#player-modal)').forEach(n=>n.hidden=true));
  const publicFiles=['index.html','admin.html','profile.html','members.html','upload.html','updates.html','login.html','js/admin.js','js/auth.js','js/main.js','js/community.js','js/members.js','js/profile.js','css/experience.css','css/profile.css','css/community.css','css/catalog.css','js/pmv-inbox.js','js/game-options.js','js/upload.js'];
  const hashes=await p.evaluate(async files=>Promise.all(files.map(async rel=>{const r=await fetch('/'+(rel==='index.html'?'':rel),{cache:'reload'});if(!r.ok)throw Error(rel+': '+r.status);const digest=await crypto.subtle.digest('SHA-256',await r.arrayBuffer());return {path:rel,sha256:[...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('')};})),publicFiles);
  for(const f of hashes)assert.equal(f.sha256,createHash('sha256').update(fs.readFileSync(path.join(root,f.path))).digest('hex'),f.path);
  assert.equal(await p.locator('#personal-link,#logout-btn').count(),0);
  await p.waitForFunction(()=>Array.from(document.querySelectorAll('select[aria-label="资源分类"] option')).some(n=>n.textContent==='PMV'));
  const response=p.waitForResponse(r=>r.url().includes('/api/catalog?')&&new URL(r.url()).searchParams.get('category')==='PMV专区');await p.selectOption('select[aria-label="资源分类"]','PMV专区');assert.ok((await response).ok());
  assert.equal(await p.locator('#main-nav [data-pmv]').count(),1);assert.equal(await p.getByLabel('游戏日期',{exact:true}).isVisible(),true);assert.equal(await p.locator('.footer-links a[href="/rss.xml"]').count(),1);
  const copy=await p.locator('.disclaimer').textContent();assert.ok(copy.includes('未成年人请在父母陪同下观看')&&copy.includes('广告没有跳转地址'));
  const feed=await p.evaluate(async()=>{const r=await fetch('/rss.xml');const text=await r.text(),xml=new DOMParser().parseFromString(text,'application/xml');const cached=await fetch('/rss.xml',{headers:{'If-None-Match':r.headers.get('etag')}});return {status:r.status,type:r.headers.get('content-type'),errors:xml.querySelectorAll('parsererror').length,items:xml.querySelectorAll('item').length,cached:cached.status,titles:[...xml.querySelectorAll('item>title')].map(n=>n.textContent)};});
  assert.equal(feed.status,200);assert.equal(feed.errors,0);assert.ok(feed.items>0&&feed.items<=50);assert.ok(feed.type.includes('application/rss+xml'));assert.ok([200,304].includes(feed.cached));assert.ok(feed.titles.includes('账号导航、评论定位与RSS'));
  await p.goto(base+'/admin.html');await p.waitForFunction(()=>document.querySelector('#admin-message').textContent.includes('管理员账号'));assert.equal(await p.locator('#admin-tabs').isVisible(),false);
  const legacy=await p.evaluate(async()=>{const r=await fetch('/pmv.html?map=亚海悬城');return {status:r.status,url:r.url,redirected:r.redirected};});assert.equal(legacy.status,200);assert.equal(legacy.redirected,true);assert.equal(new URL(legacy.url).searchParams.get('category'),'PMV专区');assert.equal(new URL(legacy.url).searchParams.get('map'),'亚海悬城');
  const denied=await p.evaluate(async()=>Promise.all(['/api/admin/accounts','/api/admin/charts','/api/admin/comments','/api/admin/pmv/sources'].map(async url=>(await fetch(url)).status)));assert.ok(denied.every(n=>n===401));
  if(commentTarget){await p.goto(base+commentTarget.url);await p.waitForSelector('.comment-focused');assert.equal(await p.locator('.comment-focused').getAttribute('data-comment-id'),String(commentTarget.id));}
  mocked=true;
  await p.goto(base+'/profile.html');await p.waitForSelector('#profile-card:not([hidden])');assert.equal(await p.locator('#profile-heading').textContent(),'我的资料');assert.equal(await p.locator('#profile-editor').isVisible(),false);await p.locator('#edit-profile').click();assert.equal(await p.locator('#edit-profile').textContent(),'取消编辑');assert.equal(await p.locator('#p-bio').inputValue(),'已填写的资料\n第二行');assert.equal(await p.locator('#profile-card #profile-editor').isVisible(),true);await p.locator('#edit-profile').click();assert.equal(await p.locator('#security-box,#close-profile,#profile-trash .box').count(),0);await p.locator('#account-status>a').hover();assert.equal(await p.locator('.account-dropdown').getByRole('button',{name:'修改密码',exact:true}).isVisible(),true);await p.locator('.account-dropdown').getByRole('button',{name:'修改密码',exact:true}).click();await p.waitForSelector('#password-dialog[open]');assert.equal(await p.locator('main #password-form').count(),0);await p.keyboard.press('Escape');await p.locator('.page-heading').click();
  await p.screenshot({path:path.join(out,'public-'+name+'-profile.png'),fullPage:true});
  await p.locator('#edit-profile').click();for(const width of [1280,390]){await p.setViewportSize({width,height:900});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await p.screenshot({path:path.join(out,'public-'+name+'-inline-edit-'+width+'.png'),fullPage:true});}await p.locator('#edit-profile').click();await p.setViewportSize({width:1280,height:900});
  await p.goto(base+'/profile.html?id=1');await p.waitForFunction(()=>document.querySelector('#profile-heading').textContent==='TA的资料');
  await p.goto(base+'/admin.html');await p.waitForSelector('.pie-leader');assert.equal(await p.locator('a[href="pmv.html#pmv-inbox"]').count(),0);
  await p.locator('#admin-tabs').getByRole('button',{name:'PMV素材',exact:true}).click();await p.waitForFunction(()=>document.querySelector('#admin-content').textContent.includes('暂无游戏素材'));await p.locator('#admin-tabs').getByRole('button',{name:'概况',exact:true}).click();await p.waitForSelector('.pie-leader');
  const chart=p.locator('.pie-chart').first(),before=await chart.locator('.pie-leader').first().getAttribute('points'),r=await chart.boundingBox();await p.mouse.move(r.x+r.width*.65,r.y+r.height*.5);await p.mouse.down();await p.mouse.move(r.x+r.width*.5,r.y+r.height*.8,{steps:10});await p.mouse.up();assert.notEqual(await chart.locator('.pie-leader').first().getAttribute('points'),before);
  await p.screenshot({path:path.join(out,'public-'+name+'-charts.png'),fullPage:true});
  await p.setViewportSize({width:390,height:844});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await p.screenshot({path:path.join(out,'public-'+name+'-charts-mobile.png'),fullPage:true});
  await p.locator('#admin-tabs').getByRole('button',{name:'账号',exact:true}).click();await p.waitForSelector('.account-row');assert.ok((await p.locator('.account-row').textContent()).includes('成员 ·'));
  assert.deepEqual(errors,[]);results.push({browser:name,publicAssetHashes:hashes.length,publicRSS:true,legacyPMVRedirect:true,adminPMVInboxUI:true,inlineProfileAndPasswordDialog:true,realCommentLink:!!commentTarget,guestPermissionDenied:true,mockedAccountUI:true,mockedChartUI:true,mobileBounds:true,blockedMutationPaths:[...new Set(blocked)],errors});
 }finally{await browser.close();}
}fs.writeFileSync(path.join(out,'public-browser.json'),JSON.stringify(results,null,2));console.log(results);})().catch(e=>{console.error(e);process.exitCode=1;});

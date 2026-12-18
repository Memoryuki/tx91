const {chromium,firefox}=require('/home/aooster/hapi-custom/node_modules/playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{spawn,execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),base='http://127.0.0.1:8795';
(async()=>{
 try{await fetch(base+'/api/health');throw Error('8795 already in use');}catch(e){if(e.message==='8795 already in use')throw e;}
 const out=path.join(root,'output/playwright/site-shell');fs.mkdirSync(out,{recursive:true});const data=fs.mkdtempSync(path.join(out,'state-'));
 const server=spawn(path.join(root,'.venv/bin/python'),['-m','uvicorn','backend.app:app','--host','127.0.0.1','--port','8795'],{cwd:root,env:{...process.env,TX91_DATA_DIR:data,TX91_ORIGIN:base,TX91_SECURE_COOKIE:'0',TX91_FILEBROWSER_SECRET_PATH:'',TX91_FILEBROWSER_FILES:path.join(data,'fb-files')},stdio:'ignore'});
 let browser;
 try{
  for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
  const ff=process.env.TEST_BROWSER==='firefox';browser=await(ff?firefox:chromium).launch({headless:true,...(ff?{executablePath:'/home/aooster/.cache/ms-playwright/firefox-1539/firefox/firefox'}:{})});
  const context=await browser.newContext({viewport:{width:1280,height:900}}),p=await context.newPage(),errors=[],results=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/api/auth/me',r=>p.url().includes('/login.html')?r.fulfill({json:{user:null}}):r.continue());
  await context.addInitScript(()=>{localStorage.setItem('tx91-age-passed','1');localStorage.setItem('tx91-fx-off','1');});
  p.on('domcontentloaded',()=>p.addStyleTag({content:'.modal-overlay,.ad-popup,.win-popup,.exit-popup{display:none!important}'}).catch(()=>{}));
  const register=await context.request.post(base+'/api/auth/register',{data:{username:'统一顶栏测试',password:'test'}});assert.ok(register.ok());
  const uid=(await register.json()).user.id;
  execFileSync(path.join(root,'.venv/bin/python'),['-c','import sqlite3,sys;c=sqlite3.connect(sys.argv[1]);c.execute("INSERT INTO administrators VALUES(?)",(int(sys.argv[2]),));c.commit()',path.join(data,'data.db'),String(uid)]);
  assert.ok((await context.request.post(base+'/api/upload',{multipart:{title:'字号测试资源',file:{name:'fixture.txt',mimeType:'text/plain',buffer:Buffer.from('font test')}}})).ok());
  for(const file of ['index.html','profile.html','upload.html','members.html','updates.html','admin.html','login.html','ad.html']){
   await p.goto(base+'/'+file);await p.waitForSelector(file==='login.html'?'.site-topbar [data-auth=login]':'.site-topbar [data-account-status] a');await p.waitForTimeout(250);
   if(file==='login.html')await p.keyboard.press('Escape');
   if(file==='admin.html')await p.waitForSelector('.pie-chart');
   assert.equal(await p.locator('.site-topbar').count(),1);
   assert.equal(await p.locator('.page-nav #account-status').count(),file==='profile.html'?1:0);
   assert.equal(await p.locator('[id=account-status]').count(),1);
   if(file!=='index.html')assert.equal(await p.locator('.page-nav>a').first().getAttribute('href'),'/');
   await p.locator('[data-size=mid]').click();await p.waitForTimeout(150);
   await p.evaluate(()=>{
    const sample=document.createElement('div');sample.id='dynamic-font-fixture';sample.style.fontSize='17px';sample.innerHTML='<span>动态文字</span><input value="表单文字"><button>动态按钮</button>';document.querySelector('.wrap,.adpage-wrap,.wiki-wrap').append(sample);
    const style=document.createElement('style');style.textContent='#dynamic-font-fixture:before{content:"伪元素";font-size:19px}';document.head.append(style);
   });await p.waitForTimeout(100);
   const sampled=await p.evaluate(()=>{
    window.fontSamples=Array.from(document.querySelectorAll('body *')).filter(e=>!['SCRIPT','STYLE','LINK'].includes(e.tagName)).map(el=>({el,size:parseFloat(getComputedStyle(el).fontSize)}));return fontSamples.length;
   });
   for(const [size,factor] of [['big',1.25],['small',.875],['mid',1]]){
    await p.locator('[data-size='+size+']').click();await p.waitForTimeout(180);
    const mismatches=await p.evaluate(factor=>fontSamples.filter(s=>s.el.isConnected&&Math.abs(parseFloat(getComputedStyle(s.el).fontSize)-s.size*factor)>.1).map(s=>({tag:s.el.tagName,cls:s.el.className,old:s.size,new:getComputedStyle(s.el).fontSize})),factor);
    assert.deepEqual(mismatches,[],file+' '+size+' every element scales');
    assert.ok(Math.abs(await p.locator('#dynamic-font-fixture').evaluate(el=>parseFloat(getComputedStyle(el,'::before').fontSize))-19*factor)<.1);
   }
   await p.locator('[data-size=big]').click();
   for(const width of [1280,861,768,390,320]){
    await p.setViewportSize({width,height:900});await p.waitForTimeout(180);
    const over=await p.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,items:Array.from(document.querySelectorAll('body *')).filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.right>innerWidth+1&&getComputedStyle(e).position!=='fixed';}).slice(0,8).map(e=>e.tagName+'.'+e.className)}));
    if(over.scroll>width){await p.screenshot({path:path.join(out,'overflow.png'),fullPage:true});console.log(await p.evaluate(()=>Array.from(document.querySelectorAll('body *')).filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.right>innerWidth+1;}).map(e=>({tag:e.tagName,id:e.id,cls:e.className,x:e.getBoundingClientRect().x,width:e.getBoundingClientRect().width,right:e.getBoundingClientRect().right,overflow:getComputedStyle(e).overflow}))));}
    assert.ok(over.scroll<=width,file+' big overflow '+JSON.stringify(over));
    if(file==='index.html'&&width>860){const heights=await p.evaluate(()=>Array.from(document.querySelectorAll('.mid-stack,.sidebar-stack')).map(e=>e.getBoundingClientRect().height));assert.ok(Math.max(...heights)-Math.min(...heights)<=1);}
   }
   await p.screenshot({path:path.join(out,(ff?'firefox-':'chromium-')+file+'.png'),fullPage:true});
   await p.setViewportSize({width:1280,height:900});
   await p.reload();await p.waitForSelector('.site-topbar');assert.equal(await p.evaluate(()=>getComputedStyle(document.documentElement).fontSize),'20px');
   results.push({page:file,sampled});
  }
  // Saved size carries to a different page and updates another open tab.
  const other=await context.newPage();await other.goto(base+'/members.html');await other.waitForSelector('.site-topbar');
  assert.equal(await other.locator('[data-size=big]').getAttribute('aria-pressed'),'true');
  await p.locator('[data-size=small]').click();await other.waitForFunction(()=>getComputedStyle(document.documentElement).fontSize==='14px');
  await p.locator('#fx-off').uncheck();await other.waitForFunction(()=>!document.body.classList.contains('fx-off'));
  // Profile retains its password/logout menu; shared bar reflects logout too.
  await p.goto(base+'/profile.html');await p.waitForSelector('.page-nav #account-status>a');await p.locator('.page-nav #account-status>a').hover();
  await p.locator('.account-dropdown').getByRole('button',{name:'修改密码',exact:true}).click();assert.ok(await p.locator('#password-dialog').isVisible());
  const inputSize=await p.locator('#pw-current').evaluate(e=>parseFloat(getComputedStyle(e).fontSize));
  await p.evaluate(()=>TX91Shell.setFontSize('big'));assert.ok(Math.abs(await p.locator('#pw-current').evaluate(e=>parseFloat(getComputedStyle(e).fontSize))-inputSize*20/14)<.1);
  await p.keyboard.press('Escape');await p.locator('.page-nav #account-status>a').hover();await p.locator('.account-dropdown').getByRole('button',{name:'退出登录',exact:true}).click();
  await p.waitForFunction(()=>document.querySelector('.site-topbar [data-account-status]').textContent==='未登录');
  await p.locator('.site-topbar [data-auth=login]').click();assert.ok(await p.locator('.auth-dialog[open]').isVisible());
  assert.deepEqual(errors,[]);console.log('PASS shared topbar, all-element font ratios, dynamic text/pseudo-elements/forms, eight pages, five widths, saved/cross-tab settings, profile menus, login/logout:',results);
 }finally{if(browser)await browser.close();server.kill('SIGTERM');await new Promise(r=>server.once('exit',r));}
})().catch(e=>{console.error(e);process.exitCode=1;});

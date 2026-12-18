const {chromium,firefox,request}=require('/home/aooster/hapi-custom/node_modules/playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..'),base='http://127.0.0.1:8795';
(async()=>{
 try{await fetch(base+'/api/health');throw Error('8795 already in use');}catch(e){if(e.message==='8795 already in use')throw e;}
 const out=path.join(root,'output/playwright/profile-inline');fs.mkdirSync(out,{recursive:true});const data=fs.mkdtempSync(path.join(out,'state-')),log=fs.openSync(path.join(data,'server.log'),'a');
 const server=spawn(path.join(root,'.venv/bin/python'),['-m','uvicorn','backend.app:app','--host','127.0.0.1','--port','8795','--no-proxy-headers'],{cwd:root,env:{...process.env,TX91_DATA_DIR:data,TX91_ORIGIN:base,TX91_SECURE_COOKIE:'0',TX91_FILEBROWSER_SECRET_PATH:'',TX91_FILEBROWSER_FILES:path.join(data,'fb-files')},stdio:['ignore',log,log]});
 let browser;
 try{
  for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
  const results=[];
  for(const [name,engine] of [['chromium',chromium],['firefox',firefox]]){
   browser=await engine.launch({headless:true,...(name==='firefox'?{executablePath:'/home/aooster/.cache/ms-playwright/firefox-1539/firefox/firefox'}:{})});
   const context=await browser.newContext({viewport:{width:1280,height:900}}),p=await context.newPage(),errors=[],mutations=[];p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))mutations.push(new URL(r.url()).pathname);});
   const username='资料测试'+name,visitorName='访客'+name;
   async function json(r){assert.ok(r.ok(),await r.text());return r.json();}
   const uid=(await json(await context.request.post(base+'/api/auth/register',{data:{username,password:'old-password'}}))).user.id;
   const oldSession=await request.newContext();await json(await oldSession.post(base+'/api/auth/login',{data:{username,password:'old-password'}}));
   const visitor=await browser.newContext();await json(await visitor.request.post(base+'/api/auth/register',{data:{username:visitorName,password:'test'}}));
   const initial={username,bio:'原来的签名\n第二行',phone:'123456',email:'old@example.test',student:'s123',visibility:['email'],custom:[{label:'专业',value:'第一行\n第二行',public:true},{label:'秘密',value:'仅本人可见',public:false}]};
   await json(await context.request.put(base+'/api/profile',{data:initial}));
   await p.goto(base+'/profile.html');await p.locator('#edit-profile').waitFor({state:'visible'});assert.equal(await p.locator('#edit-profile').textContent(),'编辑');assert.equal(await p.locator('#profile-bio').textContent(),initial.bio);assert.equal(await p.locator('#security-box,#close-profile').count(),0);
   assert.equal(await p.locator('#profile-trash .box').count(),0);assert.equal(await p.locator('#profile-trash .trash-panel').evaluate(n=>getComputedStyle(n).borderTopWidth),'0px');
   await p.locator('#edit-profile').click();assert.equal(await p.locator('#edit-profile').textContent(),'取消编辑');assert.equal(await p.locator('#profile-card #profile-editor').isVisible(),true);assert.equal(await p.locator('#profile-editor .box-title').count(),0);
   for(const key of ['username','bio','phone','email','student'])assert.equal(await p.locator('#profile-form [name='+key+']').inputValue(),initial[key]);
   assert.equal(await p.locator('[name=public-email]').isChecked(),true);assert.equal(await p.locator('[name=public-phone]').isChecked(),false);
   const value=p.locator('#custom-fields textarea').first();assert.equal(await value.inputValue(),initial.custom[0].value);await value.fill('临时内容');await value.press('Shift+Enter');await p.keyboard.insertText('没有保存');assert.equal(await value.inputValue(),'临时内容\n没有保存');
   await p.locator('#p-avatar').setInputFiles({name:'cancelled.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlWQAAAAASUVORK5CYII=','base64')});
   await p.locator('#edit-profile').click();assert.equal(await p.locator('#profile-editor').isVisible(),false);assert.equal((await json(await context.request.get(base+'/api/profile'))).custom[0].value,initial.custom[0].value);assert.ok(!mutations.includes('/api/profile/avatar'));
   await p.locator('#edit-profile').click();assert.equal(await value.inputValue(),initial.custom[0].value);await value.fill('公开资料');await value.press('Shift+Enter');await p.keyboard.insertText('可以分行填写');
   await p.locator('#p-bio').fill('新的签名');await p.locator('#p-bio').press('Shift+Enter');await p.keyboard.insertText('第二行');await p.locator('#add-field').click();const extra=p.locator('#custom-fields .custom-field').last();await extra.locator('input:not([type=checkbox])').fill('补充');await extra.locator('textarea').fill('新的私密资料\n仍不公开');
   await p.locator('#profile-form [type=submit]').click();await p.waitForFunction(()=>document.querySelector('#profile-message').textContent==='资料已保存');assert.equal(await p.locator('#edit-profile').textContent(),'编辑');
   const saved=await json(await context.request.get(base+'/api/profile'));assert.equal(saved.bio,'新的签名\n第二行');assert.equal(saved.custom[0].value,'公开资料\n可以分行填写');assert.equal(saved.custom[2].value,'新的私密资料\n仍不公开');
   await p.reload();await p.locator('#edit-profile').waitFor({state:'visible'});assert.equal(await p.locator('#profile-bio').textContent(),saved.bio);assert.equal(await p.locator('#public-details dd').first().evaluate(n=>getComputedStyle(n).whiteSpace),'pre-wrap');
   const vp=await visitor.newPage();await vp.goto(base+'/profile.html?id='+uid);await vp.waitForFunction(()=>document.querySelector('#profile-heading').textContent==='TA的资料');assert.equal(await vp.locator('#edit-profile').isVisible(),false);assert.ok((await vp.locator('#public-details').textContent()).includes('公开资料\n可以分行填写'));assert.ok(!(await vp.locator('#public-details').textContent()).includes('仅本人可见'));
   await p.locator('#edit-profile').click();await p.locator('#p-username').fill(visitorName);await p.locator('#profile-form [type=submit]').click();await p.waitForFunction(()=>document.querySelector('#profile-message').textContent.includes('已被使用'));assert.equal(await p.locator('#profile-editor').isVisible(),true);assert.equal(await p.locator('#p-username').inputValue(),visitorName);await p.locator('#edit-profile').click();
   // Other pages use the shared grey account bar; only profile keeps its nav menu.
   for(const page of ['/profile.html','/members.html','/upload.html','/updates.html','/admin.html','/login.html']){
    await p.goto(base+page);await p.waitForSelector('.site-topbar [data-account-status]>a');
    assert.equal(await p.locator('.page-nav #account-status').count(),page==='/profile.html'?1:0);
    if(page==='/profile.html'){
      await p.locator('#account-status>a').hover();await p.locator('.account-dropdown').getByRole('button',{name:'修改密码',exact:true}).click();await p.waitForSelector('#password-dialog[open]');assert.equal(await p.locator('main #password-form').count(),0);await p.keyboard.press('Escape');assert.equal(await p.locator('#password-dialog').isVisible(),false);
    }
   }
   await p.goto(base+'/profile.html');await p.locator('#edit-profile').waitFor({state:'visible'});await p.locator('#edit-profile').click();await p.locator('#p-bio').fill('弹窗不会丢失未保存内容');
   const openPassword=async()=>{await p.locator('#account-status>a').hover();await p.locator('.account-dropdown').getByRole('button',{name:'修改密码',exact:true}).click();await p.waitForSelector('#password-dialog[open]');};
   await openPassword();await p.locator('#pw-current').fill('old-password');await p.locator('#pw-new').fill('new-password');await p.locator('#pw-confirm').fill('different');await p.locator('#password-form [type=submit]').click();await p.waitForFunction(()=>document.querySelector('#password-message').textContent.includes('不一致'));
   await p.locator('#pw-confirm').fill('new-password');await p.locator('#pw-current').fill('wrong');await p.locator('#password-form [type=submit]').click();await p.waitForFunction(()=>document.querySelector('#password-message').textContent==='当前密码错误');
   await p.locator('#pw-current').fill('old-password');await p.locator('#password-form [type=submit]').click();await p.waitForFunction(()=>document.querySelector('#password-message').textContent.includes('密码已修改'));assert.equal((await json(await oldSession.get(base+'/api/auth/me'))).user,null);assert.equal((await json(await context.request.get(base+'/api/auth/me'))).user.id,uid);assert.deepEqual(await p.locator('#password-form input').evaluateAll(nodes=>nodes.map(n=>n.value)),['','','']);
   await p.locator('#password-cancel').click();assert.equal(await p.locator('#p-bio').inputValue(),'弹窗不会丢失未保存内容');await p.locator('#edit-profile').click();
   for(const width of [1280,390,320]){
    await p.setViewportSize({width,height:844});assert.equal(await p.locator('#profile-trash .trash-panel').evaluate(n=>getComputedStyle(n).paddingLeft),'0px');await p.locator('#edit-profile').click();assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await p.screenshot({path:path.join(out,name+'-edit-'+width+'.png'),fullPage:true});await p.locator('#edit-profile').click();
    const height=await p.locator('main').evaluate(n=>n.getBoundingClientRect().height);await openPassword();assert.equal(await p.locator('main').evaluate(n=>n.getBoundingClientRect().height),height);assert.ok(await p.locator('#password-dialog').evaluate(n=>{const r=n.getBoundingClientRect();return r.x>=0&&r.right<=innerWidth;}));await p.screenshot({path:path.join(out,name+'-password-'+width+'.png'),fullPage:true});await p.locator('#pw-current').fill('should-clear');await p.keyboard.press('Escape');await p.waitForFunction(()=>document.querySelector('#pw-current').value==='');
   }
   const legacy=await json(await context.request.post(base+'/api/upload',{multipart:{title:'可恢复的资源',file:{name:'file.txt',mimeType:'text/plain',buffer:Buffer.from('fixture')}}}));await json(await context.request.delete(base+'/api/resources/'+legacy.id));await p.reload();await p.waitForSelector('#profile-trash .community-row');assert.equal(await p.locator('#profile-trash .box').count(),0);await p.locator('#profile-trash').getByRole('button',{name:'恢复',exact:true}).click();await p.waitForFunction(()=>document.querySelector('#profile-trash')?.textContent.includes('回收站为空'));
   assert.deepEqual(errors,[]);results.push({browser:name,inlinePreFilledEditor:true,cancelDiscardsUnsavedAvatarAndText:true,multilinePersistenceAndPrivacy:true,saveErrorsKeepInput:true,sharedAccountBarAndProfilePasswordMenu:true,passwordChangeRevokesOldSession:true,passwordClearedOnClose:true,noTrashBorder:true,trashRestore:true,mobileBounds:true,errors});await oldSession.dispose();await browser.close();browser=null;
  }
  fs.writeFileSync(path.join(out,'browser.json'),JSON.stringify(results,null,2));console.log(results);
 }finally{if(browser)await browser.close();server.kill('SIGTERM');await new Promise(resolve=>server.once('exit',resolve));fs.closeSync(log);}
})().catch(e=>{console.error(e);process.exitCode=1;});

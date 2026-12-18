const {chromium,firefox,request}=require('/home/aooster/hapi-custom/node_modules/playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{spawn,execFileSync}=require('node:child_process'),{randomBytes}=require('node:crypto');
const root=path.resolve(__dirname,'..'),base='http://127.0.0.1:8795',nonce=()=>randomBytes(16).toString('hex');
(async()=>{
  try{await fetch(base+'/api/health');throw Error('8795 already in use');}catch(e){if(e.message==='8795 already in use')throw e;}
  const output=path.join(root,'output/playwright/navigation-rss');fs.mkdirSync(output,{recursive:true});
  const data=fs.mkdtempSync(path.join(output,'state-')),log=fs.openSync(path.join(data,'server.log'),'a');
  const server=spawn(path.join(root,'.venv/bin/python'),['-m','uvicorn','backend.app:app','--host','127.0.0.1','--port','8795','--no-proxy-headers'],{cwd:root,env:{...process.env,TX91_DATA_DIR:data,TX91_ORIGIN:base,TX91_SECURE_COOKIE:'0',TX91_FILEBROWSER_SECRET_PATH:'',TX91_FILEBROWSER_FILES:path.join(data,'fb-files')},stdio:['ignore',log,log]});
  let browser;
  try{
    for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
    const api=await request.newContext({baseURL:base}),other=await request.newContext({baseURL:base});
    async function json(response){assert.ok(response.ok(),await response.text());return response.json();}
    const uid=(await json(await api.post('/api/auth/register',{data:{username:'导航测试管理员',password:'test'}}))).user.id;
    const otherId=(await json(await other.post('/api/auth/register',{data:{username:'导航测试成员',password:'test'}}))).user.id;
    execFileSync(path.join(root,'.venv/bin/python'),['-c','import sqlite3,sys;c=sqlite3.connect(sys.argv[1]);c.execute("INSERT INTO administrators VALUES(?)",(int(sys.argv[2]),));c.commit()',path.join(data,'data.db'),String(uid)]);
    const article=await json(await api.post('/api/works',{data:{kind:'article',title:'评论目标文章',requestId:nonce()}}));
    await json(await api.put('/api/works/'+article.workId,{data:{title:'评论目标文章',body:'文章正文',publish:true,version:article.version,assetIds:[]}}));
    // Ensure the target isn't in the first home-page catalog response.
    for(let i=0;i<14;i++){const w=await json(await api.post('/api/works',{data:{kind:'article',title:'新文章'+i,requestId:nonce()}}));await json(await api.put('/api/works/'+w.workId,{data:{title:'新文章'+i,body:'正文',publish:true,version:w.version,assetIds:[]}}));}
    const member=await json(await api.post('/api/members',{data:{title:'评论目标成员',requestId:nonce()}}));
    await json(await api.put('/api/members/'+member.memberId,{data:{title:'评论目标成员',body:'成员正文',publish:true,version:member.version,assetIds:[]}}));
    await json(await api.post('/api/upload',{multipart:{title:'文本文件',category:'test',file:{name:'file.txt',mimeType:'text/plain',buffer:Buffer.from('fixture')}}}));
    await json(await api.post('/api/upload',{multipart:{title:'测试图片',category:'test',file:{name:'file.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlWQAAAAASUVORK5CYII=','base64')}}}));
    const pmv=await json(await api.post('/api/works',{data:{kind:'pmv',title:'测试PMV',requestId:nonce()}}));
    const video=await json(await api.post('/api/upload',{multipart:{title:'PMV视频',targetType:'work',targetId:String(pmv.workId),file:{name:'sample.webm',mimeType:'video/webm',buffer:fs.readFileSync(path.join(root,'output/playwright/sample.webm'))}}}));
    await json(await api.put('/api/works/'+pmv.workId,{data:{title:'测试PMV',version:pmv.version,publish:true,assetIds:[video.id],game_date:'2026-10-16',game_map:'亚海悬城',game_mode:'竞技模式',player_id:String(uid)}}));
    const ids=JSON.parse(execFileSync(path.join(root,'.venv/bin/python'),['-c',`import sqlite3,sys,time,secrets,json
c=sqlite3.connect(sys.argv[1]);uid=int(sys.argv[2]);key=sys.argv[3]
def add(key,parent,body):
 return c.execute('INSERT INTO comments(target,author,parent,body,created,request_key) VALUES(?,?,?,?,?,?)',(key,uid,parent,body,time.time(),secrets.token_hex(16))).lastrowid
root=add(key,0,'很早的顶层评论')
for i in range(25):add(key,0,'后来的顶层评论'+str(i))
for i in range(25):reply=add(key,root,'目标回复'+str(i))
member=add('m'+sys.argv[4],0,'成员评论链接')
c.commit();print(json.dumps(dict(root=root,reply=reply,member=member)))`,path.join(data,'data.db'),String(uid),article.id,String(member.memberId)],{encoding:'utf8'}));
    const adminState=await api.storageState(),results=[];
    for(const [name,engine] of [['chromium',chromium],['firefox',firefox]]){
      browser=await engine.launch({headless:true,...(name==='firefox'?{executablePath:'/home/aooster/.cache/ms-playwright/firefox-1539/firefox/firefox'}:{})});
      const context=await browser.newContext({storageState:adminState,viewport:{width:1280,height:900}}),p=await context.newPage(),errors=[];
      p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
      await context.addInitScript(()=>{localStorage.setItem('tx91-age-ok','1');});
      const hideAds=()=>p.evaluate(()=>document.querySelectorAll('.modal-overlay:not(#player-modal),.ad-popup,.win-popup,.exit-popup').forEach(n=>n.hidden=true));
      await p.goto(base+'/');await p.waitForSelector('#account-status a');await hideAds();
      assert.equal(await p.locator('#logout-btn,#personal-link').count(),0);
      assert.equal(await p.locator('#account-status a').textContent(),'导航测试管理员');assert.equal(await p.locator('#account-status a').getAttribute('href'),'/profile.html');
      await p.waitForFunction(()=>Array.from(document.querySelectorAll('select[aria-label="资源分类"] option')).some(o=>o.textContent==='PMV'));
      await p.selectOption('select[aria-label="资源分类"]','PMV专区');await p.waitForFunction(()=>document.querySelectorAll('.vcard').length===1&&document.querySelector('.vtitle').textContent==='测试PMV');
      assert.equal(await p.locator('#main-nav [data-pmv]').count(),1);assert.equal(await p.getByLabel('游戏日期',{exact:true}).isVisible(),true);
      assert.equal(await p.locator('.footer-links a[href="/rss.xml"]').count(),1);assert.equal(await p.locator('link[rel=alternate][type="application/rss+xml"]').count(),1);
      await p.goto(base+'/profile.html');await p.waitForSelector('#profile-card:not([hidden])');assert.equal(await p.locator('#profile-heading').textContent(),'我的资料');assert.equal(await p.locator('#profile-editor').isVisible(),false);
      await p.goto(base+'/profile.html?id='+uid);await p.locator('#edit-profile').waitFor({state:'visible'});assert.equal(await p.locator('#profile-heading').textContent(),'我的资料');
      await p.goto(base+'/profile.html?id='+otherId);await p.waitForFunction(()=>document.querySelector('#profile-heading').textContent==='TA的资料');assert.equal(await p.locator('#edit-profile').isVisible(),false);
      await p.locator('#account-status>a').hover();assert.equal(await p.locator('.account-dropdown').getByRole('button',{name:'退出登录',exact:true}).isVisible(),true);await p.screenshot({path:path.join(output,name+'-profile.png'),fullPage:true});
      await p.goto(base+'/admin.html');await p.waitForSelector('.pie-chart');assert.equal(await p.locator('a[href="pmv.html#pmv-inbox"]').count(),0);
      const chart=p.locator('.pie-chart').first();assert.ok(await chart.locator('.pie-leader').count());
      const before=await chart.locator('path').first().getAttribute('d'),leader=await chart.locator('.pie-leader').first().getAttribute('points'),bounds=await chart.boundingBox();
      await p.mouse.move(bounds.x+bounds.width*.66,bounds.y+bounds.height*.5);await p.mouse.down();await p.waitForTimeout(350);await p.mouse.move(bounds.x+bounds.width*.5,bounds.y+bounds.height*.78,{steps:12});await p.mouse.up();
      assert.notEqual(await chart.locator('path').first().getAttribute('d'),before);assert.notEqual(await chart.locator('.pie-leader').first().getAttribute('points'),leader);assert.equal(await chart.evaluate(n=>n.classList.contains('rotating')),false);
      await chart.focus();const rotated=await chart.getAttribute('style');await p.keyboard.press('ArrowRight');assert.notEqual(await chart.getAttribute('style'),rotated);
      await p.screenshot({path:path.join(output,name+'-charts.png'),fullPage:true});
      for(const width of [390,320]){await p.setViewportSize({width,height:844});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await p.screenshot({path:path.join(output,name+'-charts-'+width+'.png'),fullPage:true});}
      // Verify real touch dragging separately from desktop mouse dragging.
      const touchContext=await browser.newContext({storageState:adminState,viewport:{width:390,height:844},hasTouch:true,isMobile:name==='chromium'}),tp=await touchContext.newPage();
      await tp.goto(base+'/admin.html');await tp.waitForSelector('.pie-chart');const tc=tp.locator('.pie-chart').first(),tb=await tc.boundingBox();
      // Real Chromium touch input exercises pointer capture; Firefox uses mouse coverage above.
      if(name==='chromium'){const session=await touchContext.newCDPSession(tp);await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:tb.x+tb.width*.7,y:tb.y+tb.height*.5}]});await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:tb.x+tb.width*.5,y:tb.y+tb.height*.8}]});await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});assert.ok(await tc.evaluate(n=>n.style.getPropertyValue('--pie-angle')));}
      await touchContext.close();
      await p.setViewportSize({width:1280,height:900});await p.locator('#admin-tabs').getByRole('button',{name:'账号',exact:true}).click();await p.waitForSelector('.account-row');assert.ok((await p.locator('.account-row').allTextContents()).some(t=>t.includes('成员 ·')));assert.ok(!(await p.locator('.account-row').allTextContents()).some(t=>t.includes('正常')));
      await p.locator('#admin-tabs').getByRole('button',{name:'评论',exact:true}).click();await p.waitForSelector('.comment-text[href]');const commentLink=p.locator('.comment-text[href]').filter({hasText:'目标回复24'});assert.equal(await commentLink.count(),1);
      await commentLink.click();await p.waitForSelector('.comment-focused');assert.equal(await p.locator('.comment-focused').getAttribute('data-comment-id'),String(ids.reply));assert.equal(await p.locator('#player-modal').isVisible(),true);await hideAds();await p.screenshot({path:path.join(output,name+'-comment.png'),fullPage:true});
      await p.goto(base+'/?work='+article.id+'&comment='+ids.root);await p.waitForSelector('.comment-focused');assert.equal(await p.locator('.comment-focused').getAttribute('data-comment-id'),String(ids.root));
      await p.goto(base+'/members.html?id='+member.memberId+'&comment='+ids.member);await p.waitForSelector('.comment-focused');assert.equal(await p.locator('.comment-focused').getAttribute('data-comment-id'),String(ids.member));
      // A separate context logs out without invalidating the shared admin seed session.
      const logoutContext=await browser.newContext({viewport:{width:390,height:844}}),lp=await logoutContext.newPage();await json(await logoutContext.request.post(base+'/api/auth/login',{data:{username:'导航测试成员',password:'test'}}));await lp.goto(base+'/profile.html');await lp.waitForSelector('#account-status>a');await lp.locator('#account-status>a').focus();await lp.keyboard.press('Tab');assert.equal(await lp.locator('.account-dropdown').getByRole('button',{name:'退出登录',exact:true}).isVisible(),true);await lp.locator('.account-dropdown').getByRole('button',{name:'退出登录',exact:true}).click();await lp.waitForFunction(()=>document.querySelector('#account-status').textContent==='登录');assert.equal((await json(await logoutContext.request.get(base+'/api/auth/me'))).user,null);
      assert.deepEqual(errors,[]);results.push({browser:name,usernameNavigation:true,profileTitles:true,dropdownLogout:true,leaderLinesAndDrag:true,mobileBounds:true,commentPaginationAndReplies:true,pmvCategory:true,rssLink:true,errors});await browser.close();browser=null;
    }
    fs.writeFileSync(path.join(output,'browser.json'),JSON.stringify(results,null,2));console.log(results);await api.dispose();await other.dispose();
  }finally{if(browser)await browser.close();server.kill('SIGTERM');await new Promise(resolve=>server.once('exit',resolve));fs.closeSync(log);}
})().catch(e=>{console.error(e);process.exitCode=1;});

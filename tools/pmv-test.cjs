const {chromium,firefox}=require('/home/aooster/hapi-custom/node_modules/playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{spawn,execFileSync}=require('node:child_process');
const base='http://127.0.0.1:8795',root=path.resolve(__dirname,'..');
(async()=>{
  try { await fetch(base+'/api/health'); throw new Error('8795 already in use'); } catch(e) { if(e.message==='8795 already in use')throw e; }
  const output=path.join(root,'output/playwright/pmv');fs.mkdirSync(output,{recursive:true});
  const data=fs.mkdtempSync(path.join(output,'state-'));
  const server=spawn(path.join(root,'.venv/bin/python'),['-m','uvicorn','backend.app:app','--host','127.0.0.1','--port','8795','--no-proxy-headers'],{cwd:root,env:{...process.env,TX91_DATA_DIR:data,TX91_ORIGIN:base,TX91_SECURE_COOKIE:'0',TX91_FILEBROWSER_SECRET_PATH:'',TX91_FILEBROWSER_FILES:path.join(data,'fb-files')},stdio:'ignore'});
  let browser;
  try {
    for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
    const firefoxTest=process.env.TEST_BROWSER==='firefox';
    browser=await (firefoxTest?firefox:chromium).launch({headless:true,...(firefoxTest?{executablePath:'/home/aooster/.cache/ms-playwright/firefox-1539/firefox/firefox'}:{})});const context=await browser.newContext(),p=await context.newPage(),errors=[];
    await context.addInitScript(()=>localStorage.setItem('tx91-age-ok','1'));
    p.on('domcontentloaded',()=>p.addStyleTag({content:'.modal-overlay:not(#player-modal),.ad-popup,.win-popup,.exit-popup{display:none!important}'}).catch(()=>{}));
    p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
    assert.ok((await context.request.post(base+'/api/auth/register',{data:{username:'PMV测试成员',password:'test'}})).ok());
    const ready=()=>p.waitForFunction(()=>!document.querySelector('#btn-upload').disabled);
    await p.goto(base+'/upload.html?kind=game_source');await ready();
    const today=await p.evaluate(()=>window.TX91Game.today());
    assert.equal(await p.locator('#f-game-date').inputValue(),today);
    assert.equal(await p.locator('#f-game-map option').count(),13);assert.deepEqual(await p.locator('#f-game-mode option').allTextContents(),['极速模式','普通模式','竞技模式']);
    assert.equal(await p.locator('#f-kind option[value=pmv]').count(),1);
    assert.deepEqual(await p.locator('#f-publication option').allTextContents(),['直接发布','上传至管理员后台']);
    assert.equal(await p.locator('#btn-upload').textContent(),'上传资源');
    for(const kind of ['video','image','article','member','game_source','video','game_source']){
      await p.locator('#f-kind').selectOption(kind);assert.equal(await p.locator('#btn-upload').textContent(),kind==='game_source'?'上传资源':'发布资源');
      assert.equal(await p.locator('#f-game-map').isVisible(),kind==='game_source');
    }
    assert.equal(await p.locator('#btn-new').evaluate(n=>n.parentElement.firstElementChild.textContent),'清除内容');
    assert.equal(await p.getByRole('link',{name:'我的资源',exact:true}).count(),0);
    await p.locator('#f-title').fill('将被清除');await p.locator('#btn-new').click();
    assert.equal(await p.locator('#f-title').inputValue(),'');assert.equal(await p.locator('#f-kind').inputValue(),'game_source');assert.equal(await p.locator('#f-game-date').inputValue(),today);
    await p.locator('#f-title').fill('一局游戏素材');await p.locator('#f-game-date').fill('2026-10-16');await p.locator('#f-game-map').selectOption('亚海悬城');await p.locator('#f-game-mode').selectOption('竞技模式');
    assert.equal(await p.locator('details').isVisible(),false);
    await p.locator('#f-file').setInputFiles(path.join(root,'output/playwright/sample.webm'));await p.waitForSelector('.asset-row');await p.locator('#btn-upload').click();
    await p.waitForFunction(()=>document.querySelector('#result').textContent.includes('素材已提交'));
    assert.equal(await p.locator('#f-title').inputValue(),'');
    assert.equal((await (await context.request.get(base+'/api/pmv')).json()).items.length,0);
    assert.equal(fs.readdirSync(path.join(data,'files','游戏素材')).length,1);
    await p.locator('#f-publication').selectOption('direct');
    assert.equal(await p.locator('#btn-upload').textContent(),'发布资源');
    await p.locator('#f-title').fill('成员直接发布');
    await p.locator('#f-file').setInputFiles(path.join(root,'output/playwright/sample.webm'));await p.waitForSelector('.asset-row');
    await p.locator('#btn-draft').click();await p.waitForFunction(()=>document.querySelector('#result').textContent.includes('草稿已保存'));
    await p.reload();await ready();assert.equal(await p.locator('#f-publication').inputValue(),'direct');
    await p.route('**/api/works/*',async route=>{if(route.request().method()==='PUT'){await route.fetch();await route.abort('failed');}else await route.continue();});
    await p.locator('#btn-upload').click();await p.waitForFunction(()=>document.querySelector('#result').textContent.includes('已发布，可以继续上传'));
    await p.unroute('**/api/works/*');
    assert.equal((await (await context.request.get(base+'/api/pmv')).json()).items.length,1);
    execFileSync(path.join(root,'.venv/bin/python'),['-c',"import sqlite3,sys;c=sqlite3.connect(sys.argv[1]);c.execute('INSERT INTO administrators VALUES(1)');c.commit()",path.join(data,'data.db')]);
    await p.goto(base+'/upload.html?kind=game_source');await ready();assert.equal(await p.locator('#btn-upload').textContent(),'上传资源');assert.equal(await p.locator('#f-kind option[value=pmv]').textContent(),'PMV');
    for(const kind of ['pmv','video','image','game_source']){await p.locator('#f-kind').selectOption(kind);assert.equal(await p.locator('#btn-upload').textContent(),kind==='game_source'?'上传资源':'发布资源');assert.equal(await p.locator('#f-game-map').isVisible(),['pmv','game_source'].includes(kind));}
    await p.goto(base+'/admin.html#pmv');await p.waitForSelector('.pmv-source-card');assert.equal(await p.locator('.pmv-source-card video').count(),1);
    const download=p.waitForEvent('download');await p.locator('.pmv-source-card .source-download').click();assert.equal((await download).suggestedFilename(),'sample.webm');await p.waitForSelector('.pmv-source-card .downloaded');
    await p.reload();await p.waitForSelector('.pmv-source-card .downloaded');assert.equal(await p.locator('.pmv-source-card .downloaded').evaluate(n=>getComputedStyle(n).color),'rgb(0, 0, 128)');
    await p.getByRole('link',{name:'上传PMV',exact:true}).click();await ready();
    await p.locator('#f-title').fill('成员PMV');await p.locator('#f-game-date').fill('2026-10-16');await p.locator('#f-game-map').selectOption('亚海悬城');await p.locator('#f-game-mode').selectOption('竞技模式');await p.locator('#f-player').selectOption('1');
    await p.locator('#f-file').setInputFiles(path.join(root,'output/playwright/sample.webm'));await p.waitForSelector('.asset-row');await p.locator('#btn-upload').click();await p.waitForFunction(()=>document.querySelector('#result').textContent.includes('已发布，可以继续上传'));
    await p.goto(base+'/admin.html#pmv');await p.locator('.pmv-source-card').getByRole('button',{name:'直接发布',exact:true}).click();await p.waitForFunction(()=>document.querySelector('#admin-content').textContent.includes('暂无游戏素材'));
    assert.equal(fs.readdirSync(path.join(data,'files','游戏素材')).length,2);
    await p.goto(base+'/pmv.html');await p.waitForSelector('.catalog-pmv');assert.equal(new URL(p.url()).pathname,'/');await p.waitForFunction(()=>document.querySelectorAll('.vcard').length===3);
    assert.equal(await p.getByLabel('资源类型',{exact:true}).isVisible(),false);assert.equal(await p.getByLabel('排序',{exact:true}).isVisible(),false);
    for(const label of ['游戏日期','地图','模式','成员'])assert.equal(await p.getByLabel(label,{exact:true}).isVisible(),true);
    await p.getByLabel('游戏日期',{exact:true}).fill('2026-10-15');await p.getByLabel('游戏日期',{exact:true}).dispatchEvent('change');await p.waitForFunction(()=>!document.querySelector('#sections-empty').hidden);
    await p.getByRole('button',{name:'重置筛选',exact:true}).click();await p.waitForFunction(()=>document.querySelectorAll('.vcard').length===3);
    await p.getByLabel('地图',{exact:true}).selectOption('亚海悬城');await p.getByLabel('模式',{exact:true}).selectOption('竞技模式');await p.getByLabel('成员',{exact:true}).selectOption('1');await p.waitForFunction(()=>document.querySelectorAll('.vcard').length===2);
    assert.equal(new URL(p.url()).searchParams.get('map'),'亚海悬城');await p.reload();await p.waitForFunction(()=>document.querySelectorAll('.vcard').length===2);assert.equal(await p.getByLabel('地图',{exact:true}).inputValue(),'亚海悬城');
    await p.getByLabel('资源分类',{exact:true}).selectOption('');await p.waitForSelector('.catalog-toolbar:not(.catalog-pmv)');assert.equal(await p.getByLabel('资源类型',{exact:true}).isVisible(),true);assert.equal(await p.getByLabel('游戏日期',{exact:true}).isVisible(),false);assert.equal(new URL(p.url()).searchParams.has('map'),false);
    await p.goBack();await p.waitForSelector('.catalog-pmv');assert.equal(await p.getByLabel('地图',{exact:true}).inputValue(),'亚海悬城');
    await p.getByRole('button',{name:'重置筛选',exact:true}).click();await p.waitForFunction(()=>document.querySelectorAll('.vcard').length===3);
    await p.locator('#search-input').fill('成员PMV');await p.locator('#search-btn').click();await p.waitForFunction(()=>document.querySelectorAll('.vcard').length===1);await p.locator('#search-input').fill('');await p.locator('#search-btn').click();await p.waitForFunction(()=>document.querySelectorAll('.vcard').length===3);
    // Add isolated records to exercise the real shared catalog pager.
    for(let i=0;i<12;i++){const fields={game_date:'2026-10-16',game_map:'亚海悬城',game_mode:'竞技模式',player_id:'1'},v=await(await context.request.post(base+'/api/works',{data:{requestId:require('crypto').randomBytes(16).toString('hex'),kind:'pmv',title:'分页PMV'+i,...fields}})).json(),r=await(await context.request.post(base+'/api/upload',{multipart:{title:'分页视频',targetType:'work',targetId:String(v.workId),file:{name:'sample.webm',mimeType:'video/webm',buffer:fs.readFileSync(path.join(root,'output/playwright/sample.webm'))}}})).json();assert.ok((await context.request.put(base+'/api/works/'+v.workId,{data:{title:v.title,version:v.version,publish:true,assetIds:[r.id],...fields}})).ok());}
    await p.reload();await p.waitForFunction(()=>document.querySelectorAll('.vcard').length===12);await p.getByRole('button',{name:'下一页',exact:true}).click();await p.waitForFunction(()=>document.querySelectorAll('.vcard').length===3);await p.getByRole('button',{name:'上一页',exact:true}).click();await p.waitForFunction(()=>document.querySelectorAll('.vcard').length===12);
    for(const width of [1280,768,390,320]){await p.setViewportSize({width,height:900});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await p.screenshot({path:path.join(output,`pmv-${firefoxTest?'firefox':'chromium'}-${width}.png`),fullPage:true});}
    await p.goto(base+'/updates.html');await p.waitForFunction(()=>document.querySelector('#update-day').value.length===10);assert.equal(await p.locator('#update-day').inputValue(),today);await p.locator('#update-clear').click();assert.equal(await p.locator('#update-day').inputValue(),today);
    await p.goto(base+'/');await p.waitForSelector('#main-nav [data-pmv]');await p.waitForFunction(()=>document.querySelector('#main-nav [data-pmv]')?.nextElementSibling?.nextElementSibling?.textContent==='图文报道');assert.equal(await p.locator('#main-nav a').filter({hasText:/^PMV$/}).count(),0);await p.locator('#main-nav [data-pmv]').click();await p.waitForSelector('.catalog-pmv');await p.waitForFunction(()=>Array.from(document.querySelectorAll('select option')).some(n=>n.value==='PMV专区'));
    for(const width of [320,390]){await p.setViewportSize({width,height:900});await p.waitForSelector('#admin-link:not([hidden])');const bounds=await p.evaluate(()=>{const a=document.querySelector('#account-status').getBoundingClientRect(),b=document.querySelector('#admin-link').getBoundingClientRect();return {same:Math.abs((a.y+a.height/2)-(b.y+b.height/2))<3,overflow:document.documentElement.scrollWidth>innerWidth};});assert.equal(bounds.same,true);assert.equal(bounds.overflow,false);}
    assert.deepEqual(errors,[]);console.log('PMV browser flow passed: uploads, draft/reload, lost commit reply, admin inbox/download marks, in-place publication, homepage filters/reset/search/paging/reload/back, legacy redirect, single navigation entry, desktop/tablet/mobile');
  } finally {if(browser)await browser.close();server.kill('SIGTERM');await new Promise(resolve=>server.once('exit',resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});

// Isolated UI acceptance; never connects to production or FileBrowser.
const {chromium,firefox}=require('/home/aooster/hapi-custom/node_modules/playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {spawn,execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),base='http://127.0.0.1:8795';
const output=path.join(root,'output/playwright/instant-upload');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  try{await fetch(base+'/api/health');throw Error('8795 already in use');}catch(e){if(e.message==='8795 already in use')throw e;}
  fs.mkdirSync(output,{recursive:true});const data=fs.mkdtempSync(path.join(output,'state-'));
  const server=spawn(path.join(root,'.venv/bin/python'),['-m','uvicorn','backend.app:app','--host','127.0.0.1','--port','8795','--no-proxy-headers'],{cwd:root,env:{...process.env,TX91_DATA_DIR:data,TX91_ORIGIN:base,TX91_SECURE_COOKIE:'0',TX91_FILEBROWSER_SECRET_PATH:'',TX91_FILEBROWSER_FILES:path.join(data,'fb-files')},stdio:'ignore'});
  let browser;
  try{
    for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await sleep(100);}
    const engine=process.env.TEST_BROWSER==='firefox'?'firefox':'chromium';
    browser=await (engine==='firefox'?firefox:chromium).launch({headless:true,...(engine==='firefox'?{executablePath:'/home/aooster/.cache/ms-playwright/firefox-1539/firefox/firefox'}:{})});
    const ctx=await browser.newContext(),p=await ctx.newPage(),errors=[];
    await ctx.addInitScript(()=>localStorage.setItem('tx91-age-ok','1'));
    p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
    p.on('domcontentloaded',()=>p.addStyleTag({content:'.modal-overlay:not(#player-modal),.ad-popup,.win-popup,.exit-popup{display:none!important}'}).catch(()=>{}));
    assert.ok((await ctx.request.post(base+'/api/auth/register',{data:{username:'进度测试成员',password:'test'}})).ok());
    const ready=()=>p.waitForFunction(()=>!document.querySelector('#btn-upload').disabled);
    const uploaded=async()=>{try{await p.waitForFunction(()=>document.querySelectorAll('#previews .asset-name').length>0&&Array.from(document.querySelectorAll('#previews .asset-name')).every(n=>n.textContent.includes('已上传')));}catch(e){throw Error(e.message+'; '+await p.locator('#result').textContent()+'; '+await p.locator('#previews').textContent());}};
    const published=async()=>{try{await p.waitForFunction(()=>document.querySelector('#result').textContent.includes('已发布，可以继续上传'));}catch(e){throw Error(e.message+'; '+await p.locator('#result').textContent()+'; '+await p.locator('#previews').textContent());}};
    const png=fs.readFileSync(path.join(root,'output/playwright/sample.png'));fs.writeFileSync(path.join(output,'恢复.png'),png);
    const image=name=>({name,mimeType:'image/png',buffer:png});
    const catalog=async()=> (await ctx.request.get(base+'/api/works')).json();
    // Select before entering a title; all files begin without a Publish click.
    let release,entered=0,gate=new Promise(r=>release=r);
    await p.route('**/api/upload',async route=>{entered++;await gate;try{await route.fulfill({response:await route.fetch()});}catch{}});
    await p.goto(base+'/upload.html');await ready();
    assert.equal(await p.locator('#f-kind option[value=file]').count(),0);
    assert.equal(await p.locator('#btn-upload').textContent(),'发布资源');
    await p.locator('#f-file').setInputFiles([image('A.png'),image('B.png'),image('C.png')]);
    for(let i=0;i<100&&!entered;i++)await sleep(50);
    assert.equal(entered,1,await p.locator('#result').textContent());assert.equal(await p.locator('#f-title').inputValue(),'');
    assert.equal(await p.locator('#previews progress').count(),3);
    assert.equal(await p.locator('#f-title').isEnabled(),true);
    const row=name=>p.locator('#previews .asset-row').filter({hasText:name});
    await row('B.png').getByRole('button',{name:'↑',exact:true}).click();
    await row('C.png').getByRole('button',{name:'移除',exact:true}).click();
    await p.locator('#f-file').setInputFiles(image('D.png'));
    await p.waitForFunction(()=>document.querySelectorAll('#previews progress').length===3);
    assert.equal((await catalog()).length,0);
    release();await uploaded();await p.unroute('**/api/upload');
    assert.deepEqual(await p.locator('#previews progress').evaluateAll(ns=>ns.map(n=>n.value)),[100,100,100]);
    await row('A.png').getByRole('button',{name:'移除',exact:true}).click();
    await p.locator('#f-title').fill('自由换位图片');await p.locator('#btn-upload').click();await published();
    let works=await catalog();assert.equal(works.length,1);assert.deepEqual(works[0].assets.map(a=>a.origName),['B.png','D.png']);
    assert.equal(await p.locator('#f-title').inputValue(),'');assert.equal(await p.locator('#previews progress').count(),0);
    // A publication click during transfer must wait and then publish exactly once.
    gate=new Promise(r=>release=r);entered=0;
    await p.route('**/api/upload',async route=>{entered++;await gate;await route.fulfill({response:await route.fetch()});});
    await p.locator('#f-kind').selectOption('video');
    await p.locator('#f-title').fill('自动播放视频');await p.locator('#f-file').setInputFiles({name:'sample.webm',mimeType:'video/webm',buffer:fs.readFileSync(path.join(root,'output/playwright/sample.webm'))});
    await p.waitForFunction(()=>document.querySelector('#btn-cancel').hidden===false);
    await p.locator('#btn-upload').click();await p.waitForFunction(()=>document.querySelector('#result').textContent.includes('完成后自动发布'));
    assert.equal((await catalog()).length,1);release();await published();await p.unroute('**/api/upload');
    works=await catalog();const video=works.find(w=>w.title==='自动播放视频');assert.ok(video);
    await p.goto(base+'/?work='+video.id);
    await p.waitForFunction(()=>{const v=document.querySelector('#player-modal video');return v&&!v.paused&&v.currentTime>0;},null,{timeout:60000});
    assert.equal(await p.locator('#player-modal video').getAttribute('autoplay'),'');
    await p.locator('#player-close').click();assert.equal(await p.locator('#player-modal video').count(),0);
    // Native chunk protocol is simulated locally, with real attachment commits.
    const sessions=new Map();let chunkGate=null,chunkEntered=0,creates=0;
    await p.route('**/api/health',async route=>{const r=await route.fetch(),d=await r.json();await route.fulfill({json:{...d,filebrowserUpload:true}});});
    await p.route('**/api/uploads{,/**}',async route=>{
      const req=route.request(),parts=new URL(req.url()).pathname.split('/').slice(3),id=parts[0],method=req.method();
      const json=(d,status=200)=>route.fulfill({status,json:d});
      if(!id){const d=req.postDataJSON();if(!sessions.has(d.requestId)){creates++;sessions.set(d.requestId,{...d,id:d.requestId,status:'uploading',received:0,chunkSize:100,bytes:[]});}return json({...sessions.get(d.requestId),bytes:undefined});}
      const s=sessions.get(id);if(!s)return json({detail:'不存在'},404);
      if(method==='DELETE'){if(s.status==='finalizing'){s.cancelRequested=true;return json({detail:'处理中'},409);}s.status='cancelled';return json({ok:true});}
      if(method==='GET'&&s.cancelRequested)s.status='completed';
      if(parts[1]==='chunk'){
        chunkEntered++;if(chunkGate&&(s.name!=='分片图片.png'||s.received>0))await chunkGate;
        if(s.status==='cancelled')return json({detail:'已取消'},409);
        assert.equal(Number(req.headers()['x-upload-offset']),s.received);
        s.bytes.push(req.postDataBuffer());s.received+=req.postDataBuffer().length;
        return json({...s,bytes:undefined});
      }
      if(parts[1]==='complete'){
        if(s.status!=='completed'){
          const r=await ctx.request.post(base+'/api/upload',{multipart:{title:s.title,targetType:s.targetType,targetId:String(s.targetId),file:{name:s.name,mimeType:'image/png',buffer:Buffer.concat(s.bytes)}}});
          if(!r.ok())return json(await r.json(),r.status());s.resourceId=(await r.json()).id;s.status=s.name==='处理中移除.png'?'finalizing':'completed';
        }
      }
      return json({...s,bytes:undefined});
    });
    await p.goto(base+'/upload.html');await ready();
    // Uploading item removal aborts its transfer, while queued files continue.
    chunkGate=new Promise(r=>release=r);chunkEntered=0;
    await p.locator('#f-file').setInputFiles([image('删除上传中.png'),image('继续上传.png')]);
    while(!chunkEntered)await sleep(10);
    await row('删除上传中.png').getByRole('button',{name:'移除',exact:true}).click();
    assert.equal(await row('删除上传中.png').count(),0);release();chunkGate=null;await uploaded();
    assert.equal(Array.from(sessions.values())[0].status,'cancelled');
    assert.equal(await p.locator('#previews progress').count(),1);
    // Server finalization may already be irreversible: exclude its completed
    // attachment safely and continue the queue without publishing it.
    await p.locator('#f-file').setInputFiles([image('处理中移除.png'),image('处理后继续.png')]);
    await p.waitForFunction(()=>document.querySelector('#progress-text').textContent.includes('处理中'));
    await row('处理中移除.png').getByRole('button',{name:'移除',exact:true}).click();await uploaded();
    assert.equal(await row('处理中移除.png').count(),0);
    await p.locator('#f-title').fill('原生分片等待');
    // Hold a new file after the first chunk to prove the item progress is nonzero.
    chunkEntered=0;chunkGate=new Promise(r=>release=r);
    await p.locator('#f-file').setInputFiles(image('分片图片.png'));while(!chunkEntered)await sleep(10);
    await p.waitForFunction(()=>{const p=Array.from(document.querySelectorAll('#previews .asset-row')).find(n=>n.textContent.includes('分片图片.png'))?.querySelector('progress');return p&&p.value>0&&p.value<100;});
    await p.locator('#btn-upload').click();assert.equal((await catalog()).length,2);
    release();chunkGate=null;await published();
    works=await catalog();assert.deepEqual(works.find(w=>w.title==='原生分片等待').assets.map(a=>a.origName),['继续上传.png','处理后继续.png','分片图片.png']);
    // Interrupted transfers resume the same session after a reload and reselection.
    chunkEntered=0;chunkGate=new Promise(r=>release=r);
    await p.locator('#f-title').fill('断点恢复');await p.locator('#f-file').setInputFiles(path.join(output,'恢复.png'));while(!chunkEntered)await sleep(10);
    const oldCreates=creates;await p.reload();release();chunkGate=null;await ready();
    await p.locator('#f-file').setInputFiles(path.join(output,'恢复.png'));await uploaded();assert.equal(creates,oldCreates);
    await p.locator('#btn-upload').click();await published();
    // Failed files block publication; a retry must not duplicate the container.
    await p.locator('#f-file').setInputFiles({name:'错误.txt',mimeType:'text/plain',buffer:Buffer.from('not an image')});
    await p.waitForFunction(()=>document.querySelector('#previews').textContent.includes('上传失败')||document.querySelector('#previews').textContent.includes('格式')||document.querySelector('#previews').textContent.includes('不支持')||document.querySelector('#previews').textContent.includes('不符合'));
    const countBeforeFailure=(await catalog()).length;
    await p.locator('#f-title').fill('不能发布失败文件');await p.locator('#btn-upload').click();
    await p.waitForFunction(()=>document.querySelector('#result').textContent.includes('还有文件未上传完成'));
    assert.equal((await catalog()).length,countBeforeFailure);
    await row('错误.txt').getByRole('button',{name:'移除',exact:true}).click();
    await p.locator('#btn-new').click();
    await p.locator('#f-kind').selectOption('member');await p.locator('#f-facts').fill('尚未填写完整');
    await p.locator('#f-file').setInputFiles(image('资料图片.png'));await uploaded();
    assert.equal(await p.locator('#f-title').inputValue(),'');
    await p.locator('#btn-new').click();
    // Log defaults: today's picker, all dates in reverse chronology, searchable.
    execFileSync(path.join(root,'.venv/bin/python'),['-c',"import sqlite3,sys;c=sqlite3.connect(sys.argv[1]);c.execute('INSERT INTO administrators VALUES(1)');c.commit()",path.join(data,'data.db')]);
    assert.ok((await ctx.request.post(base+'/api/admin/updates',{data:{title:'旧日期测试日志',body:'可搜索的修复记录',day:'2026-01-01',requestId:require('crypto').randomBytes(16).toString('hex')}})).ok());
    await p.goto(base+'/updates.html');await p.waitForSelector('.update-item');
    const today=await p.evaluate(()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10));
    assert.equal(await p.locator('#update-day').inputValue(),today);assert.equal(new URL(p.url()).searchParams.get('day'),'');
    assert.ok((await p.locator('#update-list').textContent()).includes('旧日期测试日志'));
    const days=await p.locator('#update-list h2').allTextContents();assert.deepEqual(days,[...days].sort().reverse());
    await p.locator('#update-search').fill('可搜索的修复记录');await p.waitForFunction(()=>document.querySelector('#updates-status').textContent==='共 1 条记录');
    await p.reload();await p.waitForFunction(()=>document.querySelector('#updates-status').textContent==='共 1 条记录');assert.equal(await p.locator('#update-search').inputValue(),'可搜索的修复记录');
    await p.locator('#update-search').fill('');await p.locator('#update-day').fill('2026-01-01');await p.locator('#update-day').dispatchEvent('change');
    await p.waitForFunction(()=>document.querySelectorAll('.update-item').length===1);await p.locator('#update-clear').click();
    await p.waitForFunction(()=>document.querySelectorAll('.update-item').length>1);
    for(const width of [320,390,768,1280]){
      await p.setViewportSize({width,height:900});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await p.screenshot({path:path.join(output,engine+'-logs-'+width+'.png'),fullPage:true});
    }
    await p.goto(base+'/upload.html?kind=pmv');await ready();
    for(const choice of ['admin','direct']){await p.locator('#f-publication').selectOption(choice);assert.equal(await p.locator('#btn-upload').textContent(),choice==='admin'?'上传资源':'发布资源');}
    assert.deepEqual(errors,[]);console.log(engine+': immediate multipart/native upload, blank title, progress, reorder/delete/add, queued publish, resume, autoplay, log defaults/search/filter/order/mobile passed');
  }finally{if(browser)await browser.close();server.kill('SIGTERM');await new Promise(r=>server.once('exit',r));}
})().catch(e=>{console.error(e);process.exitCode=1;});

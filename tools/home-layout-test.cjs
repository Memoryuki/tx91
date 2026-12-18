const {chromium,firefox}=require('/home/aooster/hapi-custom/node_modules/playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..'),base='http://127.0.0.1:8795';
(async()=>{
  try{await fetch(base);throw Error('8795 already in use');}catch(e){if(e.message==='8795 already in use')throw e;}
  const server=spawn('python3',['-m','http.server','8795','--bind','127.0.0.1'],{cwd:root,stdio:'ignore'});
  let browser;
  try{
    for(let i=0;i<50;i++){try{if((await fetch(base)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
    const ff=process.env.TEST_BROWSER==='firefox';
    browser=await (ff?firefox:chromium).launch({headless:true,...(ff?{executablePath:'/home/aooster/.cache/ms-playwright/firefox-1539/firefox/firefox'}:{})});
    const context=await browser.newContext({viewport:{width:1440,height:1000}}),p=await context.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.on('domcontentloaded',()=>p.addStyleTag({content:'.modal-overlay,.ad-popup,.win-popup,.exit-popup{display:none!important}'}).catch(()=>{}));
    let total=40,random=.97;
    const items=Array.from({length:40},(_,i)=>({id:'w'+(i+1),title:'资源'+i+'：这是一个很长很长的资源标题用于检测省略号',username:'非常非常长的上传者用户名'+i,profileUrl:'/profile.html?user='+i,desc:'资源简介',kind:'video',category:'测试',date:'2026-10-'+String(30-i%20).padStart(2,'0'),downloads:i,assets:[]}));
    await context.addInitScript(()=>{localStorage.setItem('tx91-age-passed','1');localStorage.setItem('tx91-fx-off','1');});
    await p.route('**/api/**',async route=>{
      const u=new URL(route.request().url());let data={};
      if(u.pathname==='/api/catalog'){
        const page=Number(u.searchParams.get('page')||1),filtered=u.searchParams.get('category');
        const available=filtered?[]:items.slice(0,total);
        data={items:available.slice((page-1)*12,page*12),page,pageSize:12,total:available.length,siteTotal:total,categories:['测试'],today:0,pmvOptions:{maps:[],modes:[],players:{}}};
      }else if(u.pathname==='/api/members')data=[];
      else if(u.pathname==='/api/stats')data={online:1,today:1,total:1};
      else if(u.pathname.includes('/auth/'))return route.fulfill({status:401,json:{detail:'未登录'}});
      return route.fulfill({json:data});
    });
    await p.addInitScript(()=>{Math.random=()=>Number(sessionStorage.getItem('test-random')||'.97');});
    const open=async()=>{await p.goto(base);await p.waitForFunction(()=>document.querySelector('#rec-title').textContent!=='加载中…');await p.waitForTimeout(200);};
    const check=async width=>{
      await p.setViewportSize({width,height:1000});await p.waitForTimeout(180);
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no horizontal overflow '+width);
      const sizes=await p.evaluate(()=>Array.from(document.querySelectorAll('.sidebar-stack,.mid-stack')).map(e=>e.getBoundingClientRect().height));
      if(width>860)assert.ok(Math.max(...sizes)-Math.min(...sizes)<=1,JSON.stringify(sizes));
      assert.ok(await p.evaluate(()=>Array.from(document.querySelectorAll('#rank-list li:not([hidden])')).every(row=>Array.from(row.children).every(e=>e.getBoundingClientRect().right<=row.getBoundingClientRect().right+1))),'rank columns fit');
      return sizes;
    };
    await open();assert.equal(await p.locator('#rec-title').getAttribute('href'),'/?work=w39');
    assert.equal(await p.locator('#rec-btn,#service-btn,.fontsize-box').count(),0);
    assert.ok((await p.locator('#service-lines').textContent()).includes('官方网址：tx91.memoryuki.cn（谨防假冒）'));
    assert.equal(await p.locator('.tl-right .fs-link').count(),3);
    assert.ok(await p.evaluate(()=>Array.from(document.querySelectorAll('.topad')).every(ad=>{
      const viewport=ad.querySelector('.topad-viewport'),label=ad.querySelector('.ad-dot');
      return getComputedStyle(viewport).overflow==='hidden' && viewport.getBoundingClientRect().left>=label.getBoundingClientRect().right;
    })),'marquee has a clipped viewport separate from label');
    for(const width of [1440,1000,861,860,768,390,320])await check(width);
    await p.setViewportSize({width:1440,height:1000});
    const initial=await p.locator('#rec-title').getAttribute('href');
    await p.getByLabel('资源分类',{exact:true}).selectOption('测试');await p.waitForTimeout(200);await check(1440);
    assert.equal(await p.locator('#rec-title').getAttribute('href'),initial,'filter must not reroll recommendation');
    for(const size of ['big','small','mid']){await p.locator('[data-size='+size+']').click();await check(1440);}
    await p.getByLabel('资源分类',{exact:true}).selectOption('');await p.waitForTimeout(200);
    const before=await p.locator('#rank-list li:visible').count();
    await p.evaluate(()=>{const el=document.createElement('div');el.id='test-tall';el.style.height='700px';document.querySelector('.mid-stack').append(el);});
    await p.waitForTimeout(200);await check(1440);assert.ok(await p.locator('#rank-list li:visible').count()>before,'row count expands with centre');
    await p.evaluate(()=>document.querySelector('#test-tall').remove());await p.waitForTimeout(200);await check(1440);
    await p.evaluate(()=>sessionStorage.setItem('test-random','.01'));await open();assert.equal(await p.locator('#rec-title').getAttribute('href'),'/?work=w1');
    fs.mkdirSync(path.join(root,'output/playwright/home-layout'),{recursive:true});
    await p.screenshot({path:path.join(root,'output/playwright/home-layout',ff?'firefox.png':'desktop.png'),fullPage:true});
    await check(390);await p.screenshot({path:path.join(root,'output/playwright/home-layout',ff?'firefox-mobile.png':'mobile.png'),fullPage:true});
    for(const count of [1,0]){total=count;await open();await check(1440);if(!count)assert.equal(await p.locator('#rec-title').getAttribute('href'),null);}
    assert.deepEqual(errors,[]);console.log('PASS: random full-catalog recommendation, stable href, empty/single resource, responsive alignment, long names, font sizes, dynamic rows, removed controls');
  }finally{if(browser)await browser.close();server.kill();await new Promise(r=>server.on('exit',r));}
})().catch(e=>{console.error(e);process.exitCode=1;});

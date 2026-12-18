const {chromium,firefox}=require('/home/aooster/hapi-custom/node_modules/playwright');
const assert=require('node:assert/strict');
const base=process.env.TEST_BASE || 'http://127.0.0.1:8795';
const mock=process.env.TEST_MOCK==='1';
(async()=>{
 for(const [name,engine] of [['chromium',chromium],['firefox',firefox]]) {
  const browser=await engine.launch({headless:true,...(name==='firefox'?{executablePath:'/home/aooster/.cache/ms-playwright/firefox-1539/firefox/firefox',firefoxUserPrefs:{'network.http.http3.enable':false}}:{args:['--disable-quic']})});
  const context=await browser.newContext({viewport:{width:375,height:812},hasTouch:true});
  await context.addInitScript(()=>localStorage.setItem('tx91-age-passed','1'));
  if(mock){let user=null;
   await context.route('**/api/auth/**',async route=>{
    const endpoint=new URL(route.request().url()).pathname;
    if(endpoint.endsWith('/logout'))user=null;
    if(endpoint.endsWith('/register')||endpoint.endsWith('/login'))user={id:999,username:route.request().postDataJSON().username};
    await route.fulfill({contentType:'application/json',body:JSON.stringify({user,ok:true})});
   });
   await context.route('**/api/visit',route=>route.fulfill({contentType:'application/json',body:'{"ok":true}'}));
  }
  const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base,{waitUntil:'domcontentloaded'});
  for(const [username,password] of [['s_'+name,'1'],['u_'+name+'_'+ 'x'.repeat(256),'p'.repeat(2048)]]) {
   await page.getByRole('button',{name:'注册',exact:true}).tap();
   for(const field of ['username','password','confirm']) {
    assert.equal(await page.locator('dialog [name='+field+']').getAttribute('minlength'),null);
    assert.equal(await page.locator('dialog [name='+field+']').getAttribute('maxlength'),null);
   }
   await page.locator('dialog [name=username]').fill(username);
   await page.locator('dialog [name=password]').fill(password);
   await page.locator('dialog [name=confirm]').fill(password);
   await page.locator('dialog [type=submit]').tap();
   await page.waitForFunction(()=>document.getElementById('account-status').textContent.startsWith('已登录'));
   assert.ok(await page.locator('#account-status').textContent().then(s=>s.includes(username)));
   await page.getByRole('button',{name:'退出登录',exact:true}).tap();
   await page.waitForFunction(()=>document.getElementById('account-status').textContent.startsWith('游客'));
   await page.getByRole('button',{name:'登录',exact:true}).tap();
   await page.locator('dialog [name=username]').fill(username);await page.locator('dialog [name=password]').fill(password);
   await page.locator('dialog [type=submit]').tap();
   await page.waitForFunction(()=>document.getElementById('account-status').textContent.startsWith('已登录'));
   await page.reload({waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>document.getElementById('account-status').textContent.startsWith('已登录'));
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
   await page.getByRole('button',{name:'退出登录',exact:true}).tap();
   await page.waitForFunction(()=>document.getElementById('account-status').textContent.startsWith('游客'));
  }
  assert.deepEqual(errors,[]);console.log(name+': short password and >32/>128 account fields, register/login/reload/logout, mobile bounds PASS'+(mock?' (API mocked)':' (real isolated backend)'));
  await browser.close();
 }
})().catch(e=>{console.error(e);process.exit(1);});

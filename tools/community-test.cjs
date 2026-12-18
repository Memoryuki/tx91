const {chromium,firefox}=require('/home/aooster/hapi-custom/node_modules/playwright');
const fs=require('node:fs'),assert=require('node:assert/strict'),cp=require('node:child_process');
const base='http://127.0.0.1:8795',out='output/community';
async function api(c,path,method='GET',data){const r=await c.request.fetch(base+path,{method,data});assert.ok(r.ok(),path+' '+await r.text());return r.json();}
(async()=>{
const seed=await chromium.launch({headless:true}),ctx=await seed.newContext();
const user=(await api(ctx,'/api/auth/register','POST',{username:'community_admin',password:'staging-only-password'})).user;
cp.execFileSync('.venv/bin/python',['-c',`import sqlite3;c=sqlite3.connect('output/community/staging/data/data.db');c.execute('INSERT OR IGNORE INTO administrators VALUES(?)',(${user.id},));c.commit()`]);
for(let i=0;i<25;i++){let r=await ctx.request.post(base+'/api/upload',{multipart:{title:'资源'+String(i).padStart(2,'0'),category:i%2?'分类甲':'分类乙',desc:'搜索说明',file:{name:'document.txt',mimeType:'text/plain',buffer:Buffer.from('original-'+i)}}});assert.ok(r.ok(),await r.text());}
const rows=await api(ctx,'/api/catalog');const selected=rows.items[0];
const storage=await ctx.storageState();await seed.close();
const results=[];
for(const [name,engine] of [['chromium',chromium],['firefox',firefox]]){
 const browser=await engine.launch({headless:true,...(name==='firefox'?{executablePath:'/home/aooster/.cache/ms-playwright/firefox-1539/firefox/firefox'}:{})});
 const c=await browser.newContext({viewport:{width:390,height:844},storageState:storage}),p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
 await p.goto(base+'/');await p.waitForSelector('.vcard');await p.evaluate(()=>{for(const e of document.querySelectorAll('.modal-overlay'))e.hidden=true;});
 assert.equal(await p.locator('.vcard').count(),12);const first=await p.locator('.vcard').evaluateAll(ns=>ns.map(n=>n.dataset.id));assert.equal(new Set(first).size,12);
 await p.locator('#sections').getByRole('button',{name:'下一页',exact:true}).click();await p.waitForFunction(id=>document.querySelector('.vcard').dataset.id!==id,first[0]);const second=await p.locator('.vcard').evaluateAll(ns=>ns.map(n=>n.dataset.id));assert.ok(second.every(id=>!first.includes(id)));
 await p.locator('#search-input').fill('资源24');await p.waitForFunction(()=>document.querySelectorAll('.vcard').length===1);assert.equal(await p.locator('.vtitle').textContent(),'资源24');
 await p.locator('#search-input').fill('community_admin');await p.waitForFunction(()=>document.querySelectorAll('.vcard').length===12);
 await p.getByLabel('资源分类',{exact:true}).selectOption('分类甲');await p.waitForFunction(()=>document.querySelector('.vtitle').textContent==='资源23');assert.equal(await p.locator('.vcard').count(),12);
 await p.getByLabel('资源类型',{exact:true}).selectOption('video');await p.waitForFunction(()=>document.querySelectorAll('.vcard').length===0);
 await p.getByLabel('资源类型',{exact:true}).selectOption('file');await p.waitForSelector('.vcard');await p.screenshot({path:out+'/home-'+name+'.png',fullPage:true});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await p.goto(base+'/?work='+selected.id);await p.waitForSelector('#player-modal:not([hidden])');await p.waitForSelector('.discussion textarea');
 await p.locator('.discussion textarea').fill('<script>window.bad=1</script> 评论 '+name);await p.getByRole('button',{name:'发表评论',exact:true}).click();await p.waitForFunction(name=>document.querySelector('.comment-text')?.textContent.includes(name),name);assert.equal(await p.evaluate(()=>window.bad),undefined);
 const root=p.locator('.comment').first();await root.getByRole('button',{name:'回复',exact:true}).click();await p.locator('.discussion textarea').fill('回复 '+name);await p.getByRole('button',{name:'发表评论',exact:true}).click();await p.waitForSelector('.comment button:has-text("查看 1 条回复")');await p.locator('.comment button:has-text("查看 1 条回复")').first().click();await p.waitForSelector('.comment-replies .comment');assert.ok((await p.locator('.comment-replies').first().textContent()).includes('回复 '+name));
 await p.locator('#player-modal').screenshot({path:out+'/discussion-'+name+'.png'});await p.locator('#player-close').click();assert.equal(await p.locator('.discussion').count(),0);
 await p.goto(base+'/upload.html?kind=article');await p.waitForFunction(()=>!document.querySelector('#btn-upload').disabled);await p.locator('#f-title').fill('自动保存'+name);await p.locator('[name=body]').fill('正文草稿');await p.reload();await p.waitForFunction(name=>document.querySelector('#f-title').value==='自动保存'+name,name);assert.equal(await p.locator('[name=body]').inputValue(),'正文草稿');await p.locator('#btn-upload').click();await p.waitForFunction(()=>document.querySelector('#result').textContent==='已发布。');
 await p.goto(base+'/profile.html');await p.waitForSelector('.profile-resource');assert.equal(await p.locator('.tx91-admin-link').isVisible(),true);await p.locator('#resource-search').fill('自动保存'+name);await p.locator('.profile-resource').getByRole('button',{name:'删除',exact:true}).click();await p.waitForFunction(()=>document.querySelector('#profile-trash')?.textContent.includes('自动保存'));await p.locator('#profile-trash').getByRole('button',{name:'恢复',exact:true}).click();await p.waitForSelector('.profile-resource');
 await p.goto(base+'/admin.html');await p.waitForSelector('#admin-tabs:not([hidden])');await p.getByRole('button',{name:'存储概况',exact:true}).click();await p.waitForSelector('.admin-summary');await p.getByRole('button',{name:'成员资源',exact:true}).click();await p.waitForSelector('.community-row');await p.screenshot({path:out+'/admin-'+name+'.png',fullPage:true});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await p.getByRole('button',{name:'备份',exact:true}).click();await p.waitForSelector('button:has-text("立即备份")');
 assert.deepEqual(errors,[]);results.push({browser:name,pagination:true,searchUsername:true,filters:true,comments:true,replies:true,xssSafe:true,draftReload:true,recycleRestore:true,admin:true,mobile:true});await browser.close();
}
fs.writeFileSync(out+'/browser.json',JSON.stringify(results,null,2));console.log(results);
})().catch(e=>{console.error(e);process.exit(1)});

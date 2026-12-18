// Read-only playback timing at the server's network vantage, not the user's device.
const {chromium}=require('/home/aooster/hapi-custom/node_modules/playwright');
const fs=require('node:fs');
(async()=>{const browser=await chromium.launch({headless:true});const results=[];
for(const [base,id] of [['http://127.0.0.1:8796',2],['https://tx91.memoryuki.cn',2],['https://tx91.memoryuki.cn',56]]){
 const context=await browser.newContext();const page=await context.newPage();const requests=[];
 page.on('request',r=>{if(r.url().includes('/api/media/'))requests.push({range:r.headers().range||'',ms:Date.now()});});
 await page.goto(base+'/login.html');
 const result=await page.evaluate(async id=>{document.body.replaceChildren();let v=document.createElement('video');v.muted=true;v.controls=true;v.preload='metadata';v.setAttribute('playsinline','');document.body.append(v);let t=performance.now(),events=[];let result=await new Promise(resolve=>{let timer=setTimeout(()=>resolve('timeout'),30000);['loadedmetadata','loadeddata','canplay','playing','waiting','stalled','error'].forEach(e=>v.addEventListener(e,()=>{events.push({event:e,ms:Math.round(performance.now()-t),readyState:v.readyState,error:v.error?.code});if(e==='playing'||e==='error'){clearTimeout(timer);resolve(e);}}));v.src='/api/media/'+id;v.play().catch(()=>{});});v.pause();v.removeAttribute('src');v.load();return {result,events,hevc:v.canPlayType('video/mp4; codecs="hvc1.1.6.L120.90"'),h264:v.canPlayType('video/mp4; codecs="avc1.640028"')};},id);
 results.push({base,id,...result,requests:requests.map((r,i,a)=>({...r,ms:r.ms-a[0].ms}))});await context.close();}
 await browser.close();fs.writeFileSync('output/playback-diagnosis/browser.json',JSON.stringify(results,null,2));console.log(JSON.stringify(results,null,2));})().catch(e=>{console.error(e);process.exit(1)});

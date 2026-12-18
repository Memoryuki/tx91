// Generate a small real WebM test fixture using the installed browser, never FFmpeg.
const {chromium}=require('/home/aooster/hapi-custom/node_modules/playwright');
const fs=require('node:fs'),path=require('node:path');
const dest=path.resolve(__dirname,'../output/playwright/sample.webm');
(async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();const bytes=await page.evaluate(async()=>{
   const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;const ctx=canvas.getContext('2d');
   const stream=canvas.captureStream(20),rec=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'}),chunks=[];
   let frame=0;const timer=setInterval(()=>{ctx.fillStyle='#17ab73';ctx.fillRect(0,0,320,180);ctx.fillStyle='#ffd83d';ctx.fillRect((frame++*4)%280,40,40,60);},50);
   const done=new Promise(resolve=>{rec.ondataavailable=e=>chunks.push(e.data);rec.onstop=resolve;});rec.start();await new Promise(r=>setTimeout(r,2200));rec.stop();await done;clearInterval(timer);stream.getTracks().forEach(t=>t.stop());
   return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
  });
  fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,Buffer.from(bytes));console.log('Recorded WebM fixture:',bytes.length,'bytes');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});

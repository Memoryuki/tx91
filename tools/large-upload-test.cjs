// Reuse the current container-aware suite rather than the retired single-file UI.
const fs=require('node:fs'),path=require('node:path');
if(process.env.TEST_MOCK==='1'){
 require('./content-public-test.cjs');
}else{
 const root=path.resolve(__dirname,'../output/playwright'),target=path.join(root,'large-upload/full-original.webm');
 if(!fs.existsSync(target)){
  const source=fs.readFileSync(path.join(root,'sample.webm'));
  // An EBML Void carries padding without transcoding or changing recorded frames.
  const count=100*1024*1024,header=Buffer.alloc(9);header[0]=0xec;header.writeBigUInt64BE((1n<<56n)|BigInt(count),1);
  fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,Buffer.concat([source,header,Buffer.alloc(count)]));
 }
 require('./content-test.cjs');
}

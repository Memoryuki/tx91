(async function(){
  'use strict';
  var host=document.getElementById('hot-search');if(!host)return;
  try {
    var response=await fetch('/api/hot-titles');if(!response.ok)return;var data=await response.json(),counts=new Map();
    var segmenter=typeof Intl.Segmenter==='function'?new Intl.Segmenter('zh-CN',{granularity:'word'}):null;
    var stop=new Set('这个 那个 一个 一些 一次 一起 我们 他们 你们 自己 什么 怎么 就是 还是 进行 已经 以及 其中 可以 没有 的是 视频 图片 合集 资源 文件 上传 下载 原图 素材 标题 测试'.split(' '));
    data.titles.forEach(function(title){var words=segmenter?Array.from(segmenter.segment(title)).filter(function(s){return s.isWordLike;}).map(function(s){return s.segment;}):title.match(/[\u4e00-\u9fff]{2,6}|[a-zA-Z]{2,12}/g)||[];new Set(words).forEach(function(word){if(word.length<2||word.length>10||stop.has(word)||/^\d+$/.test(word))return;counts.set(word,(counts.get(word)||0)+1);});});
    var pool=Array.from(counts).filter(function(pair){return pair[1]>=2;});if(!pool.length)return;
    var chosen=pool.map(function(p){return {word:p[0],score:-Math.log(Math.max(Math.random(),Number.MIN_VALUE))/(Math.min(p[1],10)*(1+p[0].length/5))};}).sort(function(a,b){return a.score-b.score;}).slice(0,5).map(function(p){return p.word;});
    try{var previous=sessionStorage.getItem('tx91-hot-search');if(chosen.length>1&&JSON.stringify(chosen)===previous)chosen.push(chosen.shift());sessionStorage.setItem('tx91-hot-search',JSON.stringify(chosen));}catch(_){}
    chosen.forEach(function(word){var button=document.createElement('button');button.type='button';button.className='hot-word';button.textContent=word;button.onclick=function(){document.getElementById('search-input').value=word;document.querySelectorAll('select[aria-label="资源分类"],select[aria-label="资源类型"]').forEach(function(s){s.value='';});document.getElementById('search-btn').click();};host.append(button);});host.hidden=false;
  }catch(_){}
})();

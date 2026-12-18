/* Private PMV submissions live in the administrator's existing dashboard. */
(function(){
  'use strict';
  window.TX91PMVInbox={load:async function(host){
    var C=window.TX91Community,el=C.el,api=C.api,button=C.button;
    async function load(){
      var items=await api('/api/admin/pmv/sources');
      if(!host.isConnected)return;
      host.replaceChildren();
      var actions=el('div',undefined,'community-actions'),upload=el('a','上传PMV');upload.href='/upload.html?kind=pmv';actions.append(upload,button('刷新',function(){return load().catch(error);}));host.append(actions);
      var status=el('p',items.length?'共 '+items.length+' 份素材':'暂无游戏素材。');status.setAttribute('role','status');host.append(status);
      items.forEach(function(v){
        var card=el('article',undefined,'pmv-source-card');card.append(el('h3',v.title),el('p',(v.playerName||v.username)+' · '+v.game_date+' · '+v.game_map+' · '+v.game_mode));if(v.desc)card.append(el('p',v.desc));
        (v.assets||[]).forEach(function(a){
          var video=el('video');video.controls=true;video.preload='none';video.playsInline=true;video.src=a.playbackUrl||a.mediaUrl;if(a.thumbnailUrl)video.poster=a.thumbnailUrl;
          var link=el('a','下载 '+(a.origName||'视频'));link.href=a.downloadUrl;link.className='source-download'+(a.adminDownloaded?' downloaded':'');link.title=a.adminDownloaded?'已下载':'';
          link.onclick=function(){var attempts=0;async function check(){if(!host.isConnected||!link.isConnected)return;try{var list=await api('/api/admin/pmv/sources'),item=list.find(function(x){return x.workId===v.workId;}),asset=item&&item.assets.find(function(x){return x.id===a.id;});if(asset&&asset.adminDownloaded){link.classList.add('downloaded');link.title='已下载';return;}}catch(_){}if(++attempts<5)setTimeout(check,1000);}setTimeout(check,1000);};card.append(video,link);
        });
        var buttons=el('div',undefined,'community-actions');
        function action(label,fn){var b=button(label,async function(){buttons.querySelectorAll('button').forEach(function(x){x.disabled=true;});try{await fn();await load();}catch(e){status.textContent=e.message;buttons.querySelectorAll('button').forEach(function(x){x.disabled=false;});}});buttons.append(b);}
        action('直接发布',async function(){await api('/api/admin/pmv/sources/'+v.workId+'/publish','POST',{version:v.version});if(window.BroadcastChannel){var ch=new BroadcastChannel('tx91-publications');ch.postMessage('published');ch.close();}});
        action('清理素材',function(){return api('/api/works/'+v.workId,'DELETE');});card.append(buttons);host.append(card);
      });
    }
    function error(e){if(host.isConnected){var text=el('p',e.message);text.setAttribute('role','alert');host.prepend(text);}}
    await load();
  }};
})();

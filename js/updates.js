(function(){
  'use strict';
  var C=window.TX91Community,el=C.el,api=C.api,$=function(id){return document.getElementById(id);};
  var page=1,editing=null,nonce='',generation=0,controller=null,dirty=false;
  var today=new Date(Date.now()+8*3600000).toISOString().slice(0,10),params=new URLSearchParams(location.search);
  var allDates=!params.get('day'),searchTimer=null;
  $('update-search').value=params.get('q')||'';
  $('update-day').value=params.get('day')||today;$('update-kind').value=params.get('kind')||'all';$('release-day').value=today;$('release-day').max=today;$('update-day').max=today;
  function link(text,href){if(!href)return el('span',text);var a=el('a',text);a.href=href;return a;}
  function clearEditor(){editing=null;nonce='';dirty=false;$('release-form').reset();$('release-day').value=today;$('release-heading').textContent='发布更新';$('release-save').textContent='发布日志';}
  function edit(note){editing={id:note.id,version:note.version};nonce='';dirty=false;$('release-day').value=note.day;$('release-title').value=note.title;$('release-body').value=note.body;$('release-heading').textContent='编辑更新';$('release-save').textContent='保存修改';$('release-editor').scrollIntoView({block:'start'});$('release-title').focus();}
  async function load(next){
    page=next||1;var g=++generation;if(controller)controller.abort();controller=new AbortController();$('updates-status').textContent='加载中…';
    var query=new URLSearchParams({page:page,day:allDates?'':$('update-day').value,kind:$('update-kind').value||'all',q:$('update-search').value.trim()});
    $('update-clear').setAttribute('aria-pressed',String(allDates));
    try{
      var d=await api('/api/updates?'+query,undefined,undefined,controller.signal);if(g!==generation)return;
      history.replaceState(null,'','/updates.html?'+query);$('release-editor').hidden=!d.canManage;if(!d.canManage)clearEditor();
      $('update-list').replaceChildren();var day='',group;
      d.items.forEach(function(item){
        if(day!==item.day){day=item.day;$('update-list').append(el('h2',day,'box-title update-day'));group=el('div');$('update-list').append(group);}
        var row=el('article',undefined,'update-item update-'+item.type);
        row.append(el('div',item.type==='site'?'🛠 网站更新':'📤 资源上传','update-badge'));
        if(item.type==='upload'){
          var summary=el('p');summary.append(link(item.username,item.profileUrl),document.createTextNode(' 上传了 '),link(item.title,item.url));row.append(summary);
          if(item.historical)row.append(el('br'),el('small','历史记录 · 按创建日期补录'));
        }else{
          row.append(el('h3',item.title),el('p',item.body),el('small','网站更新 · '),link(item.username,item.profileUrl));
          if(item.edited)row.append(el('small',' · 已编辑'));
          if(d.canManage){var actions=el('div',undefined,'community-actions');actions.append(C.button('编辑',function(){edit(item);}),C.button('删除',async function(){if(!confirm('删除这条更新？'))return;await api('/api/admin/updates/'+item.id+'?version='+item.version,'DELETE');await load(page);}));row.append(actions);}
        }
        group.append(row);
      });
      $('updates-status').textContent=d.total?'共 '+d.total+' 条记录':'暂无记录';
      C.pager($('update-list'),d,load);
    }catch(e){if(g===generation&&e.name!=='AbortError')$('updates-status').textContent='加载失败：'+e.message+'，可点击刷新重试。';}
  }
  $('update-day').onchange=function(){if(!this.value)this.value=today;allDates=false;load(1);};
  $('update-kind').onchange=function(){load(1);};
  $('update-clear').onclick=function(){allDates=true;load(1);};$('update-refresh').onclick=function(){load(page);};
  $('update-search').oninput=function(){clearTimeout(searchTimer);searchTimer=setTimeout(function(){load(1);},250);};
  $('update-search').onkeydown=function(e){if(e.key==='Enter'){e.preventDefault();clearTimeout(searchTimer);load(1);}};
  $('release-cancel').onclick=function(){if(!dirty||confirm('放弃尚未保存的日志内容？')){clearEditor();$('release-status').textContent='';}};
  $('release-form').oninput=function(){dirty=true;nonce='';};
  $('release-form').onsubmit=async function(e){
    e.preventDefault();$('release-save').disabled=true;$('release-status').textContent='保存中…';
    try{
      var d={day:$('release-day').value,title:$('release-title').value,body:$('release-body').value};
      if(editing){d.version=editing.version;await api('/api/admin/updates/'+editing.id,'PUT',d);}
      else{if(!nonce)nonce=Array.from(crypto.getRandomValues(new Uint8Array(16)),function(n){return n.toString(16).padStart(2,'0');}).join('');d.requestId=nonce;await api('/api/admin/updates','POST',d);}
      allDates=false;$('update-day').value=d.day;$('update-kind').value='site';clearEditor();$('release-status').textContent='已保存';await load(1);
    }catch(err){$('release-status').textContent=err.message;}finally{$('release-save').disabled=false;}
  };
  window.addEventListener('beforeunload',function(e){if(dirty){e.preventDefault();e.returnValue='';}});
  window.addEventListener('tx91-auth',function(){load(page);});
  window.addEventListener('pagehide',function(){clearTimeout(searchTimer);if(controller)controller.abort();});
  load(Math.max(1,Number(params.get('page'))||1));
})();

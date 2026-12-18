/* Plain-text discussions, bounded replies, account-scoped drafts; no external widget. */
(function () {
  'use strict';
  function el(tag,text,cls) { var n=document.createElement(tag); if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n; }
  async function api(path,method,data,signal) { var r=await fetch(path,{method:method||'GET',credentials:'same-origin',signal:signal,headers:data===undefined?{}:{'Content-Type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)});var d=await r.json();if(!r.ok)throw new Error(typeof d.detail==='string'?d.detail:'请求失败');return d; }
  function button(text,fn) {var b=el('button',text,'btn-sm');b.type='button';b.onclick=async function(){b.disabled=true;try{await fn();}catch(e){if(e.name!=='AbortError')alert(e.message);}finally{b.disabled=false;}};return b;}
  function pager(host,d,load) {var nav=el('div',undefined,'community-actions');if(d.page>1)nav.append(button('上一页',function(){return load(d.page-1);}));nav.append(el('span',d.page+' / '+Math.max(1,Math.ceil(d.total/d.pageSize))+' 页 · '+d.total+' 条'));if(d.page*d.pageSize<d.total)nav.append(button('下一页',function(){return load(d.page+1);}));host.append(nav);}
  function mount(host,key,commentId) {
    var box=el('section',undefined,'discussion'), title=el('h3','评论区'), note=el('p'), form=el('form'), input=el('textarea'), submit=el('button','发表评论','btn-sm'), cancel=button('取消回复',function(){parent=0;editId=0;input.value='';draft();hint();}), list=el('div');
    var controller=new AbortController(),parent=0,editId=0,page=1,closed=false,requestId='',generation=0;
    var focusId=/^[1-9]\d{0,15}$/.test(String(commentId))?String(commentId):'',locationInfo=null,locating=!!focusId,pendingReplies=[];
    input.maxLength=2000;input.rows=3;input.placeholder='友善交流，最多2000字';input.setAttribute('aria-label','评论内容');submit.type='submit';note.setAttribute('role','status');form.append(input,el('br'),submit,cancel);box.append(title,note,form,list);host.append(box);
    function who(){return window.TX91Auth&&window.TX91Auth.user();}
    function storageKey(){var u=who();return 'tx91-comment-'+(u?u.id:'guest')+'-'+key;}
    function draft(){try{sessionStorage.setItem(storageKey(),JSON.stringify({body:input.value,parent:parent,editId:editId}));}catch(_){}requestId='';}
    function hint(){var u=who();form.hidden=!u;cancel.hidden=!parent&&!editId;note.textContent=!u?'登录后参与评论':editId?'正在编辑评论':parent?'正在回复评论 #'+parent:'';}
    function restore(){try{var d=JSON.parse(sessionStorage.getItem(storageKey())||'null');input.value=d?d.body:'';parent=d?d.parent:0;editId=d?d.editId:0;}catch(_){input.value='';parent=0;editId=0;}hint();}
    input.oninput=draft;
    function endpoint(){return '/api/discussions/'+key;}
    async function load(p){page=p||1;var g=++generation,d=await api(endpoint()+'?page='+page,undefined,undefined,controller.signal);if(closed||g!==generation)return;title.textContent='评论区 · '+d.count;list.replaceChildren();if(!d.items.length)list.append(el('p','还没有评论，来聊两句吧。'));pendingReplies=[];d.items.forEach(function(c){list.append(row(c));});pager(list,d,load);await Promise.all(pendingReplies);if(closed||g!==generation)return;if(focusId){var focused=list.querySelector('[data-comment-id="'+focusId+'"]');if(focused){focused.classList.add('comment-focused');focused.tabIndex=-1;focused.scrollIntoView({block:'center'});focused.focus({preventScroll:true});focusId='';}}}
    function row(c){
      var item=el('article',undefined,'comment'),head=el('div'),a=el('a',c.username);item.dataset.commentId=c.id;a.href=c.profileUrl||'#';head.append(a,el('small',' · '+new Date(c.created*1000).toLocaleString()+(c.edited?' · 已编辑':'')));item.append(head,el('p',c.deleted?'该评论已删除':c.body,'comment-text'));
      var actions=el('div',undefined,'community-actions');
      if(!c.deleted&&who()){
        actions.append(button((c.liked?'已赞 ':'赞 ')+c.likes,async function(){await api(endpoint()+'/'+c.id+'/like','PUT',{liked:!c.liked});await load(page);}));
        actions.append(button('回复',function(){parent=c.parent||c.id;editId=0;hint();draft();input.focus();}));
        if(c.canEdit)actions.append(button('编辑',function(){editId=c.id;parent=c.parent;input.value=c.body;hint();draft();input.focus();}));
        if(c.canDelete)actions.append(button('删除',async function(){if(confirm('删除此评论？')){await api(endpoint()+'/'+c.id,'DELETE');await load(page);}}));
        actions.append(button('举报',async function(){var reason=prompt('请说明举报原因（最多300字）');if(reason){await api(endpoint()+'/'+c.id+'/report','POST',{reason:reason});note.textContent='已提交管理员处理';}}));
      }else if(!c.deleted)actions.append(el('span','赞 '+c.likes));
      var replies=el('div',undefined,'comment-replies');
      async function loadReplies(p){var d=await api(endpoint()+'?parent='+c.id+'&page='+p,undefined,undefined,controller.signal);if(closed)return;replies.replaceChildren();d.items.forEach(function(r){replies.append(row(r));});pager(replies,d,loadReplies);}
      if(c.replies)actions.append(button('查看 '+c.replies+' 条回复',function(){return loadReplies(1);}));
      item.append(actions,replies);if(focusId&&locationInfo&&locationInfo.parent===c.id)pendingReplies.push(loadReplies(locationInfo.replyPage));return item;
    }
    form.onsubmit=async function(e){e.preventDefault();if(!input.value.trim())return;submit.disabled=true;try{if(editId)await api(endpoint()+'/'+editId,'PUT',{body:input.value},controller.signal);else{if(!requestId)requestId=Array.from(crypto.getRandomValues(new Uint8Array(16)),function(n){return n.toString(16).padStart(2,'0');}).join('');await api(endpoint(),'POST',{body:input.value,parent:parent,requestId:requestId},controller.signal);}input.value='';parent=0;editId=0;draft();hint();await load(1);}catch(err){if(err.name!=='AbortError')note.textContent=err.message;}finally{submit.disabled=false;}};
    function auth(){restore();if(locating)return;load(page).catch(function(e){if(e.name!=='AbortError')note.textContent=e.message;});}
    window.addEventListener('tx91-auth',auth);restore();
    (async function(){try{if(focusId)locationInfo=await api(endpoint()+'/locate/'+focusId,undefined,undefined,controller.signal);}catch(e){if(e.name==='AbortError')return;focusId='';note.textContent=e.message;}finally{locating=false;}if(!closed)await load(locationInfo?locationInfo.page:1);})().catch(function(e){if(e.name!=='AbortError')note.textContent=e.message;});
    return {close:function(){closed=true;controller.abort();window.removeEventListener('tx91-auth',auth);box.remove();}};
  }
  async function trash(host){var box=el('section',undefined,'community-panel trash-panel'),head=el('div','资源回收站','box-title'),list=el('div');box.append(head,el('p','30天后自动清理。'),list);host.append(box);async function load(page){var d=await api('/api/trash?page='+page);list.replaceChildren();d.items.forEach(function(r){var row=el('div',undefined,'community-row');row.append(el('span',r.title+' · '+new Date(r.deleted_at*1000).toLocaleDateString()+(r.purging?' · 清理待完成':'')));if(!r.purging)row.append(button('恢复',async function(){await api('/api/trash/'+r.key+'/restore','POST');await load(page);window.dispatchEvent(new Event('tx91-resources-changed'));}));list.append(row);});if(!d.total)list.append(el('p','回收站为空'));else pager(list,d,load);}await load(1);return box;}
  var adminLinkGeneration=0;
  async function adminLink(){var a=document.getElementById('admin-link');if(!a)return;var g=++adminLinkGeneration;try{var d=await api('/api/permissions');if(g===adminLinkGeneration)a.hidden=!d.admin;}catch(_){if(g===adminLinkGeneration)a.hidden=true;}}
  window.addEventListener('tx91-auth',adminLink);adminLink();
  window.TX91Community={el:el,api:api,button:button,pager:pager,mount:mount,trash:trash};
})();

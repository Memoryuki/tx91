/* Public profile responses contain only allowlisted fields; mutations are owner-only. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var publicId = new URLSearchParams(location.search).get('id'), own = !publicId, records = [], profile, editingLegacy, generation = 0;
  function el(tag, text, cls) { var n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; }
  function message(text) { $('profile-message').textContent = text; }
  async function api(path, method, data, raw) {
    var r = await fetch(path, {method:method || 'GET',credentials:'same-origin',headers:data === undefined ? {} : {'Content-Type':raw ? 'application/octet-stream' : 'application/json'},body:data === undefined ? undefined : raw ? data : JSON.stringify(data)});
    var d = await r.json(); if (!r.ok) throw new Error(typeof d.detail === 'string' ? d.detail : '请求失败'); return d;
  }
  function button(text, fn) { var b = el('button',text,'btn-sm'); b.type='button'; b.onclick=async function () { b.disabled=true; try { await fn(); } catch(e) { message(e.message); } finally { b.disabled=false; } }; return b; }
  var editing=false, saving=false, pendingAvatar=null, avatarPreview='';
  function resize(input){input.style.height='auto';input.style.height=input.scrollHeight+'px';}
  function multiline(input){input.addEventListener('input',function(){resize(input);});}
  function clearAvatar(){if(avatarPreview)URL.revokeObjectURL(avatarPreview);avatarPreview='';pendingAvatar=null;$('p-avatar').value='';}
  function setEditing(value){
    editing=value && own;message('');
    $('profile-editor').hidden=!editing;
    document.querySelector('.profile-avatar-area').hidden=!editing&&!(profile&&profile.avatarUrl);
    ['p-username','p-bio','avatar-control'].forEach(function(id){$(id).hidden=!editing;});
    ['profile-name','profile-bio','public-details'].forEach(function(id){$(id).hidden=editing;});
    $('profile-form').querySelectorAll('input,textarea,button').forEach(function(n){n.disabled=!editing;});
    $('edit-profile').textContent=editing?'取消编辑':'编辑';$('edit-profile').setAttribute('aria-expanded',String(editing));
    if(editing){fillEditor();$('profile-form').querySelectorAll('textarea').forEach(resize);}
    else{clearAvatar();if(profile){$('profile-avatar').hidden=!profile.avatarUrl;if(profile.avatarUrl)$('profile-avatar').src=profile.avatarUrl;}}
  }
  function customField(d) {
    var row=el('div',undefined,'custom-field'), label=el('input'), value=el('textarea'), check=el('input'), pub=el('label','公开','visibility');
    label.placeholder='名称'; label.setAttribute('aria-label','资料名称'); label.maxLength=40; label.required=true; label.value=d.label || '';
    value.placeholder='内容'; value.setAttribute('aria-label','资料内容'); value.maxLength=500; value.rows=1; value.value=d.value || '';multiline(value);
    check.type='checkbox'; check.checked=!!d.public; pub.prepend(check);
    row.append(label,value,pub,button('移除',function () { row.remove(); })); $('custom-fields').append(row);resize(value);
  }
  function renderProfile() {
    $('profile-card').hidden=false; $('profile-name').textContent=profile.username; $('profile-bio').textContent=profile.bio;
    $('profile-avatar').hidden=!profile.avatarUrl;document.querySelector('.profile-avatar-area').hidden=!profile.avatarUrl&&!editing; if(profile.avatarUrl) $('profile-avatar').src=profile.avatarUrl;
    $('profile-heading').textContent=own ? '我的资料' : 'TA的资料'; $('edit-profile').hidden=!own;
    document.title=(own ? '个人中心' : profile.username+'的主页')+' - 糖心91资源站';
    $('public-details').replaceChildren();
    var names={phone:'手机号',email:'邮箱',student:'学号'};
    Object.keys(names).forEach(function(k){if(profile[k]) $('public-details').append(el('dt',names[k]),el('dd',profile[k]));});
    (profile.custom || []).forEach(function(d){$('public-details').append(el('dt',d.label),el('dd',d.value));});
  }
  function fillEditor() {
    ['username','bio','phone','email','student'].forEach(function(k){$('profile-form').elements[k].value=profile[k] || '';});
    ['phone','email','student'].forEach(function(k){$('profile-form').elements['public-'+k].checked=(profile.visibility || []).includes(k);});
    $('custom-fields').replaceChildren(); (profile.custom || []).forEach(customField);
  }
  function href(r) { return r.domain==='member' ? '/members.html?id='+r.memberId : '/?work='+encodeURIComponent(r.id); }
  function renderRecords() {
    var box=$('profile-resources'); box.replaceChildren();
    var list=records.filter(function(r){return ($('resource-filter').value==='all' || (r.status || 'published')===$('resource-filter').value) && (r.title || r.name || '').toLowerCase().includes($('resource-search').value.toLowerCase());});
    if(!list.length) box.append(el('p','暂无资源','profile-actions'));
    list.forEach(function(r){
      var row=el('div',undefined,'profile-resource');
      if(r.thumbnailUrl){var img=el('img');img.src=r.thumbnailUrl;img.alt='';img.loading='lazy';row.append(img);}
      var text=el('div',undefined,'resource-text'), title=el(own && r.status!=='published' && r.domain ? 'span' : 'a',r.title || r.name);
      if(title.tagName==='A') title.href=href(r);
      text.append(title,el('small',(own ? ({draft:'草稿',submitted:'素材已提交',published:'已发布',deleting:'删除中'}[r.status] || '已发布')+' · ' : '')+(r.date || ''))); row.append(text);
      if(own){
        var actions=el('div',undefined,'resource-actions');
        if(r.domain){var a=el('a','编辑','btn-sm');a.href='/upload.html?kind='+encodeURIComponent(r.kind)+'&id='+(r.workId || r.memberId);actions.append(a);}
        else actions.append(button('编辑',function(){editingLegacy=r.id;['title','category','desc'].forEach(function(k){$('legacy-form').elements[k].value=r[k] || '';});$('legacy-editor').hidden=false;$('legacy-editor').scrollIntoView({block:'center'});}));
        if(r.downloadUrl){var dl=el('a','下载','btn-sm');dl.href=r.downloadUrl;actions.append(dl);}
        var asset=(r.assets || [r])[0];
        (r.assets||[r]).filter(function(a){return (a.mediaType||'').startsWith('video/');}).forEach(function(a){actions.append(el('small',{'ready':'预览就绪','pending':'等待预览','processing':'预览处理中','error':'预览失败'}[a.playbackStatus]||'等待处理'));if(a.playbackStatus==='error')actions.append(button('重试预览',async function(){await api('/api/previews/'+a.id+'/retry','POST');await reload();}));});
        if(asset){actions.append(button('更换封面',function(){var input=el('input');input.type='file';input.accept='image/png,image/jpeg,image/webp';input.onchange=async function(){try{if(!input.files[0])return;if(input.files[0].size>2*1024*1024)throw new Error('封面不能超过2MB');await api('/api/resources/'+asset.id+'/cover','POST',input.files[0],true);await reload();message('封面已更新');}catch(e){message(e.message);}};input.click();}));}
        actions.append(button('删除',async function(){await api(r.domain ? '/api/'+(r.domain==='member'?'members':'works')+'/'+(r.memberId || r.workId) : '/api/resources/'+r.id,'DELETE');await reload();message('已移入回收站');}));
        row.append(actions);
      }
      box.append(row);
    });
  }
  async function reload() {
    var g=++generation, user=window.TX91Auth.user();
    own=!publicId || !!(user && String(user.id)===publicId);
    document.querySelectorAll('#profile-trash').forEach(function(n){n.remove();});
    setEditing(false);profile=null;
    ['profile-card','resources-box','legacy-editor'].forEach(function(id){$(id).hidden=true;});
    if(own && !window.TX91Auth.user()){message('请登录后查看个人中心');return;}
    try{
      var p, list;
      if(own){var data=await Promise.all([api('/api/profile'),api('/api/content/mine')]);p=data[0];list=(data[1].works || []).concat(data[1].members || [],data[1].resources || []);}
      else {var data=await api('/api/users/'+encodeURIComponent(publicId));p=data.profile;list=data.resources;}
      if(g!==generation)return;
      profile=p;records=list.sort(function(a,b){return (b.createdAt || 0)-(a.createdAt || 0);});renderProfile();$('resources-box').hidden=false;$('resource-filter').hidden=!own;$('resources-heading').textContent=own?'我的资源':'发布的资源';renderRecords();message('');
      if(own){var host=el('div');host.id='profile-trash';document.querySelector('main').append(host);await window.TX91Community.trash(host);if(g!==generation)host.remove();}
    }catch(e){if(g===generation)message(e.message);}
  }
  $('edit-profile').onclick=function(){if(!saving)setEditing(!editing);};
  multiline($('p-bio'));
  $('close-legacy').onclick=function(){$('legacy-editor').hidden=true;};
  $('add-field').onclick=function(){if($('custom-fields').children.length<16)customField({});else message('最多16项');};
  $('resource-filter').onchange=$('resource-search').oninput=function(){sessionStorage.setItem('tx91-resource-filter',JSON.stringify({filter:$('resource-filter').value,search:$('resource-search').value}));renderRecords();};
  if(own){try{var saved=JSON.parse(sessionStorage.getItem('tx91-resource-filter'));if(saved){$('resource-filter').value=saved.filter;$('resource-search').value=saved.search;}}catch(_) {}}
  $('profile-form').onsubmit=async function(e){
    e.preventDefault();if(!editing||saving)return;
    var user=window.TX91Auth.user(),uid=user&&user.id,f=this.elements,d={visibility:[],custom:[]};
    ['username','bio','phone','email','student'].forEach(function(k){d[k]=f[k].value;});
    ['phone','email','student'].forEach(function(k){if(f['public-'+k].checked)d.visibility.push(k);});
    Array.from($('custom-fields').children).forEach(function(row){d.custom.push({label:row.querySelector('input').value,value:row.querySelector('textarea').value,public:row.querySelector('[type=checkbox]').checked});});
    saving=true;$('edit-profile').disabled=true;var save=this.querySelector('[type=submit]');save.disabled=true;
    function stillOwn(){return window.TX91Auth.user()&&window.TX91Auth.user().id===uid;}
    try{
      var saved=await api('/api/profile','PUT',d);if(!stillOwn())return;profile=saved;
      if(pendingAvatar){saved=await api('/api/profile/avatar','POST',pendingAvatar,true);if(!stillOwn())return;profile=saved;}
      renderProfile();setEditing(false);message('资料已保存');await window.TX91Auth.refresh();
    }catch(err){if(stillOwn())message(err.message);}
    finally{saving=false;$('edit-profile').disabled=false;save.disabled=!editing;}
  };
  $('p-avatar').onchange=function(){var file=this.files[0];if(!file)return;if(file.size>2*1024*1024){message('头像不能超过2MB');this.value='';return;}if(avatarPreview)URL.revokeObjectURL(avatarPreview);pendingAvatar=file;avatarPreview=URL.createObjectURL(file);$('profile-avatar').src=avatarPreview;$('profile-avatar').hidden=false;};
  $('legacy-form').onsubmit=async function(e){e.preventDefault();try{await api('/api/resources/'+editingLegacy,'PUT',{title:this.elements.title.value,category:this.elements.category.value,desc:this.elements.desc.value});await reload();message('已保存');}catch(err){message(err.message);}};
  window.addEventListener('tx91-resources-changed',reload);
  window.addEventListener('tx91-auth',function(){var user=window.TX91Auth.user();if(own&&profile&&user&&profile.id===user.id)return;reload();});window.TX91Auth.refresh();
  window.addEventListener('pagehide',clearAvatar);
})();

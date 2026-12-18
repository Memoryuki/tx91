/* Original-only, owner-scoped editor. Never mutate published content while staging. */
(function () {
  'use strict';
  var form = document.getElementById('upload-form'), result = document.getElementById('result');
  var progress = document.getElementById('progress'), progressText = document.getElementById('progress-text');
  var fields = ['kind','title','category','desc','body','hd','dur','badge','role','game_date','game_map','game_mode','player_id','publication'];
  var editor = null, owner = null, active = null, health = null, ready = false, loadingEditor = false, files = new Map(), urls = [];
  var kinds = ['image','video','article','member','game_source','pmv'], dirty=false, isAdmin=false, authEpoch=0;
  var uploading = null, uploadPromise = null, selectionQueue = Promise.resolve();
  window.TX91Game.maps.forEach(function(v){form.elements.game_map.add(new Option(v,v));});
  window.TX91Game.modes.forEach(function(v){form.elements.game_mode.add(new Option(v,v));});
  var saveState=node('p','','community-status');saveState.setAttribute('role','status');form.before(saveState);
  var authReadyResolve;
  var authReady = new Promise(function (resolve) { authReadyResolve = resolve; });
  function node(tag, text, cls) {
    var el = document.createElement(tag); if (text !== undefined) { el.textContent = text; } if (cls) { el.className = cls; } return el;
  }
  function action(text, fn) { var b = node('button', text, 'btn-sm'); b.type = 'button'; b.disabled = !!active; b.onclick = function () { Promise.resolve().then(fn).catch(showError); }; return b; }
  function guestMessage(scroll) {
    result.replaceChildren(document.createTextNode('您还未登陆，请在'));
    var link = node('a','登陆'); link.href = '/login.html?next=' + encodeURIComponent(location.pathname + location.search);
    result.append(link,document.createTextNode('后上传！')); if (scroll !== false) { result.scrollIntoView({block:'nearest'}); }
  }
  function showError(err) { if (err.status === 409 || /内容已更新|保存结果无法确认/.test(err.message || '')) { if (reloadButton) { reloadButton.hidden = false; } } if (err.status === 401 || (ready && owner === null)) { guestMessage(); if (err.status === 401) { window.TX91Auth.refresh(); } return; } result.textContent = err.message || String(err); }
  function randomId() { return Array.from(crypto.getRandomValues(new Uint8Array(16)), function (n) { return n.toString(16).padStart(2, '0'); }).join(''); }
  function readStore(key) { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) { return null; } }
  function key() { return 'tx91-upload-task-' + owner; }
  function archiveKey(e) { return key() + '-' + e.domain + '-' + (e.id || e.requestId); }
  function persist() {
    if (!editor || owner === null || (!active && !uploading)) { return; }
    // Only an explicitly started save/upload is persisted for retry, never typing.
    // A failed persistence must stop before an idempotent operation is sent.
    localStorage.setItem(key(), JSON.stringify(editor));
    localStorage.setItem(archiveKey(editor), JSON.stringify(editor));
  }
  function blank(kind) { return {requestId:randomId(), domain:kind === 'member' ? 'member' : 'work', metadata:{kind:kind || 'image',title:'',category:'',desc:'',body:'',hd:'',dur:'',badge:'',role:'',game_date:window.TX91Game.today(),game_map:window.TX91Game.maps[0],game_mode:window.TX91Game.modes[0],player_id:(!isAdmin?String(owner||''):''),publication:kind==='game_source'?'admin':'direct',facts:[],related:[]}, selected:[], allAssets:[], version:null, status:'draft'}; }
  function base(e) { return e.domain === 'member' ? '/api/members' : '/api/works'; }
  function endpoint(e) { return base(e) + '/' + e.id; }
  async function api(path, method, data) {
    var r = await fetch(path, {method:method || 'GET', credentials:'same-origin', headers:data === undefined ? {} : {'Content-Type':'application/json'}, body:data === undefined ? undefined : JSON.stringify(data)});
    var d; try { d = await r.json(); } catch (_) { d = {}; }
    if (!r.ok) { var err = new Error(typeof d.detail === 'string' ? d.detail : '请求失败（HTTP ' + r.status + '）'); err.status = r.status; throw err; }
    return d;
  }
  function metadata(view) {
    var d = {}; fields.forEach(function (f) { d[f] = view[f] || ''; });
    d.title = view.title || view.name || ''; d.desc = view.desc || view.motto || '';
    d.facts = view.facts || []; d.related = (view.related || []).map(function (r) { return typeof r === 'object' ? String(r.id) : String(r); }); return d;
  }
  function collect() {
    var d = {}; fields.forEach(function (f) { d[f] = form.elements[f].value.trim(); });
    d.facts = form.elements.facts.value.split('\n').filter(function (s) { return s.trim(); }).map(function (s) {
      var i = s.search(/[:：]/); if (i < 1) { throw new Error('百科资料请使用“标签：值”格式'); } return {label:s.slice(0, i).trim(), value:s.slice(i + 1).trim()};
    });
    d.related = Array.from(new Set(form.elements.related.value.split(/[\s,，]+/).filter(Boolean)));
    if (d.facts.length > 32 || d.related.length > 32) { throw new Error('资料与相关作品各最多32项'); }
    if (d.related.some(function (id) { return !/^(w)?[1-9]\d*$/.test(id); })) { throw new Error('相关作品使用 w1 或数字资源ID'); }
    if (d.kind === 'member') { d.category = '成员风采'; } if (d.kind === 'article') { d.category = '图文报道'; }
    if (['game_source','pmv'].includes(d.kind)) { d.category=d.kind==='pmv'?'PMV专区':'游戏素材'; d.hd=''; d.dur=''; d.badge=''; if(d.kind==='game_source'||!isAdmin)d.player_id=String(owner||''); } else { d.publication=''; ['game_date','game_map','game_mode','player_id'].forEach(function(k){d[k]='';}); }
    return d;
  }
  function snapshot(changed) { if(editor&&!active&&(changed!==false||dirty)){if(changed!==false)dirty=true;editor.formDraft={};Array.from(form.elements).forEach(function(f){if(f.name&&f.type!=='file'&&f.type!=='submit')editor.formDraft[f.name]=f.value;});editor.metadata=collect();saveState.textContent='';} }
  function setCategory(value) {
    var select = form.elements.category;
    if (value && !Array.from(select.options).some(function (o) { return o.value === value; })) { var o = node('option', value); o.value = value; select.append(o); }
    select.value = value || (select.options[0] ? select.options[0].value : '');
  }
  function updateForm() {
    fields.forEach(function (f) { if (f !== 'category') { var input=form.elements[f],value=editor.metadata[f]||'';if(value&&input.tagName==='SELECT'&&['game_map','game_mode'].includes(f)&&!Array.from(input.options).some(function(o){return o.value===value;}))input.add(new Option(value,value));input.value=value; } }); setCategory(editor.metadata.category);
    form.elements.publication.value=editor.metadata.publication||(editor.metadata.kind==='game_source'?'admin':'direct');
    form.elements.facts.value = (editor.metadata.facts || []).map(function (f) { return f.label + '：' + f.value; }).join('\n');
    form.elements.related.value = (editor.metadata.related || []).join('\n');
    if(editor.formDraft)Object.keys(editor.formDraft).forEach(function(k){if(form.elements[k])form.elements[k].value=editor.formDraft[k];});
    form.elements.kind.disabled = !!editor.id;
    document.getElementById('editor-note').textContent = '';
    document.querySelector('h1.logo').textContent = editor.status === 'published' ? '编辑资源' : '发布资源';
    typeFields();
    renderAssets(); buttons();
  }
  function typeFields() {
    var kind = form.elements.kind.value, game=['game_source','pmv'].includes(kind);
    document.querySelectorAll('[data-game]').forEach(function(row){row.hidden=!game;});
    document.getElementById('player-row').hidden=kind!=='pmv'||!isAdmin;
    form.querySelector('details').hidden=game;
    var label=game&&form.elements.publication.value==='admin'?'上传资源':'发布资源';
    document.getElementById('btn-upload').textContent=label;
    if(editor.status!=='published')document.querySelector('h1.logo').textContent=label;
    document.title=(editor.status==='published'?'编辑资源':label)+' - 糖心91资源站';
    if(game){if(!form.elements.game_date.value)form.elements.game_date.value=window.TX91Game.today();if(!form.elements.game_map.value)form.elements.game_map.selectedIndex=0;if(!form.elements.game_mode.value)form.elements.game_mode.selectedIndex=0;}
    document.querySelector('label[for="f-title"]').textContent = kind === 'member' ? '姓名' : '标题';
    document.querySelector('label[for="f-desc"]').textContent = kind === 'member' ? '个性签名' : '简介';
    ['role','facts'].forEach(function (name) { form.elements[name].closest('.form-row').hidden = kind !== 'member'; });
    form.elements.body.closest('.form-row').hidden = !['article','member'].includes(kind);
    ['hd','dur'].forEach(function (name) { form.elements[name].closest('.form-row').hidden = kind !== 'video'; });
    document.getElementById('related-choices').hidden = kind !== 'member';
    document.getElementById('insert-images').hidden = !['article','member'].includes(kind);
    form.elements.category.closest('.form-row').hidden = ['article','member','game_source','pmv'].includes(kind);
    form.elements.file.accept = ['image','article','member'].includes(kind) ? '.png,.jpg,.jpeg,.gif,.webp' : ['video','game_source','pmv'].includes(kind) ? '.mp4,.webm,.mov,.mkv' : '';
  }
  function buttons() {
    ['btn-upload','btn-draft'].forEach(function (id) { document.getElementById(id).disabled = !!active || loadingEditor || !ready || !health; });
    document.getElementById('btn-new').disabled = !!active || !!uploading || loadingEditor;
    document.getElementById('btn-cancel').hidden = (!active && !uploading) || !!(active && active.committing);
    form.querySelectorAll('input,textarea,select').forEach(function (el) { el.disabled = !!active || loadingEditor || (el.name === 'file' && (!ready || !health)) || (el.name === 'kind' && (!!uploading || !!(editor && editor.id))); });
  }
  function renderAssets() {
    urls.forEach(function (u) { URL.revokeObjectURL(u); }); urls = [];
    var box = document.getElementById('previews'), staged = document.getElementById('staged-assets'), inserts = document.getElementById('insert-images'); box.replaceChildren(); staged.replaceChildren(); inserts.replaceChildren();
    editor.selected.forEach(function (item, i) {
      var asset = editor.allAssets.find(function (a) { return Number(a.id) === Number(item.assetId); });
      var file = files.get(item.fingerprint), type = asset ? asset.mediaType : (file ? file.type : item.type || '');
      var row = node('div', undefined, 'asset-row'), src = asset && asset.mediaUrl;
      if (file && !src) { src = URL.createObjectURL(file); urls.push(src); }
      if (src && type.startsWith('image/')) { var media = node('img'); media.src = src; media.alt = item.name || (asset && asset.origName) || ''; row.append(media); }
      else if (type.startsWith('video/')) { row.append(node('span','🎬','asset-icon')); }
      row.append(node('span', (i + 1) + '. ' + (item.name || (asset && (asset.origName || asset.title)) || '文件') + (item.assetId ? ' · 已上传' : item.error ? ' · ' + item.error : uploading && uploading.item === item ? ' · 上传中' : file ? ' · 等待上传' : ' · 请重新选择同一文件'), 'asset-name'));
      var meter=node('progress');meter.max=100;meter.value=item.assetId?100:(item.loaded||0)/(item.size||1)*100;meter.dataset.uploadId=item.requestId||String(item.assetId);meter.setAttribute('aria-label',(item.name||'文件')+' 上传进度');row.append(meter);
      if (asset) { var link = node('a', '下载'); link.href = asset.downloadUrl; row.append(link);
        if(type.startsWith('video/')){row.append(node('small',{'ready':'流畅预览就绪','pending':'等待生成预览','processing':'正在生成预览','error':'预览处理失败，可重试'}[asset.playbackStatus]||'等待处理','community-status'));if(asset.playbackStatus==='error')row.append(action('重试预览',async function(){await api('/api/previews/'+asset.id+'/retry','POST');asset.playbackStatus='pending';renderAssets();}));}
      }
      row.append(action('↑', function () { if (i) { var v = editor.selected.splice(i, 1)[0]; editor.selected.splice(i - 1, 0, v); dirty=true;persist(); renderAssets(); } }), action('↓', function () { if (i < editor.selected.length - 1) { var v = editor.selected.splice(i, 1)[0]; editor.selected.splice(i + 1, 0, v); dirty=true;persist(); renderAssets(); } }), action('移除', async function () {
        if (uploading && uploading.item === item) { uploading.removed=true;uploading.cancelled=true;if(uploading.xhr)uploading.xhr.abort(); }
        else if (item.pending) { await cancelPending({item:item}); }
        else if (item.uncertain) { throw new Error('上次上传结果待确认，请先重试。'); }
        editor.selected.splice(editor.selected.indexOf(item), 1); dirty=true;persist(); renderAssets();
      }));
      if (item.error) { row.append(action('重试上传', function () { return startUploads(true); })); }
      box.append(row);
      if (type.startsWith('image/')) { inserts.append(action('插入 [[图片' + (i + 1) + ']]', function () {
        var body = form.elements.body, start = body.selectionStart, end = body.selectionEnd;
        body.setRangeText('\n[[图片' + (i + 1) + ']]\n', start, end, 'end'); body.focus(); snapshot();
      })); }
    });
    editor.allAssets.filter(function (a) { return !editor.selected.some(function (s) { return Number(s.assetId) === Number(a.id); }); }).forEach(function (a) {
      var row = node('div', undefined, 'asset-row'); row.append(node('span', '已移除：' + (a.origName || a.title), 'asset-name'), action('恢复到末尾', function () {
        if (editor.selected.length >= 40) { throw new Error('每条内容最多40个文件'); } editor.selected.push({assetId:Number(a.id),name:a.origName || a.title}); dirty=true;persist(); renderAssets();
      }));
      if (!(editor.publishedAssetIds || []).includes(Number(a.id))) { row.append(action('删除文件',async function () {
        if (!confirm('永久删除未发布的文件《'+(a.origName || a.title)+'》？')) { return; }
        await api('/api/resources/'+a.id,'DELETE'); var v=await api(endpoint(editor)); editor.allAssets=v.allAssets || v.assets || []; persist(); renderAssets();
      })); }
      staged.append(row);
    });
  }
  function idOf(v) { return Number(v.memberId || v.workId || String(v.id).replace(/^w/, '')); }
  async function loadExisting(domain, id) {
    if (active) { return; } snapshot(false);
    var temp = {domain:domain,id:id}, v = await api(endpoint(temp));
    if (Number(v.owner) !== Number(owner)) { throw new Error('只能编辑自己的内容'); }
    var local = readStore(key() + '-' + domain + '-' + id);
    editor = local || {requestId:randomId(),domain:domain,id:id,metadata:metadata(v),selected:(v.assets || []).map(function (a) { return {assetId:Number(a.id),name:a.origName || a.title}; })};
    editor.allAssets = v.allAssets || v.assets || []; editor.status = v.status; editor.publishedAssetIds = v.publishedAssetIds || [];
    // Retain the version accompanying local edits, so a concurrent editor produces 409 rather than overwriting.
    if (!local) { editor.version = v.version; }
    dirty=!!editor.formDraft;files.clear(); persist(); updateForm();
    history.replaceState(null,'','upload.html?kind='+encodeURIComponent(editor.metadata.kind)+'&id='+editor.id);
    if (editor.commit) { await reconcileCommit(); updateForm(); }
  }
  async function refreshRecords() {
    var box = document.getElementById('my-resources'); if (!box) { return; } box.replaceChildren();
    if (owner === null) { box.textContent = '登录后查看自己的草稿与文件。'; return; }
    var who = owner, d = await api('/api/content/mine'); if (who !== owner) { return; }
    var list = (d.works || []).concat(d.members || [], d.resources || []);
    if (!list.length) { box.textContent = '还没有内容。'; }
    list.forEach(function (v) {
      var domain = v.domain || (v.memberId ? 'member' : v.workId || String(v.id).startsWith('w') ? 'work' : 'legacy'), id = idOf(v);
      var row = node('div', undefined, 'upload-record'); row.append(node('span', (v.title || v.name) + ' · ' + (v.status || '已发布') + ' · ' + (v.sizeText || ''), 'asset-name'));
      if (domain !== 'legacy') {
        row.append(action('编辑', function () { return loadExisting(domain, id); }), action('发布', async function () { await loadExisting(domain, id); await run(true); }));
        var link = node('a', '打开编辑页'); link.href = '?kind=' + encodeURIComponent(v.kind || (domain === 'member' ? 'member' : 'image')) + '&id=' + id; row.append(link);
      } else if (v.downloadUrl) { var dl = node('a', '下载'); dl.href = v.downloadUrl; row.append(dl); }
      row.append(action('删除', async function () {
        await api(domain === 'legacy' ? '/api/resources/' + id : endpoint({domain:domain,id:id}), 'DELETE');
        if (domain !== 'legacy') { localStorage.removeItem(key() + '-' + domain + '-' + id); }
        if (editor.id === id && editor.domain === domain) { editor = blank('image'); files.clear(); persist(); updateForm(); }
        await refreshRecords();
      })); box.append(row);
    });
  }
  async function fingerprint(file) {
    var digest = await crypto.subtle.digest('SHA-256', await new Blob([file.slice(0,65536),file.slice(Math.max(0,file.size - 65536))]).arrayBuffer());
    return [file.name,file.size,file.lastModified,Array.from(new Uint8Array(digest), function (n) { return n.toString(16).padStart(2,'0'); }).join('')].join('|');
  }
  form.elements.file.addEventListener('change', function () {
    var selected=Array.from(this.files),who=owner,target=editor;this.value='';
    selectionQueue=selectionQueue.then(async function(){
    try {
      await authReady; if (owner === null) { guestMessage(); return; }
      for (var file of selected) {
        if (!file.size || (health && health.maxUploadMb !== null && file.size > health.maxUploadMb * 1024 * 1024)) { throw new Error('文件为空或超过单文件上限：' + file.name); }
        var fp = await fingerprint(file); if (who !== owner || target !== editor) { throw new Error('编辑状态已改变，请重新选择文件'); }
        var item = editor.selected.find(function (s) { return s.fingerprint === fp; });
        if (!item) { if (editor.selected.length >= 40) { throw new Error('最多40个文件'); } item = {fingerprint:fp,requestId:randomId(),name:file.name,size:file.size,type:file.type}; editor.selected.push(item); }
        files.set(fp,file); delete item.error;dirty=true;persist();
      }
    } catch (err) { showError(err); }
    renderAssets();startUploads().catch(showError);
    });
  });
  // File transfer is independent of publishing: editing and ordering remain available.
  function startUploads(retry) {
    if(uploadPromise)return uploadPromise;
    if(retry)editor.selected.forEach(function(item){delete item.error;});
    if(!editor.selected.some(function(item){return !item.assetId&&!item.error;}))return Promise.resolve();
    var task={owner:owner,cancelled:false,xhr:null,item:null,committing:false};uploading=task;
    if(!active)result.textContent='';
    uploadPromise=(async function(){
      // Yield before cleanup can run, so uploadPromise is already assigned.
      await Promise.resolve();
      try {
        checkTask(task);editor.metadata.kind=form.elements.kind.value;persist();await ensureContainer(task,true);buttons();
        while(true){
          checkTask(task);
          var item=editor.selected.find(function(s){return !s.assetId&&!s.error;});if(!item)break;
          task.item=item;renderAssets();
          try {
            if(health.filebrowserUpload)await nativeUpload(task,item,files.get(item.fingerprint));
            else await legacyUpload(task,item,files.get(item.fingerprint));
          } catch(err) {
            if(!task.cancelled){item.error=err.message;showError(err);continue;}
          }
          // Completion can race removal, including a non-abortable finalization.
          if(task.cancelled){
            await cancelPending(task);
            if(task.removed){task.cancelled=false;task.removed=false;continue;}
            item.error='上传已停止，请重试';throw new Error('上传已停止，可以重试。');
          }
        }
      } catch(err) { showError(err); }
      finally {
        try { persist(); } catch(err) { showError(err); }
        uploading=null;uploadPromise=null;buttons();renderAssets();
        if(!active){var user=window.TX91Auth.user();if((user?user.id:null)!==owner)authChanged().catch(showError);}
      }
    })();
    buttons();renderAssets();return uploadPromise;
  }
  function checkTask(task) { if (task.cancelled || task.owner !== owner) { throw new Error('上传已取消'); } }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function report(item, loaded) {
    item.loaded=loaded;
    document.querySelectorAll('#previews progress').forEach(function(meter){if(meter.dataset.uploadId===item.requestId)meter.value=Math.min(100,loaded/item.size*100);});
    var total = editor.selected.reduce(function (sum, s) { var a = editor.allAssets.find(function (v) { return Number(v.id) === Number(s.assetId); }); return sum + (s.size || (a && a.size) || 0); }, 0);
    var done = editor.selected.reduce(function (sum, s) { var a = editor.allAssets.find(function (v) { return Number(v.id) === Number(s.assetId); }); return sum + (s.assetId ? s.size || (a && a.size) || 0 : 0); }, 0);
    progress.hidden = false; progress.value = total ? Math.min(100, (done + (item.assetId ? 0 : loaded)) / total * 100) : 0;
    progressText.textContent = editor.selected.every(function(s){return !!s.assetId;}) ? '文件上传完成' : '文件 ' + (editor.selected.indexOf(item) + 1) + '/' + editor.selected.length + ' · ' + item.name + ' ' + Math.min(100, Math.floor(loaded / item.size * 100)) + '% · 总计 ' + Math.floor(progress.value) + '%';
  }
  function xhrSend(task, method, path, body, headers, onprogress) {
    return new Promise(function (resolve, reject) {
      checkTask(task); var xhr = new XMLHttpRequest(); task.xhr = xhr; xhr.open(method,path); xhr.timeout = 180000;
      Object.keys(headers || {}).forEach(function (k) { xhr.setRequestHeader(k,headers[k]); }); xhr.upload.onprogress = onprogress;
      xhr.onload = function () { var d; try { d = JSON.parse(xhr.responseText); } catch (_) { d = {}; }
        if (xhr.status >= 200 && xhr.status < 300) { resolve(d); } else { var err = new Error(typeof d.detail === 'string' ? d.detail : '上传失败（' + xhr.status + '）'); err.status = xhr.status; reject(err); }
      };
      xhr.onerror = xhr.ontimeout = function () { reject(new Error('网络中断，进度已保存')); }; xhr.onabort = function () { reject(new Error('上传已取消')); };
      xhr.onloadend = function () { if (task.xhr === xhr) { task.xhr = null; } }; xhr.send(body);
    });
  }
  async function attach(item, rid) {
    item.assetId = Number(rid); delete item.pending; delete item.uncertain; delete item.uploadMetadata; persist();
    var v = await api(endpoint(editor)); editor.allAssets = v.allAssets || v.assets || []; if(editor.selected.includes(item))report(item,item.size||0);persist(); renderAssets();
  }
  async function nativeUpload(task,item,file) {
    if (!item.uploadMetadata) {
      item.uploadMetadata = Object.assign({}, editor.metadata, {requestId:item.requestId,name:item.name,size:item.size,targetType:editor.domain,targetId:editor.id,title:item.name.slice(0,120)});
      delete item.uploadMetadata.facts; delete item.uploadMetadata.related; delete item.uploadMetadata.body; item.pending = item.requestId; persist();
    }
    var state;
    try { state = await api('/api/uploads/' + item.pending); } catch (err) { if (err.status !== 404) { throw err; } }
    checkTask(task);
    if (!state) { state = await api('/api/uploads','POST',item.uploadMetadata); }
    if (state.id !== item.pending) { item.pending = state.id; persist(); }
    var failures = 0;
    while (state.status === 'uploading' && state.received < state.size) {
      checkTask(task); report(item,state.received); if (!file) { throw new Error('请选择同一原文件继续：' + item.name); }
      var offset = state.received, part = file.slice(offset, Math.min(file.size,offset + Math.min(state.chunkSize || 8*1024*1024,8*1024*1024)));
      try {
        state = await xhrSend(task,'PUT','/api/uploads/' + item.pending + '/chunk',part,{'Content-Type':'application/octet-stream','X-Upload-Offset':String(offset)}, function (ev) { if (ev.lengthComputable) { report(item,offset + ev.loaded / ev.total * part.size); } }); failures = 0;
      } catch (err) {
        checkTask(task); if ((err.status && err.status < 500 && ![408,409,429].includes(err.status)) || ++failures > 4) { throw err; }
        progressText.textContent = '正在恢复上传…'; await wait(1000*failures); state = await api('/api/uploads/' + item.pending); if (state.received > offset) { failures = 0; }
      }
    }
    checkTask(task);
    if (state.status === 'uploading') {
      // Complete is idempotent; never create a second task after a lost response.
      try { state = await api('/api/uploads/' + item.pending + '/complete','POST'); } catch (err) { state = await api('/api/uploads/' + item.pending); if (state.status === 'uploading') { throw err; } }
    }
    while (state.status === 'finalizing') { checkTask(task); progressText.textContent = item.name + ' · 处理中…'; await wait(1000); state = await api('/api/uploads/' + item.pending); }
    if (state.status !== 'completed' || !state.resourceId) {
      if (['cancelled','error'].includes(state.status)) { delete item.pending; delete item.uploadMetadata; item.requestId = randomId(); persist(); }
      throw new Error(state.error || '任务已结束，请重新选择原文件再上传');
    }
    await attach(item,state.resourceId);
  }
  async function legacyUpload(task,item,file) {
    // Multipart has no guaranteed retry contract: reconcile ambiguous responses, never blindly resend.
    if (item.uncertain) {
      var detail = await api(endpoint(editor)); editor.allAssets = detail.allAssets || detail.assets || [];
      var matches = editor.allAssets.filter(function (a) { return !item.uncertain.before.includes(Number(a.id)) && a.origName === item.name && Number(a.size) === item.size; });
      if (matches.length === 1) { await attach(item,matches[0].id); return; }
      throw new Error('上次上传结果待确认，请刷新后重试。');
    }
    if (!file) { throw new Error('请重新选择原文件：' + item.name); }
    var data = new FormData(); ['title','category','desc','hd','dur','badge'].forEach(function (f) { data.append(f,f === 'title' ? item.name.slice(0,120) : editor.metadata[f] || ''); });
    data.append('targetType',editor.domain); data.append('targetId',String(editor.id)); data.append('requestId',item.requestId); data.append('file',file);
    item.uncertain = {before:editor.allAssets.map(function (a) { return Number(a.id); })}; persist();
    try {
      var response = await xhrSend(task,'POST','/api/upload',data,{},function (ev) { if (ev.lengthComputable) { report(item,ev.loaded / ev.total * file.size); } });
      var rid = response.resourceId || response.id; if (!rid) { throw new Error('上传响应缺少文件ID'); } await attach(item,rid);
    } catch (err) { if (err.status && err.status < 500) { delete item.uncertain; persist(); } throw err; }
  }
  async function ensureContainer(task, staging) {
    checkTask(task); if (editor.id) { return; }
    if (!editor.creation) {
      editor.domain = editor.metadata.kind === 'member' ? 'member' : 'work';
      // A private upload container must not require a finished title or article.
      editor.creation = staging ? {requestId:editor.requestId,kind:editor.metadata.kind,title:'未命名资源',publication:form.elements.publication.value || 'direct'} : Object.assign({requestId:editor.requestId},editor.metadata);
      persist();
    }
    var v = await api(base(editor),'POST',editor.creation);
    editor.id = idOf(v); editor.version = v.version; editor.status = v.status || 'draft'; editor.allAssets = v.allAssets || v.assets || []; persist();
    history.replaceState(null,'','upload.html?kind='+encodeURIComponent(editor.metadata.kind)+'&id='+editor.id);
    checkTask(task);
  }
  function commitMatches(v,c) {
    if (Number(v.version) !== Number(c.version) + 1 || v.status !== (c.publish ? (v.kind==='game_source'?'submitted':'published') : 'draft')) { return false; }
    var m = metadata(v);
    if(c.publish&&['game_source','pmv'].includes(c.kind))c=Object.assign({},c,{category:c.publication==='direct'?'PMV专区':'游戏素材'});
    return fields.filter(function (f) { return f !== 'kind'; }).every(function (f) { return String(m[f] || '') === String(c[f] || ''); }) &&
      JSON.stringify(m.facts) === JSON.stringify(c.facts) && JSON.stringify(m.related) === JSON.stringify(c.related) &&
      JSON.stringify((v.assets || []).map(function (a) { return Number(a.id); })) === JSON.stringify(c.assetIds);
  }
  function forgetTask(){localStorage.removeItem(key());localStorage.removeItem(archiveKey(editor));localStorage.removeItem(key()+'-'+editor.domain+'-'+editor.requestId);}
  function clearPublished(){forgetTask();var kind=editor.metadata.kind;editor=blank(kind);dirty=false;files.clear();form.reset();saveState.textContent='';progress.value=0;progressText.textContent='';history.replaceState(null,'','upload.html?kind='+encodeURIComponent(kind));if(window.BroadcastChannel){var ch=new BroadcastChannel('tx91-publications');ch.postMessage('published');ch.close();}}
  function acceptCommit(v) { dirty=false;delete editor.formDraft;saveState.textContent='已保存到服务器';editor.version = v.version; editor.status = v.status; editor.publishedAssetIds = v.publishedAssetIds || []; editor.allAssets = v.allAssets || v.assets || editor.allAssets; editor.metadata = metadata(v); delete editor.commit; persist(); }
  async function reconcileCommit() {
    if (!editor.commit) { return; } var v = await api(endpoint(editor)), c = editor.commit;
    if (commitMatches(v,c)) { acceptCommit(v); return; }
    if (Number(v.version) === Number(c.version)) { var saved = await api(endpoint(editor),'PUT',c); acceptCommit(saved); return; }
    throw new Error('内容已更新或保存结果无法确认。本地修改已保留，可选择“查看最新版本”核对。');
  }
  async function cancelPending(task) {
    var item = task.item; if (!item || !item.pending) { return; }
    try { await api('/api/uploads/' + item.pending,'DELETE'); }
    catch (err) {
      if (err.status === 409) { var s = await api('/api/uploads/' + item.pending); while(s.status==='finalizing'){await wait(500);s=await api('/api/uploads/'+item.pending);} if (s.status === 'completed') { await attach(item,s.resourceId); return; } if(!['cancelled','error'].includes(s.status))throw err; }
      else if (err.status !== 404) { throw err; }
    }
    delete item.pending; delete item.uploadMetadata; item.requestId = randomId(); persist();
  }
  async function run(publish) {
    await authReady; if (active) { return; }
    if (owner === null) { guestMessage(); return; }
    if (!health) { throw new Error('服务器限制尚未就绪'); }
    if (!form.reportValidity()) { return; }
    var task = {owner:owner,cancelled:false,xhr:null,item:null,committing:false}; active = task;
    result.textContent = ''; buttons(); renderAssets();
    try {
      if (editor.commit) { task.committing = true; buttons(); await reconcileCommit(); task.saved=true;result.textContent = '已确认上次保存成功。'; return; }
      if(uploadPromise)result.textContent='正在上传，完成后自动'+(publish?'发布':'保存')+'…';
      await selectionQueue;
      await startUploads(true);
      checkTask(task);
      editor.metadata = collect(); if (!editor.metadata.title.trim()) { throw new Error('标题不能为空'); } persist();
      await ensureContainer(task);
      if (editor.allAssets.length + editor.selected.filter(function (s) { return !s.assetId && !s.pending && !s.uncertain; }).length > 40) { throw new Error('最多上传40个文件，请删除未使用的文件，或新建资源。'); }
      if(editor.selected.some(function(item){return !item.assetId;}))throw new Error('还有文件未上传完成，请重试后再'+(publish?'发布':'保存')+'。');
      checkTask(task); task.item = null;
      if (!publish && editor.status === 'published') { persist(); result.textContent = '草稿已保存，点击“保存修改”即可更新。'; return; }
      editor.commit = Object.assign({},editor.metadata,{version:editor.version,assetIds:editor.selected.map(function (s) { return Number(s.assetId); }),publish:publish}); persist();
      task.committing = true; buttons();
      try { var v = await api(endpoint(editor),'PUT',editor.commit); acceptCommit(v); }
      catch (err) {
        if (err.status && err.status < 500 && err.status !== 409) { delete editor.commit; persist(); throw err; }
        await reconcileCommit();
      }
      task.saved=true;result.textContent = publish ? (editor.metadata.kind==='game_source'?'素材已提交，可以继续上传。':'已发布，可以继续上传。') : '草稿已保存。'; progress.value = 100; progressText.textContent = '保存完成';
    } catch (err) {
      if (task.cancelled) { try { await cancelPending(task); result.textContent = '上传已停止，可以继续编辑。' + (task.item && task.item.uncertain ? ' 请稍后重试。' : ''); } catch (cleanup) { result.textContent = '暂时无法停止：' + cleanup.message + '，请重试。'; } }
      else { showError(err); }
    } finally {
      if(task.saved){if(['published','submitted'].includes(editor.status))clearPublished();else{forgetTask();}}
      active = null;
      var user = window.TX91Auth.user();
      if ((user ? user.id : null) !== owner) { authChanged().catch(showError); }
      else { updateForm(); refreshRecords().catch(showError); }
    }
  }
  form.addEventListener('submit', function (ev) { ev.preventDefault(); run(ev.submitter && ev.submitter.id === 'btn-upload').catch(showError); });
  form.elements.publication.addEventListener('change',function(){typeFields();snapshot();});
  form.elements.game_date.addEventListener('change',function(){if(!this.value)this.value=window.TX91Game.today();});
  form.addEventListener('input', function () { try { snapshot(); } catch (err) { showError(err); } });
  form.elements.kind.addEventListener('change', function () { if (!editor.id) { editor.domain = this.value === 'member' ? 'member' : 'work'; history.replaceState(null,'','upload.html?kind='+encodeURIComponent(this.value)); } form.elements.publication.value=this.value==='game_source'?'admin':'direct'; typeFields(); snapshot(); });
  document.getElementById('btn-cancel').onclick = function () { if(active&&!active.committing)active.cancelled=true;var task=uploading;if(task){task.cancelled=true;if(task.xhr)task.xhr.abort();}progressText.textContent='正在停止并确认当前任务…'; };
  document.getElementById('btn-new').onclick = function () { try { if(active)return;var kind=form.elements.kind.value;if(editor.selected.some(function(s){return s.pending||s.uncertain;}))throw new Error('请先继续上传或取消未完成任务');forgetTask();editor=blank(kind);dirty=false;files.clear();form.reset();result.textContent='';saveState.textContent='';progress.value=0;progress.hidden=true;progressText.textContent='';reloadButton.hidden=true;updateForm();history.replaceState(null,'','upload.html?kind='+encodeURIComponent(kind)); } catch (err) { showError(err); } };
  var reloadButton = action('查看最新版本', async function () {
    if (!editor.id || !confirm('放弃未保存的修改？')) { return; }
    if (editor.selected.some(function (s) { return s.pending || s.uncertain; })) { throw new Error('请先继续上传或取消未完成文件，不能丢弃任务标识。'); }
    localStorage.removeItem(archiveKey(editor)); await loadExisting(editor.domain,editor.id); reloadButton.hidden = true;
  });
  reloadButton.hidden = true; document.getElementById('editor-note').after(reloadButton);
  (window.SITE_CONFIG.categories || []).forEach(function (cat) { var o = node('option',cat); o.value = cat; form.elements.category.append(o); });
  async function authChanged() {
    ready = true; authReadyResolve(); var user = window.TX91Auth.user(), next = user ? user.id : null;
    if ((active || uploading) && next !== owner) { [active,uploading].forEach(function(task){if(task){task.cancelled=true;if(task.xhr)task.xhr.abort();}}); return; }
    if (next === owner && editor) { buttons(); refreshRecords().catch(showError); return; }
    var generation=++authEpoch;loadingEditor=true;buttons();
    owner = next; files.clear();
    if (owner === null) { form.before(result); guestMessage(false); }
    else { form.after(result); result.replaceChildren(); }
    isAdmin=false;
    var pmvOption=form.elements.kind.querySelector('[value="pmv"]');if(pmvOption)pmvOption.remove();
    form.elements.player_id.replaceChildren(new Option('选择成员',''));
    if(owner!==null){
      var access=await api('/api/permissions');if(generation!==authEpoch)return;isAdmin=!!access.admin;
      form.elements.kind.add(new Option('PMV','pmv'));
      if(isAdmin){var players=await api('/api/pmv/players');if(generation!==authEpoch)return;players.forEach(function(p){form.elements.player_id.add(new Option(p.username,String(p.id)));});}
    }
    var params = new URLSearchParams(location.search), kind = params.get('kind');
    var local = owner === null ? null : readStore(key());
    editor = local && (!kind || params.has('id') || local.metadata.kind === kind) ? local : blank(kinds.includes(kind) ? kind : 'image'); dirty=!!editor.formDraft;updateForm();
    try {
      if (owner !== null && params.has('id')) {
        var id = Number(params.get('id')); if (!Number.isSafeInteger(id) || id < 1) { throw new Error('内容ID无效'); }
        await loadExisting(kind === 'member' ? 'member' : 'work',id);
      }
      await refreshRecords();
      var choices = document.getElementById('related-choices'); choices.replaceChildren();
      if (owner !== null) { var works = await api('/api/resources'); works.forEach(function (w) {
        var label = node('label'), check = node('input'); check.type = 'checkbox'; check.checked = (editor.metadata.related || []).includes(String(w.id));
        check.onchange = function () { try { var ids = form.elements.related.value.split(/[\s,，]+/).filter(Boolean).filter(function (id) { return id !== String(w.id); }); if (check.checked) { if (ids.length >= 32) { check.checked = false; throw new Error('相关资源最多32项'); } ids.push(String(w.id)); } form.elements.related.value = ids.join('\n'); snapshot(); } catch (err) { showError(err); } };
        label.append(check, document.createTextNode(w.title)); choices.append(label);
      }); }
    } catch (err) { showError(err); }
    finally { if(generation===authEpoch){loadingEditor=false;buttons();} }
  }
  window.addEventListener('tx91-auth', authChanged);
  // Resolve asynchronous auth even if its first event preceded this script.
  window.TX91Auth.refresh();
  fetch('/api/health').then(function (r) { if (!r.ok) { throw new Error('服务器无法连接'); } return r.json(); }).then(function (d) {
    health = d; document.getElementById('upload-limit').hidden = true; if (editor) { buttons(); }
  }).catch(function (err) { var warning=document.getElementById('upload-limit'); warning.textContent = err.message; warning.hidden=false; });
  ['btn-upload','btn-draft'].forEach(function (id) { document.getElementById(id).addEventListener('click',function (ev) { if (ready && owner === null) { ev.preventDefault(); guestMessage(); } },true); });
  var statusTimer=setInterval(async function(){if(!editor||!editor.id||active||uploading||document.hidden||owner===null)return;if(!editor.allAssets.some(function(a){return a.mediaType.startsWith('video/')&&['pending','processing'].includes(a.playbackStatus);}))return;var id=editor.id,who=owner;try{var v=await api(endpoint(editor));if(editor.id!==id||owner!==who||active||uploading)return;editor.allAssets=v.allAssets||v.assets||[];persist();renderAssets();}catch(_){}},5000);
  window.addEventListener('pagehide',function(){clearInterval(statusTimer);});
  window.addEventListener('beforeunload', function (ev) { if (active||uploading||dirty||(editor&&editor.selected.some(function(s){return !s.assetId;}))) { ev.preventDefault(); ev.returnValue = ''; } });
})();

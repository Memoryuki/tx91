/* Shared original-media views. Body content is always plain text, never HTML. */
(function () {
  'use strict';
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) { node.className = cls; }
    if (text !== undefined) { node.textContent = text; }
    return node;
  }
  function url(value) {
    if (typeof value !== 'string' || !value.trim()) { return ''; }
    try {
      var parsed = new URL(value, location.href);
      // Originals and related links are served by this site; reject executable/external URLs.
      return /^https?:$/.test(parsed.protocol) && parsed.origin === location.origin ? parsed.href : '';
    } catch (_) { return ''; }
  }
  function assets(work) {
    return Array.isArray(work.assets) ? work.assets : (work.mediaUrl || work.downloadUrl ? [work] : []);
  }
  function kind(work) {
    if (['pmv','game_source'].includes(work.kind)) { return 'video'; }
    if (work.kind) { return work.kind; }
    var type = work.mediaType || '';
    return type.indexOf('image/') === 0 ? 'image' : type.indexOf('video/') === 0 ? 'video' : type.indexOf('audio/') === 0 ? 'audio' : 'file';
  }
  function photos(work) { return assets(work).filter(function (a) { return (a.mediaType || '').indexOf('image/') === 0 && url(a.mediaUrl); }); }
  function label(work) {
    var names = {image: '图片', video: '视频', article: '图文报道', file: '文件', audio: '音频', member: '成员风采'};
    return (names[kind(work)] || '资料') + ' · ' + assets(work).length + ' 个文件';
  }
  function recordView(work) {
    var key=work.domain==='member'?'m'+(work.memberId||work.id):String(work.id).startsWith('w')?String(work.id):'r'+work.id;
    if(work.status&&work.status!=='published')return;
    var bytes=new Uint8Array(16);crypto.getRandomValues(bytes);
    fetch('/api/views/'+key,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({event:Array.from(bytes,function(n){return n.toString(16).padStart(2,'0');}).join('')})}).then(function(r){return r.ok?r.json():null;}).then(function(d){if(!d)return;work.views=d.views;document.querySelectorAll('.vcard').forEach(function(card){if(card.dataset.id===String(work.id)){var v=card.querySelector('.vviews');if(v)v.textContent='播放量：'+d.views;}});}).catch(function(){});
  }
  function renderBody(host, body, list, appendUnreferenced) {
    host.replaceChildren();
    host.classList.add('content-body');
    list = list || [];
    var used = {};
    var paragraph = [];
    function flush() {
      if (paragraph.length) { host.appendChild(el('p', '', paragraph.join('\n'))); paragraph = []; }
    }
    function image(index) {
      var asset = list[index];
      if (!asset || (asset.mediaType || '').indexOf('image/') !== 0 || !url(asset.mediaUrl)) { return false; }
      var figure = el('figure');
      var img = el('img', 'content-photo');
      img.src = url(asset.mediaUrl); img.alt = asset.title || asset.origName || '图片 ' + (index + 1); img.loading = 'lazy';
      figure.appendChild(img); figure.appendChild(el('figcaption', '', img.alt));
      host.appendChild(figure); used[index] = true; return true;
    }
    String(body || '').split(/\r?\n/).forEach(function (line) {
      var heading = /^(#{1,6})\s+(.+)$/.exec(line);
      var marker = /^\s*\[\[图片(\d+)\]\]\s*$/.exec(line);
      if (heading) { flush(); host.appendChild(el('h' + Math.min(6, heading[1].length + 1), '', heading[2])); }
      else if (marker) { flush(); if (!image(Number(marker[1]) - 1)) { host.appendChild(el('p', '', line)); } }
      else if (!line.trim()) { flush(); }
      else { paragraph.push(line); }
    });
    flush();
    if (appendUnreferenced !== false) { list.forEach(function (_, i) { if (!used[i]) { image(i); } }); }
  }
  function button(text, action) {
    var node = el('button', 'btn-gray content-button', text); node.type = 'button'; node.addEventListener('click', action); return node;
  }
  function memberCard(member) {
    var card = el('a', 'member-card');
    card.href = 'members.html?id=' + encodeURIComponent(member.memberId || member.id);
    var image = photos(member)[0];
    if (image && (member.thumbnailUrl || image.thumbnailUrl)) { var img = el('img', 'member-avatar'); img.src = url(member.thumbnailUrl || image.thumbnailUrl); img.alt = ''; img.loading = 'lazy'; card.appendChild(img); }
    else { card.appendChild(el('div', 'member-avatar', (member.name || member.title || '?').charAt(0))); }
    card.appendChild(el('div', 'member-name', member.name || member.title || '神秘人'));
    card.appendChild(el('div', 'member-title', member.role || '组员'));
    card.appendChild(el('div', 'member-motto', member.motto || member.desc || ''));
    return card;
  }
  // Gallery and playlist share navigation only: image works never create a video.
  function viewer(host, work, onTrack) {
    var type = kind(work), list = assets(work), index = 0, media = null, closed = false;
    if (type === 'image' || type === 'member') { list = photos(work); }
    else if (type === 'video' || type === 'audio') { list = list.filter(function (a) { return (a.mediaType || '').indexOf(type + '/') === 0 && url(a.mediaUrl); }); }
    if (type === 'file' && list.length && list.every(function (a) { return (a.mediaType || '').startsWith('audio/'); })) { type = 'audio'; }
    var positions = {}, generation = 0, previewTimer = null, previewRequest = null;
    var root = el('div', 'content-view content-' + type);
    host.appendChild(root);
    var stage = el('div', 'content-stage'); root.appendChild(stage);
    var status = el('p', 'content-status'); status.setAttribute('role', 'status'); root.appendChild(status);
    var notice = el('p', 'content-notice'); notice.setAttribute('role', 'status'); root.appendChild(notice);
    var controls = el('div', 'content-controls'); root.appendChild(controls);
    var prev = button('◀ 上一个', function () { show(index - 1, type !== 'image' && type !== 'member'); });
    var next = button('下一个 ▶', function () { show(index + 1, type !== 'image' && type !== 'member'); });
    controls.append(prev, next);
    var tracks = el('div', type === 'image' || type === 'member' ? 'content-thumbnails' : 'content-playlist'); root.appendChild(tracks);
    function stop() {
      generation++;
      if (previewTimer) { clearTimeout(previewTimer); previewTimer = null; }
      if (previewRequest) { previewRequest.abort(); previewRequest = null; }
      if (media && media.pause) {
        positions[index] = media.ended ? 0 : (media.currentTime || 0);
        media.pause(); media.srcObject = null; media.preload = 'none'; media.removeAttribute('src'); media.removeAttribute('poster'); media.replaceChildren(); media.load();
      }
      if (media) { media.remove(); }
      stage.replaceChildren(); media = null;
    }
    function show(target, autoplay) {
      if (closed || target < 0 || target >= list.length) { return; }
      stop(); index = target;
      var asset = list[index], token = generation;
      var tag = (asset.mediaType || '').startsWith('image/') ? 'img' : (asset.mediaType || '').startsWith('video/') ? 'video' : (asset.mediaType || '').startsWith('audio/') ? 'audio' : '';
      notice.textContent = '';
      status.textContent = (index + 1) + ' / ' + list.length + ' · ' + (asset.title || asset.origName || work.title || '文件');
      prev.disabled = index === 0; next.disabled = index === list.length - 1;
      Array.from(tracks.children).forEach(function (node, i) { node.setAttribute('aria-current', i === index ? 'true' : 'false'); });
      if (onTrack) { onTrack(asset); }
      if (!tag || !url(asset.mediaUrl)) { notice.textContent = '此文件无法在线预览，请下载文件。'; return; }
      var poster = asset.thumbnailUrl || work.thumbnailUrl || work.posterUrl;
      function mount(source) {
        if (closed || token !== generation) { return; }
        stage.replaceChildren(); notice.textContent = ''; media = el(tag, 'real-media');
        if (tag === 'img') { media.alt = asset.title || work.title || '图片'; }
        else {
          media.controls = true; media.preload = 'auto'; media.autoplay = !!autoplay; media.setAttribute('playsinline', '');
          media.addEventListener('loadedmetadata', function () { if (token === generation && positions[index]) { media.currentTime = Math.min(positions[index], media.duration || positions[index]); } });
          media.addEventListener('ended', function () { if (token !== generation) { return; } positions[index] = 0; if (index + 1 < list.length) { show(index + 1, true); } else { notice.textContent = '播放列表已结束。'; } });
        }
        media.addEventListener('error', function () { if (token === generation) { notice.textContent = '播放失败，请下载查看。'; } });
        if (tag === 'video' && poster && url(poster)) { media.poster = url(poster); }
        media.src = url(source); stage.appendChild(media);
        if (autoplay && media.play) {
          var promise = media.play();
          if (promise && promise.catch) { promise.catch(function () { if (token === generation && !closed) { notice.textContent = '请点击播放按钮。'; } }); }
        }
      }
      if (tag !== 'video') { mount(asset.mediaUrl); return; }
      // Never silently stream a large original while a preview is pending or failed.
      if (asset.playbackStatus === 'ready' && url(asset.playbackUrl)) { mount(asset.playbackUrl); return; }
      if (poster && url(poster)) { var placeholder = el('img', 'real-media'); placeholder.src = url(poster); placeholder.alt = ''; stage.appendChild(placeholder); }
      var polls = 0;
      async function checkPreview() {
        if (closed || token !== generation) { return; }
        notice.textContent = '视频处理中…';
        var controller = new AbortController(); previewRequest = controller;
        try {
          var response = await fetch(url(asset.previewStatusUrl || '/api/previews/' + encodeURIComponent(asset.id)), {credentials:'same-origin',signal:controller.signal});
          if (!response.ok) { throw new Error('视频暂时无法加载'); }
          var state = await response.json();
          if (closed || token !== generation) { return; }
          if (state.playbackStatus === 'ready' && url(state.playbackUrl)) { Object.assign(asset,state); mount(state.playbackUrl); return; }
          if (state.playbackStatus === 'error') { notice.textContent = '视频处理失败，可下载原视频。'; return; }
          previewTimer = setTimeout(checkPreview, ++polls < 10 ? 2000 : 10000);
        } catch (err) {
          if (closed || token !== generation || err.name === 'AbortError') { return; }
          notice.replaceChildren(document.createTextNode('视频暂时无法加载。'), button('重试', checkPreview));
        } finally { if (previewRequest === controller) { previewRequest = null; } }
      }
      checkPreview();
    }
    list.forEach(function (asset, i) {
      var item = button((i + 1) + ' · ' + (asset.title || asset.origName || '文件'), function () { show(i, type === 'video' || type === 'audio'); });
      if ((type === 'image' || type === 'member') && asset.thumbnailUrl) { var thumb = el('img'); thumb.src = url(asset.thumbnailUrl); thumb.alt = '图片 ' + (i + 1); thumb.loading = 'lazy'; item.replaceChildren(thumb); item.setAttribute('aria-label', '查看图片 ' + (i + 1)); }
      tracks.appendChild(item);
    });
    var start = null;
    stage.addEventListener('touchstart', function (e) { if ((type === 'image' || type === 'member') && e.touches.length === 1) { start = {x: e.touches[0].clientX, y: e.touches[0].clientY}; } }, {passive: true});
    stage.addEventListener('touchend', function (e) { if (!start || !e.changedTouches.length) { return; } var dx = e.changedTouches[0].clientX - start.x, dy = e.changedTouches[0].clientY - start.y; start = null; if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) { show(index + (dx < 0 ? 1 : -1), false); } }, {passive: true});
    if (list.length === 1) { controls.hidden = true; tracks.hidden = true; }
    if (list.length) { show(0, type === 'video' || type === 'audio'); }
    else { controls.hidden = true; notice.textContent = '暂无可预览文件。'; if (onTrack) { onTrack(null); } }
    return {
      key: function (key) { if (type !== 'image' && type !== 'member') { return false; } if (key === 'ArrowLeft') { show(index - 1, false); return true; } if (key === 'ArrowRight') { show(index + 1, false); return true; } return false; },
      close: function () { closed = true; stop(); positions = {}; root.replaceChildren(); root.remove(); }
    };
  }
  window.TX91Content = {recordView:recordView, element: el, safeURL: url, assets: assets, photos: photos, kind: kind, label: label, renderBody: renderBody, viewer: viewer, memberCard: memberCard};
})();

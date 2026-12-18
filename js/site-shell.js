/* Shared account bar, preferences and typography for every full page. */
(function () {
  'use strict';
  var root = document.documentElement;
  var sizes = {small:14, mid:16, big:20};
  function read(key) { try { return localStorage.getItem(key); } catch (_) { return null; } }
  function save(key, value) { try { localStorage.setItem(key, value); } catch (_) {} }
  var existing = document.querySelector('.toplogin');
  var bar = document.createElement('div');
  bar.className = 'toplogin site-topbar';
  // Keep the original profile navigation account slot; IDs stay unique.
  var accountId = document.querySelector('.page-nav #account-status') ? 'top-account-status' : 'account-status';
  bar.innerHTML = '<div class="tl-left"><span id="' + accountId + '" data-account-status>账号检测中…</span>' +
    '<button type="button" class="btn-sm login-btn" data-auth="login">登录</button>' +
    '<button type="button" class="btn-sm login-btn" data-auth="register">注册</button>' +
    '<a href="/admin.html" id="admin-link" hidden>管理后台</a></div>' +
    '<div class="tl-right"><span>今日：<span id="today"></span></span>' +
    '<span>今日更新：<span class="green bold" id="today-update">—</span> 部</span>' +
    '<span>资源线路：<span id="backend-status">检测中…</span></span>' +
    '<span>在线人数：<span class="green" id="online">—</span> 人</span>' +
    '<span class="font-controls" aria-label="字体大小">字体：' +
    '<button type="button" class="fs-link" data-size="big" aria-pressed="false">大</button>' +
    '<button type="button" class="fs-link" data-size="mid" aria-pressed="false">中</button>' +
    '<button type="button" class="fs-link" data-size="small" aria-pressed="false">小</button>' +
    '<label><input type="checkbox" id="fx-off"> 关闭特效</label></span></div>';
  if (existing) existing.replaceWith(bar);
  else (document.querySelector('.wrap, .wiki-wrap') || document.body).prepend(bar);

  /* Legacy styles contain fixed px font sizes, including font shorthands.
     Normalize only typography to rem, preserving layout dimensions and the
     cascade/media queries. Inherited/em sizes then scale exactly once from the
     root. CSSOM also covers pseudo-elements, SVG text and future local sheets. */
  function relativeSize(style) {
    var value = style.fontSize;
    if (!value || !/\d(?:\.\d+)?px\b/.test(value)) return;
    style.setProperty('font-size', value.replace(/(\d+(?:\.\d+)?)px\b/g, function (_, n) {
      return (Number(n) / 16) + 'rem';
    }), style.getPropertyPriority('font-size'));
  }
  function convertRules(rules) {
    Array.from(rules || []).forEach(function (rule) {
      if (rule.style) relativeSize(rule.style);
      if (rule.cssRules) convertRules(rule.cssRules);
    });
  }
  function convertSheets() {
    Array.from(document.styleSheets).forEach(function (sheet) {
      try { convertRules(sheet.cssRules); } catch (_) { /* Cross-origin styles cannot be inspected. */ }
    });
  }
  function convertInline(node) {
    if (node.nodeType !== 1) return;
    if (node !== root && node.style) relativeSize(node.style);
    node.querySelectorAll('[style]').forEach(function (el) { relativeSize(el.style); });
  }
  convertSheets();
  convertInline(document.body);
  new MutationObserver(function (records) {
    var sheetsChanged = false;
    records.forEach(function (record) {
      if (record.type === 'attributes') {
        if (record.target !== root) relativeSize(record.target.style);
      } else {
        record.addedNodes.forEach(function (node) {
          convertInline(node);
          if (node.nodeType === 1 && (node.matches('style,link') || node.querySelector('style,link'))) sheetsChanged = true;
        });
        if (record.target.nodeName === 'STYLE') sheetsChanged = true;
      }
    });
    if (sheetsChanged) convertSheets();
  }).observe(root, {subtree:true, childList:true, attributes:true, attributeFilter:['style'], characterData:true});
  document.addEventListener('load', function (event) {
    if (event.target.matches && event.target.matches('link[rel=stylesheet]')) convertSheets();
  }, true);

  function setFontSize(size, persist) {
    if (!Object.hasOwn(sizes, size)) size = 'mid';
    root.style.fontSize = sizes[size] + 'px';
    document.body.classList.remove('fs-big', 'fs-small');
    bar.querySelectorAll('.fs-link').forEach(function (button) {
      var selected = button.dataset.size === size;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    if (persist) save('tx91-fontsize', size);
    document.dispatchEvent(new Event('tx91:typography'));
  }
  function setEffects(off, persist) {
    document.body.classList.toggle('fx-off', off);
    document.getElementById('fx-off').checked = off;
    if (persist) save('tx91-fx-off', off ? '1' : '0');
  }
  bar.querySelectorAll('.fs-link').forEach(function (button) {
    button.onclick = function () { setFontSize(button.dataset.size, true); };
  });
  document.getElementById('fx-off').onchange = function (event) { setEffects(event.target.checked, true); };
  setFontSize(read('tx91-fontsize'), false);
  setEffects(read('tx91-fx-off') === '1', false);
  window.addEventListener('storage', function (event) {
    if (event.key === 'tx91-fontsize' || event.key === null) setFontSize(read('tx91-fontsize'), false);
    if (event.key === 'tx91-fx-off' || event.key === null) setEffects(read('tx91-fx-off') === '1', false);
  });
  var now = new Date();
  document.getElementById('today').textContent = (now.getMonth()+1)+'月'+now.getDate()+'日 星期'+'日一二三四五六'[now.getDay()];
  var permissionEpoch = 0;
  window.addEventListener('tx91-auth', async function (event) {
    var epoch = ++permissionEpoch, link = document.getElementById('admin-link');
    link.hidden = true;
    if (!event.detail) return;
    try {
      var response = await fetch('/api/permissions');
      if (!response.ok) return;
      var access = await response.json();
      if (epoch === permissionEpoch) link.hidden = !access.admin;
    } catch (_) { /* Keep admin hidden if permissions cannot be checked. */ }
  });
  // The homepage already refreshes these counters. Other pages use read-only
  // requests; merely displaying the shared bar does not record another visit.
  if (!document.body.classList.contains('home-page')) {
    var refreshing = false;
    async function refresh() {
      if (document.hidden || refreshing) return;
      refreshing = true;
      try {
        var results = await Promise.all([fetch('/api/stats'), fetch('/api/catalog?page=1')]);
        if (results.some(function (r) { return !r.ok; })) throw new Error('unavailable');
        var stats = await results[0].json(), catalog = await results[1].json();
        document.getElementById('online').textContent = stats.online ?? '—';
        document.getElementById('today-update').textContent = catalog.today ?? '—';
        document.getElementById('backend-status').textContent = '线路正常';
        document.getElementById('backend-status').className = 'green';
      } catch (_) {
        document.getElementById('backend-status').textContent = '暂时无法连接';
        document.getElementById('backend-status').className = 'red';
      } finally { refreshing = false; }
    }
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    setInterval(refresh, 30000);
  }
  window.TX91Shell = {setFontSize:function (size) { setFontSize(size, true); }};
})();

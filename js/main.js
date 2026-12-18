/* ============================================================
   糖心91资源站 —— 渲染与交互逻辑
   读取 js/data.js 的 SITE_CONFIG，生成全部内容并挂载交互。
   ============================================================ */

(function () {
  "use strict";

  /* ---------- 配置与兜底 ---------- */
  var C = window.SITE_CONFIG || {};
  C.name = C.name || "糖心91资源站";
  C.slogan = C.slogan || "高清无码 · 每日更新 · 永久免费";
  C.topTip = C.topTip || "";
  C.latestUrl = C.latestUrl || "www.xz888.xyz";
  C.categories = (C.categories && C.categories.length) ? C.categories : ["高清无码"];
  C.resources = []; // Only real backend resources are shown.
  C.notices = C.notices || [];
  C.members = []; // Persisted member wiki entries only.
  var Content = window.TX91Content;
  C.links = C.links || [];
  C.announcement = C.announcement || [];
  C.ads = C.ads || {};
  C.leaveUrl = C.leaveUrl || "https://www.bilibili.com";
  C.onlineBase = C.onlineBase || 1386;
  C.startDate = C.startDate || "2025-01-01";
  var ADS = C.ads;
  /* 兼容旧配置：单个 popup 也包装成队列 */
  ADS.popups = ADS.popups || (ADS.popup ? [ADS.popup] : []);

  /* 后端接入（apiBase 留空 = 纯静态模式） */
  var API = window.location.origin;
  var backendOnline = false;
  var backendResources = null;
  var backendStats = null;

  function $(s) { return document.querySelector(s); }
  function $$(s) { return Array.prototype.slice.call(document.querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }
  function store(key, val) {
    try { if (val === null) { localStorage.removeItem(key); } else { localStorage.setItem(key, val); } }
    catch (e) { /* 隐私模式等：静默降级 */ }
  }
  function load(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function sstore(key, val) {
    try { if (val === null) { sessionStorage.removeItem(key); } else { sessionStorage.setItem(key, val); } }
    catch (e) { /* ignore */ }
  }
  function sload(key) {
    try { return sessionStorage.getItem(key); } catch (e) { return null; }
  }
  function pad(n, len) {
    var s = String(n);
    while (s.length < len) { s = "0" + s; }
    return s;
  }
  function num(n) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  /* ---------- 通用弹窗 ---------- */
  var genericModal = $("#generic-modal");
  function showModal(title, body) {
    $("#generic-modal-title").innerHTML = title;
    $("#generic-modal-body").innerHTML = body;
    genericModal.hidden = false;
  }
  function hideModal() { genericModal.hidden = true; }
  $("#generic-modal-close").addEventListener("click", hideModal);
  genericModal.addEventListener("click", function (e) { if (e.target === genericModal) hideModal(); });

  var AD_MODAL_TITLE = "广 告 位 招 租";
  var AD_MODAL_BODY = "本广告位长期招租！<br>页面所有广告均为虚构恶搞玩梗，<br>不涉及任何真实博彩或成人内容。<br>如需真的投放，请联系站长洽谈（真的）。";
  function showAdModal() { showModal(AD_MODAL_TITLE, AD_MODAL_BODY); }

  /* 广告在当前页面悬浮；手机浏览器的 window.open 会切换到独立标签。 */
  var adModal = $("#ad-modal");
  var adReturnFocus = null;
  var adScroll = null;
  function openAdWindow() {
    if (!adModal.hidden) { return; }
    adReturnFocus = document.activeElement;
    adScroll = {x: window.scrollX, y: window.scrollY};
    var frames = (ADS.popup && ADS.popup.frames) || [
      {text: "首存送彩金", emoji: "🎰"}, {text: "美女荷官 在线发牌", emoji: "💃"},
      {text: "提现秒到账", emoji: "💰"}, {text: "立即领取 88 元", emoji: "🎁"}
    ];
    $("#ad-modal-frames").innerHTML = gifFrames(frames);
    adModal.hidden = false;
    $("#ad-modal-close").focus({preventScroll: true});
  }
  function closeAdWindow() {
    adModal.hidden = true;
    if (adReturnFocus && adReturnFocus.isConnected) { adReturnFocus.focus({preventScroll: true}); }
    if (adScroll) { window.scrollTo(adScroll.x, adScroll.y); }
  }
  $("#ad-modal-close").addEventListener("click", closeAdWindow);
  adModal.addEventListener("click", function (e) { if (e.target === adModal) { closeAdWindow(); } });
  document.addEventListener("keydown", function (e) {
    if (adModal.hidden) { return; }
    if (e.key === "Escape") { e.preventDefault(); closeAdWindow(); }
    else if (e.key === "Tab") { e.preventDefault(); $("#ad-modal-close").focus({preventScroll: true}); }
  });

  /* ---------- 基础信息 ---------- */
  var now = new Date();
  var WEEK = ["日", "一", "二", "三", "四", "五", "六"];
  var todayStr = now.getFullYear() + "-" + pad(now.getMonth() + 1, 2) + "-" + pad(now.getDate(), 2);
  document.title = C.name + " - " + C.slogan;
  $("#site-name").textContent = C.name;
  $("#site-slogan").innerHTML = esc(C.slogan) + ' <span class="blink red">★</span>';
  $("#top-tip").textContent = C.topTip;
  $("#latest-url").textContent = C.latestUrl;
  $("#footer-site-name").textContent = C.name;
  $("#year").textContent = now.getFullYear();
  $("#today").textContent = (now.getMonth() + 1) + "月" + now.getDate() + "日 星期" + WEEK[now.getDay()];
  var online = 0;
  $("#online").textContent = num(online);
  function updateTodayCount() {
    var n = C.resources.filter(function (r) { return String(r.date || "") === todayStr; }).length;
    $("#today-update").textContent = n;
    return n;
  }

  /* ---------- 跑马灯公告 ---------- */
  var marqueeText = C.announcement.length
    ? C.announcement.join(" ★ ")
    : "欢迎光临本站！请在 js/data.js 的 announcement 里填写公告内容。";
  var marqueeUnit = marqueeText + "　★　";
  $("#marquee-text").innerHTML = esc(marqueeUnit) + esc(marqueeUnit);

  /* ---------- GIF 帧构造 ---------- */
  function gifFrames(frames) {
    return (frames || []).map(function (f) {
      return '<div class="gif-frame"><span class="gif-emoji">' + esc(f.emoji || "") +
        '</span><span class="gif-text">' + esc(f.text || "") + "</span></div>";
    }).join("");
  }

  /* ---------- 顶部文字小广告 ---------- */
  function renderTopAds() {
    var list = ADS.topBar || [];
    var box = $("#topads");
    if (!list.length) { box.innerHTML = ""; return; }
    box.innerHTML = list.map(function (ad) {
      var t = esc(ad.text || "");
      var inner = ad.roll
        ? '<span class="topad-roll">' + t + "　　" + t + "</span>"
        : '<span class="flash-color">' + t + "</span>";
      return '<div class="topad"><span class="ad-dot">[广告]</span><span class="topad-viewport">' + inner + "</span></div>";
    }).join("");
    $$(".topad").forEach(function (el) {
      el.addEventListener("click", openAdWindow);
    });
  }

  /* ---------- 各广告位 ---------- */
  function vertAd(item) {
    var text = typeof item === "string" ? item : (item.text || "");
    var img = (item && typeof item === "object") ? (item.img || "") : "";
    var imgCls = img ? " vert-img" : "";
    var imgStyle = img ? ' style="background-image:url(' + esc(img) + ')"' : "";
    return '<div class="ad-box vert' + imgCls + '"' + imgStyle + '><span class="ad-tag">广告</span><div class="ad-text">' + esc(text) + "</div></div>";
  }
  function midBannerHTML() {
    return '<div class="ad-box midbanner"><span class="ad-tag">广告</span>' +
      '<div class="ad-text blink">' + esc(ADS.midBanner || "★ 澳门新葡京娱乐城 首存送彩金 美女荷官 点击进入 ★") + "</div></div>";
  }
  function renderAds() {
    /* 站标右侧两条小广告：有图用图 + 文字压图，无图回退纯文字 */
    var headAd = $("#head-ad");
    if (ADS.headAdImg) {
      headAd.innerHTML = '<span class="ad-tag">广告</span><img class="ad-img-fill" src="' + esc(ADS.headAdImg) + '" alt="">' +
        '<div class="ad-text ad-overlay">' + esc(ADS.headAd || "澳门新葡京娱乐城") + "</div>";
    } else {
      $("#head-ad-text").textContent = ADS.headAd || "澳门新葡京娱乐城";
    }
    var headAd2 = $("#head-ad-2");
    if (ADS.headAd2Img) {
      headAd2.innerHTML = '<span class="ad-tag">广告</span><img class="ad-img-fill" src="' + esc(ADS.headAd2Img) + '" alt="">' +
        '<div class="ad-text ad-overlay">' + esc(ADS.headAd2 || "棋牌 · 捕鱼 · 彩票 · 电子游艺") + "</div>";
    } else {
      headAd2.querySelector(".ad-text").textContent = ADS.headAd2 || "棋牌 · 捕鱼 · 彩票 · 电子游艺";
    }

    /* 大通栏：优先真实广告图（文字压图），无图回退 GIF 帧循环 */
    var banner = $("#ad-banner");
    if (ADS.bannerImg) {
      var bannerText = (ADS.bannerFrames && ADS.bannerFrames[0]) ? ADS.bannerFrames[0].text : "澳门新葡京娱乐城 首存送彩金";
      banner.innerHTML = '<span class="ad-tag">广告</span><img class="ad-img-fill" src="' + esc(ADS.bannerImg) + '" alt="">' +
        '<div class="ad-text-overlay"><span class="overlay-title">' + esc(bannerText) + "</span></div>";
    } else {
      banner.innerHTML = '<span class="ad-tag">广告</span>' +
        gifFrames(ADS.bannerFrames || [{ text: "澳门新葡京娱乐城 首存送彩金", emoji: "🎰" }]);
    }
    banner.addEventListener("click", openAdWindow);

    var left = (ADS.leftColumn || []).map(vertAd).join("");
    $("#left-ads").innerHTML = left + '<div class="ad-box vert rent"><div class="ad-text">广告位招租<br>联系站长</div></div>';
    var right = (ADS.rightColumn || []).map(vertAd).join("");
    var rightBox = $("#right-ads");
    if (rightBox) {
      rightBox.innerHTML = right + '<div class="ad-box vert rent"><div class="ad-text">广告位招租<br>联系站长</div></div>';
    }

    $("#couplet-l-text").textContent = ADS.coupletL || "真人视讯";
    $("#couplet-r-text").textContent = ADS.coupletR || "美女荷官";
    var coupletL = $("#couplet-l");
    if (ADS.coupletLImg) {
      coupletL.classList.add("couplet-img");
      coupletL.style.backgroundImage = "url(" + ADS.coupletLImg + ")";
    }
    var coupletR = $("#couplet-r");
    if (ADS.coupletRImg) {
      coupletR.classList.add("couplet-img");
      coupletR.style.backgroundImage = "url(" + ADS.coupletRImg + ")";
    }
    $("#float-title").textContent = ADS.floatTitle || "澳门新葡京";
    $("#float-text").textContent = ADS.floatText || "首存送彩金";
    $("#float-btn").textContent = ADS.floatBtn || "立即领取 88 元";

    /* 漂浮广告图（有则显示，无则隐藏占位） */
    var floatImg = $("#float-img");
    if (floatImg) {
      if (ADS.floatImg) {
        floatImg.src = ADS.floatImg;
        floatImg.hidden = false;
      } else {
        floatImg.hidden = true;
      }
    }

    /* 页面内所有 .ad-box 点击 → 弹广告页（"招租"空位除外） */
    $$(".ad-box").forEach(function (el) {
      if (el.classList.contains("rent")) {
        el.addEventListener("click", showAdModal);
      } else {
        el.addEventListener("click", openAdWindow);
      }
    });
  }

  /* ---------- 客服区 ---------- */
  function renderService() {
    var s = ADS.service || {};
    var lines = s.lines || [];
    if (!lines.length) {
      $("#service-lines").innerHTML = '<div class="service-line" style="color:#888">请在 js/data.js 的 ads.service 里填写客服信息</div>';
      return;
    }
    $("#service-lines").innerHTML = lines.map(function (line) {
      var t = esc(line);
      t = t.replace(/(QQ[：:]\s*\d+)/g, '<span class="qq">$1</span>');
      t = t.replace(/(微信[：:]\s*[A-Za-z0-9_-]+)/g, '<span class="wx">$1</span>');
      return '<div class="service-line">' + t + "</div>";
    }).join("");
  }

  /* ---------- 网站统计 ---------- */
  function renderStats() {
    if (backendStats) {
      /* 后端在线：使用真实统计 */
      $("#stat-total").textContent = num(backendStats.total) + " 次";
      $("#stat-today").textContent = num(backendStats.today) + " 次";
      $("#stat-online").textContent = num(backendStats.online) + " 人";
      $("#online").textContent = num(backendStats.online);
    } else {
      $("#stat-total").textContent = "—";
      $("#stat-today").textContent = "—";
      $("#stat-online").textContent = "—";
    }

    var dates = C.resources.map(function (r) { return String(r.date || ""); }).filter(Boolean).sort();
    var lastUpdate = dates.length ? dates[dates.length - 1] : "暂无";

    $('#stat-res').textContent=(catalogue&&catalogue.siteTotal!==undefined?catalogue.siteTotal:C.resources.length)+' 部';
    var todayCount=catalogue&&catalogue.today!==undefined?catalogue.today:updateTodayCount();
    $('#stat-update').textContent=todayCount+' 部';$('#today-update').textContent=todayCount;
    $('#stat-updated').textContent=catalogue&&catalogue.latestDate||lastUpdate;
  }

  /* ---------- 假链接 / 登录按钮 ---------- */
  function fakeLinkModal(what) {
    showModal("🚧 页面维护中", "「" + esc(what) + "」板块正在火速开发中，敬请期待！<br>请联系管理员开发。");
  }
  $$(".fake-link").forEach(function (el) {
    if(el.closest('a[href]') && !['','#'].includes(el.closest('a[href]').getAttribute('href')))return;
    el.addEventListener("click", function () { fakeLinkModal(el.textContent.trim()); });
  });
  /* Account controls are managed by js/auth.js. */

  /* ---------- 导航（分区动态生成） ---------- */
  function renderNav() {
    var nav = $("#main-nav");
    var html = '<a href="#home" class="nav-item active">首页</a><span class="nav-sep">|</span>';
    html += '<a href="#sec-latest" class="nav-item">最新上传</a><span class="new-tag">HOT</span><span class="nav-sep">|</span>';
    C.categories.filter(function (cat) { return cat !== '图文报道' && cat !== '成员风采' && cat !== 'PMV专区'; }).forEach(function (cat) {
      html += '<a href="#sec-' + esc(cat) + '" class="nav-item">' + esc(cat) + '</a><span class="nav-sep">|</span>';
    });
    html += '<a href="/?category=PMV%E4%B8%93%E5%8C%BA#sections" class="nav-item" data-pmv="true">PMV专区</a><span class="nav-sep">|</span>';
    html += '<a href="#sec-articles" class="nav-item">图文报道</a><span class="nav-sep">|</span>';
    html += '<a href="members.html" class="nav-item">成员风采</a><span class="nav-sep">|</span>'; 
    html += '<a href="#notices" class="nav-item">公告中心</a><span class="nav-sep">|</span>'; 
    html += '<a href="#links" class="nav-item">友情链接</a>';
    nav.innerHTML = html;
    nav.onclick = function (e) {
      var item = e.target.closest('.nav-item'); if (!item) return;
      var href=item.getAttribute('href');
      if(item.dataset.pmv||href==='#home'||href==='#sec-latest'||href==='#sec-articles'||C.categories.some(function(cat){return href==='#sec-'+cat;})) {
        e.preventDefault(); catalogCategory.value=item.dataset.pmv?'PMV专区':C.categories.find(function(cat){return href==='#sec-'+cat;})||'';
        catalogKind.value=href==='#sec-articles'?'article':''; syncCatalogFilters(true); loadCatalog(1).catch(catalogError); $('#sections').scrollIntoView({block:'start'});
      }
      $$('#main-nav .nav-item').forEach(function(n){n.classList.remove('active');});item.classList.add('active');
    };
  }

  /* ---------- 资源数据工具 ---------- */
  var TAGS = { "new": ["t-new", "NEW"], "hot": ["t-hot", "HOT"], "rec": ["t-rec", "推荐"], "urgent": ["t-urgent", "加急"] };
  var currentQuery = "";

  function byDateDesc(a, b) {
    return String(b.date || "").localeCompare(String(a.date || ""));
  }
  function findRes(id) {
    return C.resources.filter(function (r) { return String(r.id) === String(id); })[0];
  }
  function matches(r) {
    if (!currentQuery) { return true; }
    var hay = (r.title + " " + (r.desc || "") + " " + (r.category || "")).toLowerCase();
    return hay.indexOf(currentQuery) !== -1;
  }
  var sidebarResources = null, selectedRecommendation = null, sidebarLoadError = false;
  // Fetch the public catalogue, not just the currently filtered page. Pick once
  // per document so polling, pagination and resizing never change the link.
  async function loadSidebarResources() {
    var items = [], page = 1, data;
    do {
      var response = await fetch(API + '/api/catalog?page=' + page);
      if (!response.ok) throw new Error('sidebar');
      data = await response.json();
      items = items.concat(data.items);
      page++;
    } while (data.items.length && (page - 1) * data.pageSize < data.total);
    sidebarResources = items.filter(function (r, i, all) {
      return all.findIndex(function (other) { return other.id === r.id; }) === i;
    });
    selectedRecommendation = sidebarResources[Math.floor(Math.random() * sidebarResources.length)] || null;
    renderSidebar();
  }
  function starsStr(n) {
    var k = Math.max(0, Math.min(5, parseInt(n, 10) || 0));
    var s = "";
    for (var i = 0; i < 5; i++) { s += i < k ? "★" : "☆"; }
    return s;
  }
  function openResource(id) {
    var res = findRes(id);
    if (!res) { return; }
    if (res.url) {
      window.open(res.url, "_blank");
    } else {
      showModal("⚠ 资源筹备中", "《" + esc(res.title) + "》还在整理中，<br>请私聊组长获取。");
    }
  }

  /* ---------- 缩略图卡片 ---------- */
  function buildCard(r) {
    var type=Content.kind(r),count=Content.assets(r).length,seconds=Math.round(r.durationSeconds||0);
    var duration=seconds?Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'):r.dur;
    var label=type==='image'?(count>1?'图片合集':'图片'):type==='video'?(count>1?'视频合集':'视频'):Content.label(r);
    var bg = "linear-gradient(135deg,#51263d,#263f63)";
    var cover = r.thumbnailUrl;
    var badge = (r.badge && TAGS[r.badge])
      ? '<span class="vbadge ' + TAGS[r.badge][0] + '">' + TAGS[r.badge][1] + "</span>"
      : "";
    return (
      '<div class="vcard" role="button" tabindex="0" aria-label="查看 ' + esc(r.title) + '" data-id="' + esc(r.id) + '">' +
        '<div class="vthumb" style="background:' + esc(bg) + '">' +
          (cover
            ? '<img src="' + esc(Content.safeURL(cover)) + '" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover">'
            : '<span class="vemoji">' + esc(r.emoji || "📁") + "</span>") +
          (type==='image'?'':'<span class="vplay">'+(type==='article'?'☷':'▶')+'</span>') +
          '<span class="vlabels">'+(r.hd?'<span class="vhd">'+esc(r.hd)+'</span>':'')+(type==='image'?'<span class="vhd">'+count+'P</span>':'')+'</span>' +
          '<span class="vkind">'+esc(label)+'</span><span class="vviews">播放量：'+Number(r.views||0)+'</span>' +
          (type==='video'&&duration?'<span class="vdur">'+esc(duration)+'</span>':'') +
          badge +
        "</div>" +
        '<div class="vtitle">' + esc(r.title) + "</div>" +
        '<div class="vmeta">' + (r.profileUrl ? '<a class="profile-link" href="' + esc(Content.safeURL(r.profileUrl)) + '">' + esc(r.username || '未知用户') + '</a>' : esc(r.username || '未知用户')) + ' · ' + esc(String(r.date || '').slice(5) || '--') + '</div>' +
      "</div>"
    );
  }

  /* ---------- 分区墙渲染 ---------- */
  function buildSection(cat, items) {
    if (!items.length) { return ""; }
    var id = (cat === "最新上传") ? "latest" : cat;
    return (
      '<div class="box sec" id="sec-' + esc(id) + '">' +
        '<div class="box-title"><span>🎬 ' + esc(cat) + ' 专区</span>' +
          '<span class="sec-count">本区共 <b>' + items.length + "</b> 部</span>" +
          '<span class="more-link">更多 &gt;&gt;</span></div>' +
        '<div class="wall">' + items.map(buildCard).join("") + "</div>" +
      "</div>"
    );
  }

  var catalogue={page:1,total:0,pageSize:12}, catalogGeneration=0, catalogAbort=null;
  var catalogToolbar=document.createElement('div');catalogToolbar.className='community-toolbar catalog-toolbar';catalogToolbar.setAttribute('aria-label','资源筛选');
  function filterField(label,input){var field=document.createElement('label'),text=document.createElement('span');field.className='catalog-field';text.textContent=label;field.append(text,input);catalogToolbar.append(field);input.setAttribute('aria-label',label);input.onchange=function(){syncCatalogFilters(true);loadCatalog(1).catch(catalogError);};return input;}
  function selectFilter(label,options){var select=document.createElement('select');options.forEach(function(pair){select.add(new Option(pair[1],pair[0]));});return filterField(label,select);}
  var catalogCategory=selectFilter('资源分类',[['','全部分类'],['PMV专区','PMV']]);
  var catalogKind=selectFilter('资源类型',[['','全部类型'],['image','图片'],['video','视频'],['article','图文'],['file','文件']]);
  var catalogSort=selectFilter('排序',[['newest','最新上传'],['oldest','最早上传'],['title','标题排序']]);
  var catalogDate=filterField('游戏日期',document.createElement('input'));catalogDate.type='date';
  var catalogMap=selectFilter('地图',[['','全部地图']]);
  var catalogMode=selectFilter('模式',[['','全部模式']]);
  var catalogPlayer=selectFilter('成员',[['','全部成员']]);
  var catalogReset=document.createElement('button');catalogReset.type='button';catalogReset.className='btn-sm catalog-reset';catalogReset.textContent='重置筛选';catalogToolbar.append(catalogReset);
  catalogReset.onclick=function(){[catalogDate,catalogMap,catalogMode,catalogPlayer].forEach(function(input){input.value='';});syncCatalogFilters(true);loadCatalog(1).catch(catalogError);};
  function pmvSelected(){return catalogCategory.value==='PMV专区';}
  function syncCatalogFilters(save){var pmv=pmvSelected();catalogToolbar.classList.toggle('catalog-pmv',pmv);[catalogKind,catalogSort].forEach(function(input){input.parentElement.hidden=pmv;input.disabled=pmv;});[catalogDate,catalogMap,catalogMode,catalogPlayer].forEach(function(input){input.parentElement.hidden=!pmv;input.disabled=!pmv;});catalogReset.hidden=!pmv;$$('#main-nav .nav-item').forEach(function(link){link.classList.toggle('active',pmv?!!link.dataset.pmv:link.getAttribute('href')===(catalogCategory.value?'#sec-'+catalogCategory.value:catalogKind.value==='article'?'#sec-articles':'#home'));});
    if(save){var url=new URL(location.href);if(catalogCategory.value)url.searchParams.set('category',catalogCategory.value);else url.searchParams.delete('category');[['date',catalogDate],['map',catalogMap],['mode',catalogMode],['player',catalogPlayer]].forEach(function(pair){if(pmv&&pair[1].value)url.searchParams.set(pair[0],pair[1].value);else url.searchParams.delete(pair[0]);});if(url.href!==location.href)history.pushState(null,'',url);}}
  function readCatalogLocation(){var params=new URLSearchParams(location.search),category=params.get('category')||'';if(category&&!Array.from(catalogCategory.options).some(function(o){return o.value===category;}))catalogCategory.add(new Option(category,category==='PMV专区'?'PMV':category));catalogCategory.value=category;[['date',catalogDate],['map',catalogMap],['mode',catalogMode],['player',catalogPlayer]].forEach(function(pair){var value=params.get(pair[0])||'';if(value&&pair[1].tagName==='SELECT'&&!Array.from(pair[1].options).some(function(o){return o.value===value;}))pair[1].add(new Option(value,value));pair[1].value=value;});syncCatalogFilters(false);}
  window.addEventListener('popstate',function(){readCatalogLocation();loadCatalog(1).catch(catalogError);});
  readCatalogLocation();
  $('#sections').before(catalogToolbar);
  function catalogError(e){if(e.name!=='AbortError'){$('#sections-empty').hidden=false;$('#sections-empty').textContent='加载失败：'+e.message+'，请重新搜索或筛选重试。';}}
  function catalogURL(page){var pmv=pmvSelected();return API+'/api/catalog?'+new URLSearchParams({page:page,q:currentQuery,category:catalogCategory.value,kind:pmv?'':catalogKind.value,sort:pmv?'newest':catalogSort.value,date:pmv?catalogDate.value:'',map:pmv?catalogMap.value:'',mode:pmv?catalogMode.value:'',player:pmv?catalogPlayer.value:''});}
  function pmvOptions(select,values){var value=select.value,first=select.options[0].text;select.replaceChildren(new Option(first,''));values.forEach(function(pair){select.add(new Option(pair[1],pair[0]));});if(value&&!values.some(function(pair){return pair[0]===value;}))select.add(new Option(value,value));select.value=value;}
  function acceptCatalog(d){catalogue=d;backendOnline=true;backendResources=d.items;C.resources=d.items;var value=catalogCategory.value,previousCategories=C.categories.length;C.categories=C.categories.concat(['PMV专区'],d.categories).filter(function(c,i,all){return all.indexOf(c)===i;});if(C.categories.length!==previousCategories)renderNav();catalogCategory.replaceChildren();[['','全部分类']].concat(C.categories.map(function(c){return [c,c==='PMV专区'?'PMV':c];})).forEach(function(pair){var o=document.createElement('option');o.value=pair[0];o.textContent=pair[1];catalogCategory.append(o);});catalogCategory.value=value;var options=d.pmvOptions||{maps:[],modes:[],players:{}};pmvOptions(catalogMap,Array.from(new Set((window.TX91Game?window.TX91Game.maps:[]).concat(options.maps))).map(function(v){return[v,v];}));pmvOptions(catalogMode,Array.from(new Set((window.TX91Game?window.TX91Game.modes:[]).concat(options.modes))).map(function(v){return[v,v];}));pmvOptions(catalogPlayer,Object.entries(options.players));syncCatalogFilters(false);renderSections();renderSidebar();renderStats();setBackendStatus();}
  function refreshCatalog(){if(!document.hidden)loadCatalog(catalogue.page||1).catch(catalogError);}
  window.addEventListener('focus',refreshCatalog);
  document.addEventListener('visibilitychange',refreshCatalog);
  setInterval(refreshCatalog,30000);
  if(window.BroadcastChannel){var publicationChannel=new BroadcastChannel('tx91-publications');publicationChannel.onmessage=refreshCatalog;}
  async function loadCatalog(page){var g=++catalogGeneration;if(catalogAbort)catalogAbort.abort();catalogAbort=new AbortController();var response=await fetch(catalogURL(page),{signal:catalogAbort.signal});if(!response.ok)throw new Error('HTTP '+response.status);var d=await response.json();if(g===catalogGeneration)acceptCatalog(d);}
  function renderSections() {
    var container=$('#sections');
    container.innerHTML='<div class="box sec" id="sec-latest"><div class="box-title">'+esc(catalogCategory.value||'全部资源')+' · 共 '+catalogue.total+' 条</div><div class="wall">'+C.resources.map(buildCard).join('')+'</div></div>';
    window.TX91Community.pager(container,catalogue,function(page){return loadCatalog(page);});
    $('#article-wall').replaceChildren();$('#sec-articles').hidden=true;
    $('#sections-empty').hidden=C.resources.length>0;$('#sections-empty').textContent='暂无匹配资源';
    if(window.TX91Covers)window.TX91Covers.observe(container,C.resources);
  }

  /* 分区墙事件委托 */
  $("#sections").addEventListener("click", function (e) {
    if (e.target.closest('a')) { return; }
    var card = e.target.closest(".vcard");
    if (card) { openPlayer(card.getAttribute("data-id")); return; }
    if (e.target.closest(".more-link")) { fakeLinkModal("更多资源"); return; }
    if (e.target.closest(".ad-box")) { openAdWindow(); }
  });

  $('#article-wall').addEventListener('click', function (e) { if (e.target.closest('a')) { return; } var card = e.target.closest('.vcard'); if (card) { openPlayer(card.dataset.id); } });
  ['#sections', '#article-wall'].forEach(function (sel) {
    $(sel).addEventListener('keydown', function (e) { if (e.target.closest('a')) { return; } var card = e.target.closest('.vcard'); if (card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openPlayer(card.dataset.id); } });
  });

  var searchInput = $("#search-input");
  function applySearch() {
    currentQuery = searchInput.value.trim().toLowerCase();
    loadCatalog(1).catch(catalogError);
  }
  var searchTimer;
  searchInput.addEventListener('input',function(){clearTimeout(searchTimer);searchTimer=setTimeout(applySearch,250);});
  $("#search-btn").addEventListener("click", applySearch);
  searchInput.addEventListener("keydown", function (e) { if (e.key === "Enter") { applySearch(); } });

  /* ---------- 原图集 / 有序原片播放列表 / 只读图文 ---------- */
  var activeViewer = null, activeComments = null;
  var currentDownload = '';
  var playerReturnFocus = null;
  function openPlayer(id, commentId) {
    var res = findRes(id);
    if (!res) { return; }
    clearPlayerDocument();
    Content.recordView(res);
    if ($('#player-modal').hidden) { playerReturnFocus = document.activeElement; }
    currentDownload = ''; 
    $("#player-title").textContent = res.title;
    var info = [];
    if (res.size) { info.push("文件大小：" + (res.sizeText || res.size)); }
    if (res.stars) { info.push("星级：" + starsStr(res.stars)); }
    if (res.date) { info.push("上传日期：" + res.date); }
    if (res.desc) { info.push(res.desc); }
    $("#player-info").textContent = info.join("　｜　");
    if (res.profileUrl) { var person = document.createElement('a'); person.href = Content.safeURL(res.profileUrl); person.textContent = res.username || '未知用户';
      if (res.avatarUrl) { var avatar = document.createElement('img'); avatar.src = Content.safeURL(res.avatarUrl); avatar.alt = ''; avatar.width = 24; avatar.height = 24; avatar.style.cssText = 'object-fit:cover;vertical-align:middle;margin-right:6px'; person.prepend(avatar); }
      $('#player-info').prepend(person, document.createTextNode('　｜　')); }
    $("#player-fail").hidden = true;
    $("#player-buffer").hidden = false;
    $("#player-modal").hidden = false;
    var screen = $('.player-screen');
    $('#player-buffer').hidden = true;
    $('#player-dl').hidden = Content.kind(res) === 'article';
    if (Content.kind(res) === 'article') {
      var body = Content.element('article', 'content-body'); screen.appendChild(body);
      Content.renderBody(body, res.body, Content.assets(res));
    } else {
      activeViewer = Content.viewer(screen, res, function (asset) {
        currentDownload = Content.safeURL(asset && asset.downloadUrl);
        $('#player-dl').disabled = !currentDownload;
        $('#player-dl').textContent = asset && (asset.mediaType || '').startsWith('video/') ? '下载原视频' : Content.assets(res).length > 1 ? '下载当前文件' : '下载';
      });
    }
    activeComments=window.TX91Community.mount($('.player-modal'),String(res.id).startsWith('w')?String(res.id):'r'+res.id, commentId);
    $('#player-close').focus({preventScroll: true});
  }
  function clearPlayerDocument() {
    if(activeComments){activeComments.close();activeComments=null;}
    if (activeViewer) { activeViewer.close(); activeViewer = null; }
    var screen = $('.player-screen');
    screen.querySelectorAll('video,audio').forEach(function (media) {
      media.pause(); media.srcObject = null; media.removeAttribute('src'); media.removeAttribute('poster'); media.replaceChildren(); media.load();
    });
    // Replace the host itself, not just its video: discard extension-injected controls
    // and listeners attached to the previous player, while leaving other page state alone.
    var clean = screen.cloneNode(false);
    clean.innerHTML = '<div id="player-buffer" hidden></div><div id="player-fail" hidden>此格式无法预览，请下载文件。</div>';
    screen.replaceWith(clean);
    currentDownload = '';
  }
  function closePlayer() {
    clearPlayerDocument();
    $('#player-modal').hidden = true;
    if (navigator.mediaSession) { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none'; }
    if (playerReturnFocus && playerReturnFocus.isConnected) { playerReturnFocus.focus({preventScroll: true}); }
    playerReturnFocus = null;
  }
  $("#player-modal").addEventListener("click", function (e) { if (e.target === this) { closePlayer(); } });
  document.addEventListener('keydown', function (e) {
    if (!adModal.hidden) { return; }
    if (e.key === 'Escape') { closePlayer(); hideModal(); }
    else if (!$('#player-modal').hidden && activeViewer && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && activeViewer.key(e.key)) { e.preventDefault(); }
    if (e.key === 'Tab' && !$('#player-modal').hidden) {
      var focusable = Array.from($('#player-modal').querySelectorAll('button:not([disabled]):not([hidden]), a[href], textarea, input, select, video, audio')).filter(function (node) { return node.getClientRects().length; });
      var first = focusable[0], last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
  $("#player-close").addEventListener("click", closePlayer);
  window.addEventListener('pagehide', closePlayer);
  $("#player-dl").addEventListener("click", function () {
    // Download does not stop playback or replace this page.
    if (currentDownload) { var link = document.createElement('a'); link.href = currentDownload; link.download = ''; document.body.appendChild(link); link.click(); link.remove(); }
  });

  /* ---------- 公告 ---------- */
  function renderNotices() {
    var box = $("#notice-list");
    if (!C.notices.length) {
      box.innerHTML = '<div class="empty-tip" style="margin:6px 8px">暂无公告，请在 js/data.js 的 notices 里填写。</div>';
      return;
    }
    box.innerHTML = C.notices.map(function (n) {
      return (
        '<div class="notice-item">' +
          '<div class="notice-head">' +
            '<span class="notice-date">[' + esc(n.date || "") + "]</span>" +
            '<span class="notice-title">' + esc(n.title || "(无标题)") + "</span>" +
            '<span class="notice-arrow">▼</span>' +
          "</div>" +
          '<div class="notice-body">' + esc(n.content || "") + "</div>" +
        "</div>"
      );
    }).join("");
    $$(".notice-head").forEach(function (head) {
      head.addEventListener("click", function () { head.parentElement.classList.toggle("open"); });
    });
  }

  /* ---------- 成员 ---------- */
  function renderMembers() {
    var box = $("#member-grid");
    if (!C.members.length) {
      box.textContent = '暂无成员信息';
      return;
    }
    box.replaceChildren();
    C.members.forEach(function (m) { box.appendChild(Content.memberCard(m)); });
  }

  /* ---------- 侧栏：排行 / 最新 / 站长推荐 ---------- */
  function renderSidebar() {
    var rankBox = $("#rank-list");
    var recentBox = $("#recent-list");
    if (!sidebarResources || !sidebarResources.length) {
      var pendingText = sidebarLoadError ? '加载失败，请刷新重试' : '加载中…';
      rankBox.innerHTML = '<li class="sidebar-empty">' + (sidebarResources ? '暂无资源' : pendingText) + '</li>';
      recentBox.innerHTML = '<li class="sidebar-empty">' + (sidebarResources ? '暂无更新' : pendingText) + '</li>';
      $("#rec-title").textContent = sidebarResources ? '暂无资源' : pendingText;
      $("#rec-title").removeAttribute('href');
      $("#rec-desc").textContent = '';
      document.dispatchEvent(new Event('tx91:sidebar'));
      return;
    }
    var byDl = sidebarResources.slice().sort(function (a, b) { return (Number(b.downloads) || 0) - (Number(a.downloads) || 0); });
    rankBox.innerHTML = byDl.map(function (r, i) {
      return '<li><span class="idx">' + (i + 1) + '</span><span class="s-title"><a href="/?work=' + esc(r.id) + '">' +
        esc(r.title) + '</a></span><span class="s-meta">' + (r.profileUrl ? '<a href="' + esc(Content.safeURL(r.profileUrl)) + '">' + esc(r.username || '未知用户') + '</a>' : esc(r.username || '未知用户')) + '</span></li>';
    }).join("");

    var byDate = sidebarResources.slice().sort(byDateDesc);
    recentBox.innerHTML = byDate.map(function (r) {
      return '<li><span class="s-meta">' + esc(String(r.date || "").slice(5) || "--") +
        '</span><span class="s-title"><a href="/?work=' + esc(r.id) + '">' + esc(r.title) + "</a></span></li>";
    }).join("");

    var rec = selectedRecommendation;
    $("#rec-title").textContent = rec.title;
    $("#rec-title").href = '/?work=' + encodeURIComponent(rec.id);
    $("#rec-desc").textContent = rec.desc || '';
    document.dispatchEvent(new Event('tx91:sidebar'));
  }

  /* ---------- 友情链接 ---------- */
  function renderLinks() {
    var box = $("#friend-links-items");
    if (!C.links.length) {
      box.innerHTML = '<span style="color:#888">暂无友情链接，虚位以待</span>';
      return;
    }
    box.innerHTML = C.links.map(function (l) {
      return '<a href="' + esc(l.url || "#") + '" target="_blank" rel="noopener">' + esc(l.name || l.url) + "</a>";
    }).join("");
  }

  /* ---------- 对联 / 漂浮广告 ---------- */
  $("#float-ad").addEventListener("click", function (e) {
    if (e.target.classList && e.target.classList.contains("float-close")) { return; }
    openAdWindow();
  });
  ["#couplet-l", "#couplet-r"].forEach(function (sel) {
    var wrap = $(sel);
    wrap.addEventListener("click", function (e) {
      if (e.target.classList && e.target.classList.contains("couplet-close")) { return; }
      openAdWindow();
    });
    wrap.querySelector(".couplet-close").addEventListener("click", function () { wrap.style.display = "none"; });
  });
  $("#float-ad").querySelector(".float-close").addEventListener("click", function () {
    $("#float-ad").style.display = "none";
  });

  /* ---------- 弹窗广告全家桶 ---------- */
  var popupEls = [];
  var popupTimers = [];
  var popupStarted = false;
  var winTimer = null;
  var winCountTimer = null;
  var winOverlay = null;
  var exitOverlay = null;
  var clickArmed = false;
  var exitArmed = false;

  function makeDraggable(el, handle) {
    var drag = null;
    handle.addEventListener("mousedown", function (e) {
      drag = {
        dx: e.clientX - el.getBoundingClientRect().left,
        dy: e.clientY - el.getBoundingClientRect().top
      };
      e.preventDefault();
    });
    document.addEventListener("mousemove", function (e) {
      if (!drag || el.hidden) { return; }
      el.style.left = clamp(e.clientX - drag.dx, 0, window.innerWidth - el.offsetWidth) + "px";
      el.style.top = clamp(e.clientY - drag.dy, 0, window.innerHeight - 40) + "px";
      el.style.right = "auto";
    });
    document.addEventListener("mouseup", function () { drag = null; });
  }

  function makePopupWindow(cfg, idx) {
    var el = document.createElement("div");
    el.className = "ad-popup";
    el.hidden = true;
    el.style.right = (20 + idx * 28) + "px";
    el.style.top = (16 + idx * 7) + "%";
    el.style.zIndex = 120 + idx;
    var media = cfg.img
      ? '<img class="ad-popup-img" src="' + esc(cfg.img) + '" alt="">'
      : '<div class="gif-box">' + gifFrames(cfg.frames || [{ text: "点击进入", emoji: "🎁" }]) + "</div>";
    el.innerHTML =
      '<div class="ad-popup-title ad-popup-drag"><span>' + esc(cfg.title || "广告") +
      '</span><span class="ad-popup-close">✕</span></div>' +
      '<div class="ad-popup-body">' +
        media +
        '<div class="ad-popup-btn">' + esc(cfg.btn || "立即进入") + "</div>" +
      "</div>";
    document.body.appendChild(el);
    el.querySelector(".ad-popup-close").addEventListener("click", function () {
      el.hidden = true;
      showNextPopup(idx);
    });
    el.querySelector(".ad-popup-btn").addEventListener("click", function () {
      el.hidden = true;
      openAdWindow();
    });
    makeDraggable(el, el.querySelector(".ad-popup-drag"));
    return el;
  }

  function buildPopupQueue() {
    ADS.popups.forEach(function (cfg, i) {
      popupEls.push(makePopupWindow(cfg, i));
    });
  }
  function showPopupEl(el) {
    el.__shown = true;
    el.hidden = false;
  }
  function showNextPopup(idx) {
    var next = popupEls[idx + 1];
    if (next && !next.__shown) { showPopupEl(next); }
  }
  function schedulePopups() {
    var t = 0;
    ADS.popups.forEach(function (cfg, i) {
      t += Number(cfg.delay) || 5;
      popupTimers.push(setTimeout(function () {
        if (ageGate.hidden && popupEls[i] && !popupEls[i].__shown) { showPopupEl(popupEls[i]); }
      }, t * 1000));
    });
  }
  function startPopups() {
    if (popupStarted || sload("tx91-popup-shown") === "1") { return; }
    popupStarted = true;
    sstore("tx91-popup-shown", "1");
    schedulePopups();
  }

  /* 中央"恭喜中奖"弹窗（带倒计时） */
  function buildWinPopup() {
    var wc = ADS.winPopup || {};
    winOverlay = document.createElement("div");
    winOverlay.className = "modal-overlay";
    winOverlay.hidden = true;
    winOverlay.innerHTML =
      '<div class="modal win-modal">' +
        '<div class="modal-head">系 统 通 知</div>' +
        '<div class="win-title">' + esc(wc.title || "恭 喜 您 中 奖 啦") + "</div>" +
        '<p class="age-text win-text">' + (wc.text || "您已被系统抽选为今日幸运访客！") + "</p>" +
        '<div class="win-count">距领取结束还有 <b class="win-count-num">10:00</b></div>' +
        '<div class="age-btns">' +
          '<button class="btn win-yes">' + esc(wc.btn || "立即领取") + "</button>" +
          '<button class="btn-gray win-no">' + esc(wc.btnNo || "残忍拒绝") + "</button>" +
        "</div>" +
      "</div>";
    document.body.appendChild(winOverlay);
    winOverlay.querySelector(".win-yes").addEventListener("click", function () {
      winOverlay.hidden = true;
      openAdWindow();
    });
    winOverlay.querySelector(".win-no").addEventListener("click", function () { winOverlay.hidden = true; });
  }
  function showWinPopup() {
    if (!winOverlay) { return; }
    winOverlay.hidden = false;
    var secs = Math.max(0, parseInt((ADS.winPopup && ADS.winPopup.countdown), 10) || 600);
    var numEl = winOverlay.querySelector(".win-count-num");
    if (winCountTimer) { clearInterval(winCountTimer); }
    function fmt(s) {
      var m = Math.floor(s / 60);
      var r = s % 60;
      return (m < 10 ? "0" + m : m) + ":" + (r < 10 ? "0" + r : r);
    }
    numEl.textContent = fmt(secs);
    winCountTimer = setInterval(function () {
      secs -= 1;
      if (secs <= 0) {
        secs = 0;
        clearInterval(winCountTimer);
        numEl.textContent = "已结束";
      } else {
        numEl.textContent = fmt(secs);
      }
    }, 1000);
  }
  function scheduleWinPopup() {
    var delay = Number((ADS.winPopup && ADS.winPopup.delay)) || 10;
    winTimer = setTimeout(function () {
      if (ageGate.hidden && sload("tx91-win-shown") !== "1") {
        sstore("tx91-win-shown", "1");
        showWinPopup();
      }
    }, delay * 1000);
  }

  /* 鼠标移出页面顶部 → 挽留弹窗 */
  function buildExitPopup() {
    var ec = ADS.exitPopup || {};
    exitOverlay = document.createElement("div");
    exitOverlay.className = "modal-overlay";
    exitOverlay.hidden = true;
    exitOverlay.innerHTML =
      '<div class="modal">' +
        '<div class="modal-head">温 馨 提 示</div>' +
        '<div class="win-title">' + esc(ec.title || "真 的 要 走 吗") + "</div>" +
        '<p class="age-text win-text">' + (ec.text || "您的今日福利还未领取……") + "</p>" +
        '<div class="age-btns">' +
          '<button class="btn exit-stay">' + esc(ec.btn || "留下领取福利") + "</button>" +
          '<button class="btn-gray exit-go">' + esc(ec.btnNo || "狠心离开") + "</button>" +
        "</div>" +
      "</div>";
    document.body.appendChild(exitOverlay);
    exitOverlay.querySelector(".exit-stay").addEventListener("click", function () {
      exitOverlay.hidden = true;
      openAdWindow();
    });
    exitOverlay.querySelector(".exit-go").addEventListener("click", function () { exitOverlay.hidden = true; });
  }
  document.addEventListener("mouseout", function (e) {
    if (!e.relatedTarget && e.clientY <= 0 && exitArmed && ageGate.hidden && sload("tx91-exit-shown") !== "1") {
      sstore("tx91-exit-shown", "1");
      exitOverlay.hidden = false;
    }
  });

  /* 旧的首次点击触发（默认关闭）；广告仍只使用当前页面悬浮层 */
  document.addEventListener("click", function () {
    if (clickArmed && ageGate.hidden && sload("tx91-click-popup-done") !== "1") {
      clickArmed = false;
      sstore("tx91-click-popup-done", "1");
      openAdWindow();
    }
  }, true);

  /* 广告全家桶总开关：通过年龄验证后启动 */
  function armAds() {
    /* Keep parody ad artwork, but never interrupt login or playback automatically. */
    clickArmed = false;
    exitArmed = false;
  }

  /* 页脚"重播广告弹窗"：清标记，从头再来一遍 */
  $("#replay-popup").addEventListener("click", function () {
    sstore("tx91-popup-shown", null);
    sstore("tx91-win-shown", null);
    sstore("tx91-exit-shown", null);
    sstore("tx91-click-popup-done", null);
    popupStarted = false;
    popupTimers.forEach(function (t) { clearTimeout(t); });
    popupTimers = [];
    if (winTimer) { clearTimeout(winTimer); }
    popupEls.forEach(function (el) { el.__shown = false; el.hidden = true; });
    if (winCountTimer) { clearInterval(winCountTimer); winCountTimer = null; }
    if (winOverlay) { winOverlay.hidden = true; }
    if (exitOverlay) { exitOverlay.hidden = true; }
    clickArmed = false;
    exitArmed = false;
    // A manual replay is immediate, and must not arm delayed/exit interrupts again.
    openAdWindow();
  });

  /* ---------- 年龄验证弹窗 ---------- */
  var ageGate = $("#age-gate");
  $("#age-yes").addEventListener("click", function () {
    store("tx91-age-passed", "1");
    ageGate.hidden = true;
    armAds();
  });
  $("#age-no").addEventListener("click", function () { window.location.href = C.leaveUrl; });
  $("#replay-gate").addEventListener("click", function () {
    store("tx91-age-passed", null);
    ageGate.hidden = false;
  });
  var agePassed = load("tx91-age-passed") === "1";
  ageGate.hidden = agePassed;
  if (agePassed) { armAds(); }

  /* Font size and effects are shared by js/site-shell.js on every page. */

  /* ---------- 后端接入（apiBase 为空则跳过） ---------- */
  function setBackendStatus() {
    var el = $("#backend-status");
    if (!el) { return; }
    if (!API) {
      el.textContent = "静态模式";
      el.className = "gold";
    } else if (backendOnline) {
      el.textContent = "线路正常";
      el.className = "green";
    } else {
      el.textContent = "线路未连接（缓存数据）";
      el.className = "red";
    }
  }

  function refreshDataViews() {
    renderSections();
    renderSidebar();
    renderStats();
  }

  function applyBackend() {
    if (backendOnline && backendResources) {
      C.resources = backendResources.map(function (r) {
        r.url = Content.safeURL(r.downloadUrl);
        r.downloads = Number(r.downloads) || 0;
        return r;
      });
      C.categories = C.categories.concat(C.resources.map(function (r) { return r.category; })).filter(function (cat, i, all) { return all.indexOf(cat) === i; });
      renderNav();
      refreshDataViews();
    }
    setBackendStatus();
  }

  function bootBackend() {
    if (!API) { setBackendStatus(); return; }
    var generation=catalogGeneration;
    var ctrl = (typeof AbortController !== "undefined") ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) { ctrl.abort(); } }, 4000);
    fetch(catalogURL(1), ctrl ? { signal: ctrl.signal } : {})
      .then(function (res) {
        if (!res.ok) { throw new Error("bad status " + res.status); }
        return res.json();
      })
      .then(function (list) {
        if(generation===catalogGeneration)acceptCatalog(list);
        var workLink = new URLSearchParams(location.search).get('work');
        if (workLink) {
          if (findRes(workLink)) { openPlayer(workLink, new URLSearchParams(location.search).get('comment')); }
          else {var key=String(workLink).startsWith('w')?workLink:'r'+workLink;fetch(API+'/api/catalog/'+encodeURIComponent(key)).then(function(r){if(!r.ok)throw new Error('not found');return r.json();}).then(function(r){C.resources.push(r);openPlayer(r.id,new URLSearchParams(location.search).get('comment'));}).catch(function(){showModal('资源未找到','该资源可能尚未发布或已删除。');});}
        }
        /* Record this visit before loading authoritative counters. */
        fetch(API + "/api/visit", { method: "POST", keepalive: true })
          .then(function () { return fetch(API + "/api/stats"); })
          .then(function (r) { return r.json(); })
          .then(function (s) {
            backendStats = s || null;
            renderStats();
          })
          .catch(function () { /* 统计失败不影响浏览 */ });
        /* Statistics failures never hide the resource list. */
      })
      .catch(function () {
        if(generation!==catalogGeneration)return;
        backendOnline = false;
        C.resources = [];
        refreshDataViews();
        applyBackend();
      })
      .then(function () { clearTimeout(timer); });
  }

  /* ---------- 启动 ---------- */
  renderNav();
  renderTopAds();
  renderAds();
  renderService();
  renderStats();
  renderSections();
  renderNotices();
  renderMembers();
  renderSidebar();
  renderLinks();
  buildPopupQueue();
  buildWinPopup();
  buildExitPopup();
  bootBackend();
  loadSidebarResources().catch(function () {
    sidebarLoadError = true;
    renderSidebar();
  });
  fetch(API + '/api/members').then(function (r) { if (!r.ok) { throw new Error('members'); } return r.json(); })
    .then(function (list) { C.members = Array.isArray(list) ? list : []; renderMembers(); })
    .catch(function () { $('#member-grid').textContent = '成员服务暂时无法连接，请稍后重试。'; });
})();

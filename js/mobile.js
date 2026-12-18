/* Progressive mobile navigation and overlay/soft-keyboard coordination. */
(function () {
  'use strict';
  var dock = document.createElement('nav');
  dock.className = 'mobile-dock';
  dock.setAttribute('aria-label', '手机快捷导航');
  var isUpload = location.pathname === '/upload.html';
  [['/', '首页', location.pathname === '/' || location.pathname === '/index.html'], ['/upload.html', '发布资源', isUpload], ['/profile.html', '个人中心', location.pathname === '/profile.html'], ['#', '返回顶部', false]].forEach(function (item, index) {
    var link = document.createElement('a');
    link.href = item[0]; link.textContent = item[1];
    if (item[2]) { link.setAttribute('aria-current', 'page'); }
    if (item[0] === '#') { link.addEventListener('click', function (e) {
      e.preventDefault(); window.scrollTo({top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
    }); }
    dock.appendChild(link);
  });
  document.body.appendChild(dock);
  function syncOverlays() {
    var active = !!document.querySelector('.modal-overlay:not([hidden]), dialog[open]');
    document.documentElement.classList.toggle('modal-open', active);
  }
  var observer = new MutationObserver(syncOverlays);
  document.querySelectorAll('.modal-overlay, dialog').forEach(function (overlay) {
    observer.observe(overlay, {attributes: true, attributeFilter: ['hidden', 'open']});
  });
  syncOverlays();
  var keyboardTimer = null;
  function syncKeyboard() {
    var viewport = window.visualViewport;
    var input = document.activeElement;
    var editing = input && /^(INPUT|TEXTAREA|SELECT)$/.test(input.tagName);
    var narrow = window.matchMedia('(max-width: 860px)').matches;
    if (keyboardTimer) { clearTimeout(keyboardTimer); }
    if (editing && (narrow || (viewport && viewport.height < window.innerHeight * .8))) {
      document.body.classList.add('keyboard-open');
    } else {
      // Do not bring the dock back underneath a submit tap between touch-down and click.
      keyboardTimer = setTimeout(function () { document.body.classList.remove('keyboard-open'); }, 250);
    }
  }
  if (window.visualViewport) { window.visualViewport.addEventListener('resize', syncKeyboard); }
  document.addEventListener('focusin', syncKeyboard);
  document.addEventListener('focusout', function () { setTimeout(syncKeyboard, 0); });
})();

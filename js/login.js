(function () {
  'use strict';
  var params = new URLSearchParams(location.search), next = '/upload.html';
  try { var target = new URL(params.get('next') || next,location.origin); if (target.origin === location.origin && target.pathname !== '/login.html') { next=target.pathname+target.search+target.hash; } } catch (_) {}
  var first = true;
  window.addEventListener('tx91-auth', function (ev) {
    if (ev.detail) { location.replace(next); }
    else if (first) { first=false; window.TX91Auth.open(params.get('mode') === 'register' ? 'register' : 'login'); }
  });
  window.TX91Auth.refresh();
})();

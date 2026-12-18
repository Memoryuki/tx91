/* Measure content, not table-cell height (which already includes the tallest column). */
(function () {
  'use strict';
  var mid = document.querySelector('.mid-stack');
  var stacks = Array.from(document.querySelectorAll('.sidebar-stack'));
  var lists = ['recent-list', 'rank-list'].map(function (id) { return document.getElementById(id); });
  var pending = false;
  function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(function () { pending = false; balance(); });
  }
  function balance() {
    var rows = lists.map(function (list) { return Array.from(list.children); });
    var mobile = matchMedia('(max-width:860px)').matches;
    stacks.forEach(function (stack) { stack.style.removeProperty('--sidebar-height'); });
    mid.style.minHeight = '';
    rows.forEach(function (items) {
      items.forEach(function (row, i) {
        row.hidden = i >= (mobile ? 8 : 1);
        row.querySelectorAll('a').forEach(function (link) { link.title = link.textContent; });
      });
    });
    if (!mobile) {
      var target = Math.ceil(Math.max(mid.getBoundingClientRect().height,
        stacks[0].getBoundingClientRect().height, stacks[1].getBoundingClientRect().height));
      // Alternate lists so neither consumes all the available rows. No duplicates
      // or clipped rows; the ad panels absorb the remaining sub-row space.
      var counts = [1, 1], full = [false, false];
      while (!full[0] || !full[1]) {
        rows.forEach(function (items, index) {
          if (full[index]) return;
          var row = items[counts[index]];
          if (!row) { full[index] = true; return; }
          row.hidden = false;
          if (stacks[0].getBoundingClientRect().height > target) {
            row.hidden = true;
            full[index] = true;
          } else { counts[index]++; }
        });
      }
      stacks.forEach(function (stack) { stack.style.setProperty('--sidebar-height', target + 'px'); });
      mid.style.minHeight = target + 'px';
    }
    var visible = rows[1].filter(function (row) { return !row.hidden && !row.classList.contains('sidebar-empty'); }).length;
    document.getElementById('rank-count').textContent = visible ? 'TOP' + visible : '';
  }
  document.addEventListener('tx91:sidebar', schedule);
  document.addEventListener('tx91:typography', schedule);
  window.addEventListener('resize', schedule);
  document.querySelectorAll('.fs-link').forEach(function (button) { button.addEventListener('click', schedule); });
  // Observe only the centre; our own sidebar mutations must not trigger a loop.
  new MutationObserver(function (records) {
    if (records.some(function (record) { return record.target !== mid || record.type !== 'attributes'; })) schedule();
  }).observe(mid, {childList:true, subtree:true, attributes:true, characterData:true});
  var resize = new ResizeObserver(schedule);
  Array.from(mid.children).forEach(function (child) { resize.observe(child); });
  document.querySelectorAll('#rec-title, #rec-desc, #service-lines').forEach(function (el) { resize.observe(el); });
  if (document.fonts) document.fonts.ready.then(schedule);
  schedule();
})();

/* Persisted public member directory and read-only wiki, with owner editor links. */
(function () {
  'use strict';
  var Content = window.TX91Content;
  function $(id) { return document.getElementById(id); }
  var selected = null, gallery = null, discussion=null;
  var id = new URLSearchParams(location.search).get('id');
  function ownerLink() {
    var user = window.TX91Auth && window.TX91Auth.user();
    $('member-edit').hidden = !(selected && user && String(selected.owner) === String(user.id));
    if (selected) { $('member-edit').href = 'upload.html?kind=member&id=' + encodeURIComponent(selected.memberId || selected.id); }
  }
  window.addEventListener('tx91-auth', ownerLink);
  async function request(path) {
    var response = await fetch(path);
    if (!response.ok) { throw new Error(response.status === 404 ? '成员未找到，可能尚未发布或已删除。' : '成员服务暂时无法连接，请稍后重试。'); }
    return response.json();
  }
  function detail(member) {
    selected = member;
    Content.recordView(member);
    if(discussion)discussion.close();
    if(member.status==='published')discussion=window.TX91Community.mount($('member-detail'),'m'+(member.memberId||member.id),new URLSearchParams(location.search).get('comment'));
    $('members-list').hidden = true;
    $('member-detail').hidden = false;
    $('members-status').textContent = member.status === 'draft' ? '未发布' : '';
    var name = member.name || member.title || '神秘人';
    document.title = name + ' - 成员风采';
    $('member-name').textContent = name;
    $('member-role').textContent = member.role || '组员';
    $('member-intro').textContent = member.motto || member.desc || '';
    ownerLink();
    if (gallery) { gallery.close(); }
    var hasPhotos = Content.photos(member).length > 0;
    $('member-photos').hidden = !hasPhotos;
    if (hasPhotos) { gallery = Content.viewer($('member-photos'), member); }
    $('member-facts').hidden = !(member.facts && member.facts.length);
    var table = $('member-facts').querySelector('tbody'); table.replaceChildren();
    (member.facts || []).forEach(function (fact) {
      var row = Content.element('tr'); var heading = Content.element('th', '', fact.label || '资料'); heading.scope = 'row';
      row.append(heading, Content.element('td', '', fact.value || '')); table.appendChild(row);
    });
    Content.renderBody($('member-body'), member.body, Content.assets(member), false);
    $('member-related').replaceChildren();
    (member.related || []).forEach(function (work) {
      var href = Content.safeURL(work.href);
      if (!href) { return; }
      var link = Content.element('a', '', work.title || '相关作品'); link.href = href; $('member-related').appendChild(link);
    });
    if (!$('member-related').children.length) { $('member-related').textContent = '暂无相关作品。'; }
  }
  document.addEventListener('keydown', function (e) {
    // Inline photos should not steal keys from account dialogs or input fields.
    if (gallery && !document.querySelector('dialog[open]') && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && gallery.key(e.key)) { e.preventDefault(); }
  });
  window.addEventListener('pagehide', function () { if (gallery) { gallery.close(); gallery = null; } });
  window.addEventListener('pageshow', function (event) { if (event.persisted && selected) { detail(selected); } });
  if (id) {
    if (!/^[1-9]\d*$/.test(id)) { $('members-status').textContent = '无效的成员编号。'; $('members-list').hidden = true; return; }
    request('/api/members/' + encodeURIComponent(id)).then(detail).catch(function (err) { $('members-status').textContent = err.message; $('members-list').hidden = true; });
  } else {
    request('/api/members').then(function (list) {
      $('member-grid').replaceChildren();
      (Array.isArray(list) ? list : []).forEach(function (member) { $('member-grid').appendChild(Content.memberCard(member)); });
      $('members-status').textContent = $('member-grid').children.length ? '' : '暂无成员资料';
    }).catch(function (err) { $('members-status').textContent = err.message; });
  }
})();

/* Cookie-only account sessions: never persist passwords or bearer credentials. */
(function () {
  'use strict';
  var current = null;
  async function request(path, data) {
    var response = await fetch(path, data === undefined ? {} : {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)
    });
    var result = await response.json();
    if (!response.ok) { throw new Error(result.detail || '请求失败'); }
    return result;
  }
  function render(user) {
    if(passwordDialog && (!user || current && current.id!==user.id))passwordDialog.close();
    current = user;
    document.querySelectorAll('#account-status, [data-account-status]').forEach(function (status) {
      status.replaceChildren();
      status.classList.remove('account-menu');
      var link = document.createElement('a');
      link.href = user ? '/profile.html' : '/login.html?next=' + encodeURIComponent(location.pathname + location.search);
      link.textContent = user ? user.username : '登录';
      if (!user) link.onclick = function (e) { e.preventDefault(); open('login'); };
      if (!user && !status.closest('.page-nav')) status.textContent = '未登录';
      else {
        status.append(link);
        if (user && status.closest('.page-nav')) {
          status.classList.add('account-menu');
          var menu = document.createElement('div'), exit = document.createElement('button'), change = document.createElement('button');
          menu.className = 'account-dropdown';
          change.type = 'button'; change.textContent = '修改密码'; change.onclick = openPassword;
          exit.type = 'button'; exit.textContent = '退出登录'; exit.onclick = logoutAccount;
          menu.append(change, exit); status.append(menu);
        }
      }
    });
    document.querySelectorAll('[data-auth]').forEach(function (button) { button.hidden = !!user; });
    var logout = document.getElementById('logout-btn');
    if (logout) { logout.hidden = !user; }
    window.dispatchEvent(new CustomEvent('tx91-auth', {detail: user}));
  }
  var dialog = document.createElement('dialog');
  dialog.className = 'auth-dialog';
  dialog.innerHTML = '<form><h2 id="auth-title">登录</h2>' +
    '<label>用户名<input name="username" autocomplete="username" required></label>' +
    '<label>密码<input name="password" type="password" autocomplete="current-password" required></label>' +
    '<label id="confirm-row" hidden>确认密码<input name="confirm" type="password" autocomplete="new-password"></label>' +
    '<p id="auth-error" role="alert"></p>' +
    '<button class="btn" type="submit">确认</button> <button type="button" class="btn-gray" id="auth-cancel">取消</button><p><button type="button" class="btn-gray" id="auth-switch">没有账号？立即注册</button></p></form>';
  document.body.appendChild(dialog);
  var mode = 'login';
  function open(next) {
    mode = next;
    dialog.querySelector('form').reset();
    dialog.querySelector('#auth-title').textContent = mode === 'register' ? '注册账号' : '登录';
    dialog.querySelector('#confirm-row').hidden = mode !== 'register';
    dialog.querySelector('[name=confirm]').required = mode === 'register';
    dialog.querySelector('[name=password]').autocomplete = mode === 'register' ? 'new-password' : 'current-password';
    dialog.querySelector('#auth-error').textContent = '';
    dialog.querySelector('#auth-switch').textContent = mode === 'register' ? '已有账号？去登录' : '没有账号？立即注册';
    if (!dialog.open) { dialog.showModal(); }
  }
  document.querySelectorAll('[data-auth]').forEach(function (button) {
    button.addEventListener('click', function () { open(button.dataset.auth); });
  });
  dialog.querySelector('#auth-cancel').onclick = function () { dialog.close(); };
  dialog.querySelector('#auth-switch').onclick = function () { open(mode === 'register' ? 'login' : 'register'); };
  dialog.addEventListener('click', function (e) { if (e.target === dialog) { dialog.close(); } });
  dialog.querySelector('form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var form = e.target;
    var password = form.elements.password.value;
    var error = dialog.querySelector('#auth-error');
    if (mode === 'register' && password !== form.elements.confirm.value) { error.textContent = '两次密码不一致'; return; }
    var button = form.querySelector('[type=submit]');
    button.disabled = true;
    error.textContent = '';
    try {
      var data = await request('/api/auth/' + mode, {username: form.elements.username.value.trim(), password: password});
      form.reset(); dialog.close(); render(data.user);
    } catch (err) { error.textContent = err.message; }
    finally { button.disabled = false; }
  });
  var passwordDialog=document.createElement('dialog'),passwordEpoch=0,passwordSaving=false;
  passwordDialog.id='password-dialog';passwordDialog.className='auth-dialog password-dialog';
  passwordDialog.setAttribute('aria-labelledby','password-title');
  passwordDialog.innerHTML='<form id="password-form"><h2 id="password-title">修改密码</h2><div id="password-fields">'+
    '<label for="pw-current">当前密码<input id="pw-current" name="current" type="password" required maxlength="4096" autocomplete="current-password"></label>'+
    '<label for="pw-new">新密码<input id="pw-new" name="password" type="password" required maxlength="4096" autocomplete="new-password"></label>'+
    '<label for="pw-confirm">确认新密码<input id="pw-confirm" name="confirm" type="password" required maxlength="4096" autocomplete="new-password"></label></div>'+
    '<p id="password-message" role="status" aria-live="polite"></p><div class="password-actions"><button class="btn" type="submit">修改密码</button> <button class="btn-gray" type="button" id="password-cancel">取消</button></div></form>';
  document.body.append(passwordDialog);
  var passwordForm=passwordDialog.querySelector('form'),passwordMessage=passwordDialog.querySelector('#password-message'),passwordSubmit=passwordForm.querySelector('[type=submit]'),passwordCancel=passwordDialog.querySelector('#password-cancel');
  function openPassword(){
    if(!current)return;
    passwordEpoch++;passwordForm.reset();passwordMessage.textContent='';passwordSubmit.hidden=false;passwordSubmit.disabled=false;passwordCancel.disabled=false;passwordCancel.textContent='取消';passwordDialog.querySelector('#password-fields').hidden=false;
    if(!passwordDialog.open)passwordDialog.showModal();
  }
  passwordCancel.onclick=function(){if(!passwordSaving)passwordDialog.close();};
  passwordDialog.addEventListener('cancel',function(e){if(passwordSaving)e.preventDefault();});
  passwordDialog.addEventListener('click',function(e){if(e.target===passwordDialog&&!passwordSaving){var r=passwordDialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)passwordDialog.close();}});
  passwordDialog.addEventListener('close',function(){passwordEpoch++;passwordForm.reset();passwordMessage.textContent='';});
  passwordForm.onsubmit=async function(e){
    e.preventDefault();if(passwordSaving||!current)return;
    var f=passwordForm.elements,epoch=passwordEpoch,uid=current.id;
    if(f.password.value!==f.confirm.value){passwordMessage.textContent='两次新密码不一致';return;}
    passwordSaving=true;passwordSubmit.disabled=true;passwordCancel.disabled=true;passwordMessage.textContent='';
    try{
      await request('/api/profile/password',{current:f.current.value,password:f.password.value,confirm:f.confirm.value});
      if(epoch!==passwordEpoch||!current||current.id!==uid)return;
      passwordForm.reset();passwordDialog.querySelector('#password-fields').hidden=true;passwordSubmit.hidden=true;passwordCancel.textContent='完成';passwordMessage.textContent='密码已修改，其他旧会话已退出';
    }catch(err){if(epoch===passwordEpoch)passwordMessage.textContent=err.message;}
    finally{passwordSaving=false;passwordSubmit.disabled=false;passwordCancel.disabled=false;}
  };
  async function logoutAccount() {
    try { await request('/api/auth/logout', {}); render(null); }
    catch (err) { window.alert(err.message); }
  }
  var logout = document.getElementById('logout-btn');
  if (logout) { logout.onclick = logoutAccount; }
  window.TX91Auth = {open: open, user: function () { return current; }, refresh: async function () {
    try { var data = await request('/api/auth/me'); render(data.user); }
    catch (err) { render(null); document.querySelectorAll('#account-status, [data-account-status]').forEach(function (status) { status.textContent = '账号服务无法连接'; }); }
  }};
  window.TX91Auth.refresh();
})();

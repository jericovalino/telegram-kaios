/* Screen 3: two-factor (cloud password). Never logged, never persisted. */
window.App = window.App || {};

(function () {
  var input = null;
  var errorEl = null;
  var statusEl = null;
  var busy = false;

  function submit() {
    if (busy) return;
    var password = input.value || '';
    if (password.length === 0) {
      errorEl.textContent = 'Enter your Telegram password.';
      return;
    }
    busy = true;
    errorEl.textContent = '';
    statusEl.textContent = 'Checking...';

    App.api.verifyTwoFactor(password).then(function (res) {
      busy = false;
      input.value = '';
      if (res.status === 'authenticated') {
        App.state.setToken(res.sessionToken);
        App.state.data.loginToken = null;
        App.state.data.user = res.user;
        App.router.go('chats');
      }
    }, function (err) {
      busy = false;
      statusEl.textContent = '';
      errorEl.textContent = App.api.friendly(err);
      if (err.code === 'AUTH_REQUIRED' || err.code === 'CODE_EXPIRED') {
        App.router.go('login');
      }
    });
  }

  App.router.register('two-factor', {
    render: function (container) {
      App.router.setTitle('Password');
      App.softkeys.set('Back', 'OK', '');

      container.innerHTML =
        '<div class="form-screen">' +
        '  <div class="form-title">Two-step verification</div>' +
        '  <div class="form-hint">Enter your Telegram password.</div>' +
        '  <input id="password-input" class="text-input" type="password">' +
        '  <div id="password-error" class="form-error"></div>' +
        '  <div id="password-status" class="form-status"></div>' +
        '</div>';

      input = document.getElementById('password-input');
      errorEl = document.getElementById('password-error');
      statusEl = document.getElementById('password-status');
      busy = false;
      input.focus();
    },

    onKey: function (key) {
      if (key === 'Enter') {
        submit();
        return true;
      }
      if (key === 'SoftLeft' || key === 'Backspace') {
        App.router.go('login');
        return true;
      }
      return false;
    },

    destroy: function () {
      if (input) input.value = '';
      input = null;
      errorEl = null;
      statusEl = null;
    }
  });
})();

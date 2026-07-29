/* Screen 2: verification code entry. Never logs or persists the code. */
window.App = window.App || {};

(function () {
  var input = null;
  var errorEl = null;
  var statusEl = null;
  var hintEl = null;
  var viewParams = null;
  var busy = false;

  function resend() {
    if (busy) return;
    busy = true;
    errorEl.textContent = '';
    statusEl.textContent = 'Resending...';

    App.api.resendCode().then(function (res) {
      busy = false;
      statusEl.textContent = 'Code re-sent.';
      viewParams.codeType = res.codeType || '';
      viewParams.codeLength = res.codeLength || 0;
      hintEl.innerHTML = deliveryHint(viewParams);
    }, function (err) {
      busy = false;
      statusEl.textContent = '';
      errorEl.textContent = App.api.friendly(err);
      if (err.code === 'CODE_EXPIRED' || err.code === 'AUTH_REQUIRED') {
        App.router.go('login');
      }
    });
  }

  function handleAuthResult(res) {
    if (res.status === 'authenticated') {
      App.state.setToken(res.sessionToken);
      App.state.data.loginToken = null;
      App.state.data.user = res.user;
      App.router.go('chats');
    } else if (res.status === 'two_factor_required') {
      App.state.data.loginToken = res.loginToken;
      App.router.go('two-factor');
    }
  }

  function submit() {
    if (busy) return;
    var code = (input.value || '').replace(/\s+/g, '');
    if (!/^[0-9]{4,8}$/.test(code)) {
      errorEl.textContent = 'Enter the code you received.';
      return;
    }
    busy = true;
    errorEl.textContent = '';
    statusEl.textContent = 'Verifying...';

    App.api.verifyCode(code).then(function (res) {
      busy = false;
      handleAuthResult(res);
    }, function (err) {
      busy = false;
      statusEl.textContent = '';
      errorEl.textContent = App.api.friendly(err);
      if (err.code === 'CODE_EXPIRED' || err.code === 'AUTH_REQUIRED') {
        App.router.go('login');
      }
    });
  }

  App.router.register('verification', {
    render: function (container, params) {
      App.router.setTitle('Verification');
      App.softkeys.set('Back', 'OK', 'Resend');

      viewParams = params;
      container.innerHTML =
        '<div class="form-screen">' +
        '  <div class="form-title">Enter code</div>' +
        '  <div id="code-hint" class="form-hint">' + deliveryHint(params) + '</div>' +
        '  <input id="code-input" class="text-input" type="tel" maxlength="8" placeholder="12345">' +
        '  <div id="code-error" class="form-error"></div>' +
        '  <div id="code-status" class="form-status"></div>' +
        '</div>';

      input = document.getElementById('code-input');
      errorEl = document.getElementById('code-error');
      statusEl = document.getElementById('code-status');
      hintEl = document.getElementById('code-hint');
      busy = false;
      input.focus();
    },

    onKey: function (key) {
      if (key === 'Enter') {
        submit();
        return true;
      }
      if (key === 'SoftRight') {
        resend();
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
      hintEl = null;
      viewParams = null;
    }
  });

  function escapeHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function deliveryHint(params) {
    var where;
    switch (params.codeType) {
      case 'app':
        where = 'your Telegram app (message from the official Telegram chat)';
        break;
      case 'sms':
      case 'sms_word':
      case 'sms_phrase':
        where = 'SMS on ' + (params.phone ? escapeHtml(params.phone) : 'your phone');
        break;
      case 'call':
        where = 'a voice call to ' + (params.phone ? escapeHtml(params.phone) : 'your phone');
        break;
      case 'flash_call':
      case 'missed_call':
        where = 'a missed call — the code is the last digits of the caller number';
        break;
      case 'email':
        where = 'your login email';
        break;
      default:
        where = (params.phone ? escapeHtml(params.phone) : 'your account') +
          ' (check your Telegram app or SMS)';
    }
    var hint = 'Telegram sent the code via ' + where + '.';
    if (params.codeLength) {
      hint += ' It has ' + params.codeLength + ' digits.';
    }
    return hint;
  }
})();

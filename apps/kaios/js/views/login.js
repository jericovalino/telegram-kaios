/* Screen 1: phone number entry. */
window.App = window.App || {};

(function () {
  var input = null;
  var errorEl = null;
  var statusEl = null;
  var busy = false;

  function submit() {
    if (busy) return;
    var phone = (input.value || '').replace(/\s+/g, '');
    if (!/^\+?[0-9]{6,15}$/.test(phone)) {
      errorEl.textContent = 'Enter phone in international format, e.g. +14155550100';
      return;
    }
    busy = true;
    errorEl.textContent = '';
    statusEl.textContent = 'Requesting code...';

    App.api.requestLogin(phone).then(function (res) {
      busy = false;
      App.state.data.loginToken = res.loginToken;
      App.router.go('verification', {
        phone: phone,
        codeType: res.codeType || '',
        codeLength: res.codeLength || 0
      });
    }, function (err) {
      busy = false;
      statusEl.textContent = '';
      errorEl.textContent = App.api.friendly(err);
    });
  }

  App.router.register('login', {
    render: function (container) {
      App.router.setTitle('Telegram');
      App.softkeys.set('', 'OK', 'QR login');

      container.innerHTML =
        '<div class="form-screen">' +
        '  <div id="mock-banner" class="mock-banner hidden">MOCK MODE — not connected to Telegram</div>' +
        '  <div class="form-title">Sign in</div>' +
        '  <div class="form-hint">Enter your phone number in international format.</div>' +
        '  <input id="phone-input" class="text-input" type="tel" placeholder="+1 415 555 0100">' +
        '  <div id="login-error" class="form-error"></div>' +
        '  <div id="login-status" class="form-status"></div>' +
        '</div>';

      input = document.getElementById('phone-input');
      errorEl = document.getElementById('login-error');
      statusEl = document.getElementById('login-status');
      busy = false;
      input.focus();

      App.api.health().then(function (res) {
        var banner = document.getElementById('mock-banner');
        if (banner && res.mockTelegram) {
          banner.className = 'mock-banner';
        }
      }, function () {
        /* Health check is informational only. */
      });
    },

    onKey: function (key) {
      if (key === 'Enter') {
        submit();
        return true;
      }
      if (key === 'SoftRight') {
        App.router.go('qr-login');
        return true;
      }
      return false;
    },

    destroy: function () {
      input = null;
      errorEl = null;
      statusEl = null;
    }
  });
})();

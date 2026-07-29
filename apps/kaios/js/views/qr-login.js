/* QR login screen: shows a tg://login QR to scan with the official Telegram
 * app (Settings > Devices > Link Desktop Device). Polls the backend until
 * scanned, then continues to chats (or the 2FA screen). */
window.App = window.App || {};

(function () {
  var qrEl = null;
  var statusEl = null;
  var pollTimer = null;
  var starting = false;

  var POLL_MS = 2500;

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function handleResult(res) {
    if (res.status === 'authenticated') {
      stopPolling();
      App.state.setToken(res.sessionToken);
      App.state.data.loginToken = null;
      App.state.data.user = res.user;
      App.router.go('chats');
      return true;
    }
    if (res.status === 'two_factor_required') {
      stopPolling();
      App.state.data.loginToken = res.loginToken;
      App.router.go('two-factor');
      return true;
    }
    return false;
  }

  function poll() {
    App.api.qrStatus().then(function (res) {
      if (handleResult(res)) return;
      if (res.status === 'pending' && res.qrSvg && qrEl) {
        // Telegram rotates the login token every ~30s; keep the QR fresh.
        if (qrEl.getAttribute('data-svg') !== res.qrSvg) {
          qrEl.setAttribute('data-svg', res.qrSvg);
          qrEl.innerHTML = res.qrSvg;
        }
      }
    }, function (err) {
      stopPolling();
      if (statusEl) {
        statusEl.textContent = App.api.friendly(err) + ' Press OK to retry.';
      }
    });
  }

  function start() {
    if (starting) return;
    starting = true;
    stopPolling();
    statusEl.textContent = 'Loading QR code...';
    qrEl.innerHTML = '';
    qrEl.removeAttribute('data-svg');

    App.api.qrStart().then(function (res) {
      starting = false;
      App.state.data.loginToken = res.loginToken;
      qrEl.setAttribute('data-svg', res.qrSvg);
      qrEl.innerHTML = res.qrSvg;
      statusEl.textContent =
        'Open Telegram on your phone: Settings > Devices > Link Desktop Device, then scan.';
      pollTimer = setInterval(poll, POLL_MS);
    }, function (err) {
      starting = false;
      statusEl.textContent = App.api.friendly(err) + ' Press OK to retry.';
    });
  }

  App.router.register('qr-login', {
    render: function (container) {
      App.router.setTitle('QR login');
      App.softkeys.set('Back', 'Retry', '');

      container.innerHTML =
        '<div class="form-screen qr-screen">' +
        '  <div id="qr-box" class="qr-box"></div>' +
        '  <div id="qr-status" class="form-status"></div>' +
        '</div>';

      qrEl = document.getElementById('qr-box');
      statusEl = document.getElementById('qr-status');
      start();
    },

    onKey: function (key) {
      if (key === 'Enter') {
        start();
        return true;
      }
      if (key === 'SoftLeft' || key === 'Backspace') {
        stopPolling();
        App.router.go('login');
        return true;
      }
      return false;
    },

    destroy: function () {
      stopPolling();
      starting = false;
      qrEl = null;
      statusEl = null;
    }
  });
})();

/* App entry point: restore session if present, otherwise go to login. */
(function () {
  App.router.register('offline', {
    render: function (container) {
      App.router.setTitle('Telegram');
      App.softkeys.set('', 'Retry', '');
      container.innerHTML =
        '<div class="centered-note">No connection.<br><br>Press OK to retry.</div>';
    },
    onKey: function (key) {
      if (key === 'Enter') {
        boot();
        return true;
      }
      return false;
    }
  });

  function boot() {
    var token = App.state.loadToken();
    if (!token) {
      App.router.go('login');
      return;
    }
    // Validate the stored session against the backend.
    App.api.getCurrentUser().then(function (res) {
      App.state.data.user = res.user;
      App.router.go('chats');
    }, function (err) {
      if (err.code === 'NETWORK_ERROR') {
        // Keep the token — the session may still be valid once we're online.
        App.router.go('offline');
      } else {
        App.state.clearAuth();
        App.router.go('login');
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();

/* Screen 6: options. Up/Down to move, Enter activates the item
 * (theme toggles in place), SoftRight or Backspace goes back to chats. */
window.App = window.App || {};

(function () {
  var container = null;

  var WALLPAPER_NAMES = {
    none: 'Off',
    paris: 'Paris',
    math: 'Math',
    festive: 'Festive'
  };

  function themeLabel() {
    return 'Theme: ' + (App.theme.current() === 'dark' ? 'Dark' : 'Light');
  }

  function wallpaperLabel() {
    return 'Chat background: ' + WALLPAPER_NAMES[App.theme.wallpaper()];
  }

  function renderList() {
    container.innerHTML =
      '<ul>' +
      '<li class="list-item" data-action="new-chat">' +
      '  <div class="item-title">New chat</div>' +
      '  <div class="item-sub">Start a conversation from contacts</div>' +
      '</li>' +
      '<li class="list-item" data-action="theme">' +
      '  <div class="item-title" id="theme-label">' + themeLabel() + '</div>' +
      '  <div class="item-sub">Press OK to switch</div>' +
      '</li>' +
      '<li class="list-item" data-action="wallpaper">' +
      '  <div class="item-title" id="wallpaper-label">' + wallpaperLabel() + '</div>' +
      '  <div class="item-sub">Press OK to cycle</div>' +
      '</li>' +
      '<li class="list-item" data-action="logout">' +
      '  <div class="item-title">Log out</div>' +
      '</li>' +
      '</ul>';
    var items = container.querySelectorAll('.list-item');
    App.focus.register(Array.prototype.slice.call(items));
  }

  function activateSelected() {
    var item = App.focus.current();
    if (!item) return;
    switch (item.getAttribute('data-action')) {
      case 'new-chat':
        App.router.go('contacts');
        break;
      case 'theme':
        App.theme.toggle();
        document.getElementById('theme-label').textContent = themeLabel();
        break;
      case 'wallpaper':
        App.theme.cycleWallpaper();
        document.getElementById('wallpaper-label').textContent = wallpaperLabel();
        break;
      case 'logout':
        logout();
        break;
    }
  }

  function logout() {
    if (!window.confirm('Log out of Telegram?')) return;
    App.api.logout().then(done, done);
    function done() {
      App.state.clearAuth();
      App.router.go('login');
    }
  }

  App.router.register('settings', {
    render: function (el) {
      container = el;
      App.router.setTitle('Options');
      App.softkeys.set('', 'Select', 'Back');
      renderList();
    },

    onKey: function (key) {
      switch (key) {
        case 'ArrowUp':
          App.focus.previous();
          return true;
        case 'ArrowDown':
          App.focus.next();
          return true;
        case 'Enter':
          activateSelected();
          return true;
        case 'SoftRight':
        case 'Backspace':
          App.router.go('chats');
          return true;
        default:
          return false;
      }
    },

    destroy: function () {
      container = null;
    }
  });
})();

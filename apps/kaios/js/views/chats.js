/* Screen 4: chat list. Up/Down to move, Enter opens, SoftLeft refreshes,
 * SoftRight logs out (with confirm). */
window.App = window.App || {};

(function () {
  var container = null;
  var loading = false;

  function formatTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var now = new Date();
    if (d.toDateString() === now.toDateString()) {
      var h = d.getHours();
      var m = d.getMinutes();
      return (h < 10 ? '0' + h : h) + ':' + (m < 10 ? '0' + m : m);
    }
    return (d.getMonth() + 1) + '/' + d.getDate();
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function renderList() {
    var chats = App.state.data.chats;
    if (chats.length === 0) {
      container.innerHTML = '<div class="centered-note">No conversations yet.</div>';
      App.focus.register([]);
      return;
    }
    var html = '<ul id="chat-list">';
    for (var i = 0; i < chats.length; i++) {
      var c = chats[i];
      html +=
        '<li class="list-item" data-index="' + i + '">' +
        '  <div class="item-title">' +
        (c.unreadCount > 0 ? '<span class="badge">' + c.unreadCount + '</span>' : '') +
        '    <span class="item-meta">' + formatTime(c.timestamp) + '</span>' +
        escapeHtml(c.title) +
        '  </div>' +
        '  <div class="item-sub">' + escapeHtml(c.lastMessage || '') + '</div>' +
        '</li>';
    }
    html += '</ul>';
    container.innerHTML = html;

    var items = container.querySelectorAll('.list-item');
    App.focus.register(Array.prototype.slice.call(items));
  }

  function load(showSpinner) {
    if (loading) return;
    loading = true;
    if (showSpinner) {
      container.innerHTML = '<div class="centered-note">Loading chats...</div>';
    }
    App.api.getChats().then(function (res) {
      loading = false;
      App.state.data.chats = res.chats || [];
      renderList();
    }, function (err) {
      loading = false;
      container.innerHTML =
        '<div class="centered-note">' + App.api.friendly(err) +
        '<br><br>Press Refresh to retry.</div>';
      App.focus.register([]);
    });
  }

  function openSelected() {
    var idx = App.focus.currentIndex();
    if (idx < 0) return;
    var chat = App.state.data.chats[idx];
    if (chat) {
      App.state.data.currentChat = chat;
      App.router.go('messages', { chat: chat });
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

  App.router.register('chats', {
    render: function (el) {
      container = el;
      App.router.setTitle('Telegram');
      App.softkeys.set('Refresh', 'Open', 'Logout');
      if (App.state.data.chats.length > 0) {
        renderList();
      } else {
        load(true);
      }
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
          openSelected();
          return true;
        case 'SoftLeft':
          App.state.data.chats = [];
          load(true);
          return true;
        case 'SoftRight':
          logout();
          return true;
        default:
          return false;
      }
    },

    destroy: function () {
      container = null;
      loading = false;
    }
  });
})();

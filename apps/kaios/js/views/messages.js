/* Screen 5: message history for one chat.
 * Up/Down scrolls through messages, Enter/center opens compose,
 * SoftLeft loads older messages, SoftRight refreshes, Backspace goes back. */
window.App = window.App || {};

(function () {
  var container = null;
  var loading = false;

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function formatTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var h = d.getHours();
    var m = d.getMinutes();
    return (h < 10 ? '0' + h : h) + ':' + (m < 10 ? '0' + m : m);
  }

  function renderList(focusLast) {
    var msgs = App.state.data.messages;
    if (msgs.length === 0) {
      container.innerHTML = '<div class="centered-note">No messages.</div>';
      App.focus.register([]);
      return;
    }
    var html = '';
    for (var i = 0; i < msgs.length; i++) {
      var msg = msgs[i];
      html +=
        '<div class="msg ' + (msg.isOutgoing ? 'msg-out' : 'msg-in') + '" data-index="' + i + '">' +
        (!msg.isOutgoing && msg.senderName
          ? '<div class="msg-sender">' + escapeHtml(msg.senderName) + '</div>'
          : '') +
        '  <div class="msg-text">' + escapeHtml(msg.text) + '</div>' +
        '  <div class="msg-time">' + formatTime(msg.timestamp) + '</div>' +
        '</div>';
    }
    html += '<div style="clear:both"></div>';
    container.innerHTML = html;

    var items = Array.prototype.slice.call(container.querySelectorAll('.msg'));
    App.focus.register(items, focusLast ? items.length - 1 : 0);
  }

  function load(refresh) {
    if (loading) return;
    loading = true;
    var chat = App.state.data.currentChat;
    if (refresh) {
      container.innerHTML = '<div class="centered-note">Loading...</div>';
    }
    App.api.getMessages(chat.id, null).then(function (res) {
      loading = false;
      App.state.data.messages = res.messages || [];
      App.state.data.nextBeforeId = res.nextBeforeId || '';
      renderList(true);
    }, function (err) {
      loading = false;
      container.innerHTML =
        '<div class="centered-note">' + App.api.friendly(err) + '</div>';
      App.focus.register([]);
    });
  }

  function loadOlder() {
    if (loading) return;
    var beforeId = App.state.data.nextBeforeId;
    if (!beforeId) return;
    loading = true;
    var chat = App.state.data.currentChat;
    App.api.getMessages(chat.id, beforeId).then(function (res) {
      loading = false;
      var older = res.messages || [];
      App.state.data.messages = older.concat(App.state.data.messages);
      App.state.data.nextBeforeId = res.nextBeforeId || '';
      renderList(false);
    }, function () {
      loading = false;
    });
  }

  App.router.register('messages', {
    render: function (el, params) {
      container = el;
      el.classList.add('chat-view');
      var chat = params.chat || App.state.data.currentChat;
      App.state.data.currentChat = chat;
      App.router.setTitle(chat ? chat.title : 'Messages');
      App.softkeys.set('Older', 'Write', 'Refresh');

      if (params.keepMessages && App.state.data.messages.length > 0) {
        renderList(true);
      } else {
        App.state.data.messages = [];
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
          App.router.go('compose');
          return true;
        case 'SoftLeft':
          loadOlder();
          return true;
        case 'SoftRight':
          load(true);
          return true;
        case 'Backspace':
          App.router.go('chats');
          return true;
        default:
          return false;
      }
    },

    destroy: function () {
      if (container) {
        container.classList.remove('chat-view');
      }
      container = null;
      loading = false;
    }
  });
})();

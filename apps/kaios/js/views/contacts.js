/* Screen 7: contact picker for starting a new conversation.
 * Up/Down to move, Enter opens a chat with the contact, SoftLeft refreshes,
 * SoftRight or Backspace goes back to the chat list.
 * A private conversation IS the contact's peer — opening one just navigates
 * to the messages view; the first sent message creates the dialog. */
window.App = window.App || {};

(function () {
  var container = null;
  var loading = false;
  var contacts = [];

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function displayName(c) {
    var name = ((c.firstName || '') + ' ' + (c.lastName || '')).replace(/^\s+|\s+$/g, '');
    return name || c.username || c.phoneNumber || 'Unknown';
  }

  function renderList() {
    if (contacts.length === 0) {
      container.innerHTML = '<div class="centered-note">No contacts.</div>';
      App.focus.register([]);
      return;
    }
    var html = '<ul id="contact-list">';
    for (var i = 0; i < contacts.length; i++) {
      var c = contacts[i];
      var sub = c.username ? '@' + c.username : (c.phoneNumber || '');
      html +=
        '<li class="list-item" data-index="' + i + '">' +
        '  <div class="item-title">' + escapeHtml(displayName(c)) + '</div>' +
        (sub ? '  <div class="item-sub">' + escapeHtml(sub) + '</div>' : '') +
        '</li>';
    }
    html += '</ul>';
    container.innerHTML = html;

    var items = container.querySelectorAll('.list-item');
    App.focus.register(Array.prototype.slice.call(items));
  }

  function load() {
    if (loading) return;
    loading = true;
    container.innerHTML = '<div class="centered-note">Loading contacts...</div>';
    App.api.getContacts().then(function (res) {
      loading = false;
      contacts = res.contacts || [];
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
    var contact = contacts[idx];
    if (!contact) return;
    // Reuse the existing chat when one is already in the list, so its
    // title and unread count carry over.
    var chat = null;
    var chats = App.state.data.chats;
    for (var i = 0; i < chats.length; i++) {
      if (chats[i].id === contact.id) {
        chat = chats[i];
        break;
      }
    }
    if (!chat) {
      chat = {
        id: contact.id,
        title: displayName(contact),
        lastMessage: '',
        timestamp: '',
        unreadCount: 0
      };
      // Not in the cached list yet — drop the cache so the chat list
      // refetches (and picks up the new conversation) on the way back.
      App.state.data.chats = [];
    }
    App.state.data.currentChat = chat;
    App.router.go('messages', { chat: chat });
  }

  App.router.register('contacts', {
    render: function (el) {
      container = el;
      App.router.setTitle('New Chat');
      App.softkeys.set('Refresh', 'Open', 'Back');
      load();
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
          load();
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
      loading = false;
      contacts = [];
    }
  });
})();

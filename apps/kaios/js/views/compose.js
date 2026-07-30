/* Screen 6: compose a text message for the current chat. */
window.App = window.App || {};

(function () {
  var input = null;
  var statusEl = null;
  var busy = false;
  var MAX_LENGTH = 4096; // Telegram text message limit

  function send() {
    if (busy) return;
    var text = (input.value || '').replace(/^\s+|\s+$/g, '');
    if (text.length === 0) {
      statusEl.textContent = 'Message is empty.';
      return;
    }
    if (text.length > MAX_LENGTH) {
      statusEl.textContent = 'Message too long.';
      return;
    }
    busy = true;
    statusEl.textContent = 'Sending...';

    var chat = App.state.data.currentChat;
    App.api.sendMessage(chat.id, text).then(function (res) {
      busy = false;
      statusEl.textContent = 'Sent';
      App.state.data.composeDraft = '';
      if (res.message) {
        App.state.data.messages.push(res.message);
      }
      App.router.go('messages', { chat: chat, keepMessages: true });
    }, function (err) {
      busy = false;
      statusEl.textContent = App.api.friendly(err) || 'Failed to send';
    });
  }

  App.router.register('compose', {
    render: function (container) {
      var chat = App.state.data.currentChat;
      App.router.setTitle('To: ' + (chat ? chat.title : ''));
      App.softkeys.set('Cancel', 'Send', 'Attach');

      container.innerHTML =
        '<div class="form-screen">' +
        '  <textarea id="compose-input" class="text-input" rows="4"' +
        '    maxlength="' + MAX_LENGTH + '" placeholder="Type a message"></textarea>' +
        '  <div id="compose-status" class="form-status"></div>' +
        '</div>';

      input = document.getElementById('compose-input');
      statusEl = document.getElementById('compose-status');
      // Restore the draft stashed when hopping to the attach screen.
      input.value = App.state.data.composeDraft || '';
      busy = false;
      input.focus();
    },

    onKey: function (key) {
      if (key === 'Enter') {
        send();
        return true;
      }
      if (key === 'SoftRight') {
        App.state.data.composeDraft = input.value;
        App.router.go('attach');
        return true;
      }
      if (key === 'SoftLeft' || key === 'Backspace') {
        App.state.data.composeDraft = '';
        App.router.go('messages', { keepMessages: true });
        return true;
      }
      return false;
    },

    destroy: function () {
      input = null;
      statusEl = null;
    }
  });
})();

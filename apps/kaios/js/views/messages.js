/* Screen 5: message history for one chat.
 * Up/Down scrolls through messages, Enter/center opens compose,
 * SoftLeft loads older messages, SoftRight refreshes, Backspace goes back. */
window.App = window.App || {};

(function () {
  var container = null;
  var loading = false;
  /* message id -> blob object URL for a downloaded preview */
  var previewUrls = {};
  /* bumped to abandon in-flight preview downloads after re-render/destroy */
  var loadToken = 0;

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  var MEDIA_LABELS = {
    photo: 'Photo',
    video: 'Video',
    sticker: 'Sticker',
    voice: 'Voice message',
    audio: 'Audio',
    file: 'File',
    location: 'Location',
    contact: 'Contact',
    other: 'Media'
  };

  function formatSize(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function mediaHtml(msg, index) {
    var media = msg.media;
    if (!media) return '';
    var label = MEDIA_LABELS[media.kind] || MEDIA_LABELS.other;
    if (media.hasPreview) {
      // The img gets its src later, from a blob downloaded with auth headers
      // (a plain src URL cannot carry the Authorization header).
      return (
        '<div class="msg-media">' +
        '<img data-media-index="' + index + '" alt="">' +
        '<span class="msg-media-note">' + escapeHtml(label) + '</span>' +
        '</div>'
      );
    }
    var detail = label;
    if (media.fileName) detail += ': ' + media.fileName;
    var size = formatSize(media.fileSize);
    if (size) detail += ' (' + size + ')';
    return '<div class="msg-attachment">' + escapeHtml('[' + detail + ']') + '</div>';
  }

  /* Downloads previews one at a time (KaiOS devices are slow and
   * memory-poor; parallel downloads stall the UI). */
  function loadPreviews() {
    var token = ++loadToken;
    var chat = App.state.data.currentChat;
    var queue = Array.prototype.slice.call(
      container.querySelectorAll('img[data-media-index]')
    );

    function next() {
      if (token !== loadToken || queue.length === 0) return;
      var img = queue.shift();
      var msg = App.state.data.messages[Number(img.getAttribute('data-media-index'))];
      if (!msg) {
        next();
        return;
      }
      if (previewUrls[msg.id]) {
        img.src = previewUrls[msg.id];
        img.parentNode.className = 'msg-media loaded';
        next();
        return;
      }
      App.api.getMediaPreview(chat.id, msg.id).then(function (blob) {
        if (token !== loadToken) return;
        var url = URL.createObjectURL(blob);
        previewUrls[msg.id] = url;
        img.src = url;
        img.parentNode.className = 'msg-media loaded';
        next();
      }, function () {
        if (token !== loadToken) return;
        img.parentNode.className = 'msg-media failed';
        next();
      });
    }
    next();
  }

  function releasePreviews() {
    loadToken++;
    for (var id in previewUrls) {
      URL.revokeObjectURL(previewUrls[id]);
    }
    previewUrls = {};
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
        mediaHtml(msg, i) +
        (msg.text ? '  <div class="msg-text">' + escapeHtml(msg.text) + '</div>' : '') +
        '  <div class="msg-time">' + formatTime(msg.timestamp) + '</div>' +
        '</div>';
    }
    html += '<div style="clear:both"></div>';
    container.innerHTML = html;

    var items = Array.prototype.slice.call(container.querySelectorAll('.msg'));
    App.focus.register(items, focusLast ? items.length - 1 : 0);
    loadPreviews();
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
      releasePreviews();
      if (container) {
        container.classList.remove('chat-view');
      }
      container = null;
      loading = false;
    }
  });
})();

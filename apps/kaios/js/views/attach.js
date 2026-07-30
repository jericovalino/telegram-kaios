/* Screen 7: pick a photo from device storage and send it to the current chat.
 * Two modes: 'list' (photos on the phone, newest first) and 'confirm'
 * (preview + optional caption + upload progress).
 * On desktop (no DeviceStorage API) falls back to an <input type="file">. */
window.App = window.App || {};

(function () {
  var MAX_BYTES = 10 * 1024 * 1024; // keep in sync with shared MAX_MEDIA_BYTES
  var MAX_CAPTION = 1024; // Telegram caption limit
  var MAX_LISTED = 100;

  var container = null;
  var mode = 'list';
  var files = [];
  var selected = null;
  var previewUrl = null;
  var captionInput = null;
  var statusEl = null;
  var busy = false;
  /* bumped to abandon an in-flight storage enumeration after destroy */
  var loadToken = 0;

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function basename(path) {
    var s = String(path || '');
    var i = s.lastIndexOf('/');
    return i >= 0 ? s.slice(i + 1) : s;
  }

  function formatSize(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function isPhoto(file) {
    if (!file) return false;
    if (file.type === 'image/jpeg' || file.type === 'image/png') return true;
    return /\.(jpe?g|png)$/i.test(file.name || '');
  }

  function modifiedAt(file) {
    // DeviceStorage files carry lastModifiedDate (Date); desktop File
    // objects carry lastModified (ms number).
    if (file.lastModifiedDate) return file.lastModifiedDate.getTime();
    return file.lastModified || 0;
  }

  /* Enumerates every 'pictures' storage (internal + SD card). Calls done()
   * with the photo files, or with null when DeviceStorage is unavailable. */
  function listPhotos(done) {
    var token = ++loadToken;
    if (!navigator.getDeviceStorages) {
      done(null);
      return;
    }
    var storages = navigator.getDeviceStorages('pictures');
    if (!storages || storages.length === 0) {
      done([]);
      return;
    }
    var result = [];
    var remaining = storages.length;
    function finishOne() {
      remaining--;
      if (remaining === 0 && token === loadToken) done(result);
    }
    for (var i = 0; i < storages.length; i++) {
      (function (storage) {
        var cursor;
        try {
          cursor = storage.enumerate();
        } catch (e) {
          finishOne();
          return;
        }
        cursor.onsuccess = function () {
          if (token !== loadToken) return;
          var file = cursor.result;
          if (!file) {
            finishOne();
            return;
          }
          if (isPhoto(file)) result.push(file);
          cursor.continue();
        };
        cursor.onerror = function () {
          if (token === loadToken) finishOne();
        };
      })(storages[i]);
    }
  }

  // ---------- List mode ----------

  function renderListScreen() {
    mode = 'list';
    App.router.setTitle('Attach photo');
    App.softkeys.set('Back', 'Select', '');
    container.innerHTML = '<div class="centered-note">Loading photos...</div>';
    App.focus.register([]);

    listPhotos(function (found) {
      if (!container || mode !== 'list') return;
      if (found === null) {
        renderFilePicker();
        return;
      }
      found.sort(function (a, b) { return modifiedAt(b) - modifiedAt(a); });
      files = found.slice(0, MAX_LISTED);
      renderPhotoList();
    });
  }

  function renderPhotoList() {
    if (files.length === 0) {
      container.innerHTML = '<div class="centered-note">No photos on this phone.</div>';
      App.focus.register([]);
      return;
    }
    var html = '<ul>';
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      html +=
        '<li class="list-item" data-index="' + i + '">' +
        '  <div class="item-title">' + escapeHtml(basename(f.name) || 'photo') + '</div>' +
        '  <div class="item-sub">' + escapeHtml(formatSize(f.size)) + '</div>' +
        '</li>';
    }
    html += '</ul>';
    container.innerHTML = html;
    var items = container.querySelectorAll('.list-item');
    App.focus.register(Array.prototype.slice.call(items));
  }

  /* Desktop fallback: no DeviceStorage, use a hidden file input instead. */
  function renderFilePicker() {
    files = [];
    container.innerHTML =
      '<ul>' +
      '  <li class="list-item" id="attach-pick">' +
      '    <div class="item-title">Choose a photo...</div>' +
      '    <div class="item-sub">Opens the file browser</div>' +
      '  </li>' +
      '</ul>' +
      '<input type="file" id="attach-file-input" class="hidden"' +
      '  accept="image/jpeg,image/png">';
    var fileInput = document.getElementById('attach-file-input');
    fileInput.addEventListener('change', function () {
      var f = fileInput.files && fileInput.files[0];
      if (f && isPhoto(f)) select(f);
    });
    App.focus.register([document.getElementById('attach-pick')]);
  }

  function openSelected() {
    var picker = document.getElementById('attach-file-input');
    if (picker) {
      picker.click();
      return;
    }
    var idx = App.focus.currentIndex();
    if (idx >= 0 && files[idx]) select(files[idx]);
  }

  // ---------- Confirm mode ----------

  function select(file) {
    selected = file;
    mode = 'confirm';
    App.router.setTitle('Send photo');
    App.softkeys.set('Back', 'Send', '');

    previewUrl = URL.createObjectURL(file);
    container.innerHTML =
      '<div class="form-screen">' +
      '  <div class="attach-preview"><img id="attach-img" alt=""></div>' +
      '  <input id="attach-caption" class="text-input" type="text"' +
      '    maxlength="' + MAX_CAPTION + '" placeholder="Caption (optional)">' +
      '  <div id="attach-status" class="form-status"></div>' +
      '</div>';
    document.getElementById('attach-img').src = previewUrl;
    captionInput = document.getElementById('attach-caption');
    statusEl = document.getElementById('attach-status');
    statusEl.textContent =
      (basename(file.name) || 'photo') + ' (' + formatSize(file.size) + ')';
    App.focus.register([]);
    busy = false;
    captionInput.focus();
  }

  function releasePreview() {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = null;
    }
    selected = null;
    captionInput = null;
    statusEl = null;
  }

  function send() {
    if (busy || !selected) return;
    if (selected.size > MAX_BYTES) {
      statusEl.textContent = 'File is too large.';
      return;
    }
    busy = true;
    statusEl.textContent = 'Sending... 0%';

    var chat = App.state.data.currentChat;
    var caption = (captionInput.value || '').replace(/^\s+|\s+$/g, '');
    App.api.sendMedia(chat.id, selected, caption, function (pct) {
      if (statusEl) statusEl.textContent = 'Sending... ' + pct + '%';
    }).then(function (res) {
      busy = false;
      App.state.data.composeDraft = '';
      if (res.message) {
        App.state.data.messages.push(res.message);
      }
      App.router.go('messages', { chat: chat, keepMessages: true });
    }, function (err) {
      busy = false;
      if (statusEl) statusEl.textContent = App.api.friendly(err) || 'Failed to send';
    });
  }

  App.router.register('attach', {
    render: function (el) {
      container = el;
      files = [];
      busy = false;
      renderListScreen();
    },

    onKey: function (key) {
      if (mode === 'confirm') {
        if (key === 'Enter') {
          send();
          return true;
        }
        if (key === 'SoftLeft' || key === 'Backspace') {
          if (busy) return true; // ignore navigation while uploading
          releasePreview();
          renderListScreen();
          return true;
        }
        return false;
      }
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
        case 'Backspace':
          App.router.go('compose');
          return true;
        default:
          return false;
      }
    },

    destroy: function () {
      loadToken++;
      releasePreview();
      container = null;
      files = [];
      busy = false;
      mode = 'list';
    }
  });
})();

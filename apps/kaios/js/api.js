/* API client for the backend.
 * Uses XMLHttpRequest (not fetch) for maximum compatibility across KaiOS
 * versions and to get timeout support. Promise exists on Gecko 48.
 * Every function resolves with parsed JSON or rejects with
 * { code: string, message: string } — never a raw exception.
 */
window.App = window.App || {};

App.api = (function () {
  function request(method, path, body) {
    return new Promise(function (resolve, reject) {
      // mozSystem bypasses same-origin policy on KaiOS privileged apps
      // (requires the systemXHR permission). The options object is
      // ignored by non-Gecko/desktop browsers, so this is safe everywhere.
      var xhr = new XMLHttpRequest({ mozSystem: true, mozAnon: true });
      xhr.open(method, App.config.API_BASE_URL + path, true);
      xhr.timeout = App.config.REQUEST_TIMEOUT_MS;
      xhr.setRequestHeader('Content-Type', 'application/json');
      if (App.state.data.sessionToken) {
        xhr.setRequestHeader('Authorization', 'Bearer ' + App.state.data.sessionToken);
      }

      xhr.onload = function () {
        var json = null;
        try {
          json = xhr.responseText ? JSON.parse(xhr.responseText) : {};
        } catch (e) {
          reject({ code: 'UNKNOWN_ERROR', message: 'Bad server response.' });
          return;
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(json);
          return;
        }
        var err = (json && json.error) || {
          code: 'UNKNOWN_ERROR',
          message: 'Request failed.'
        };
        if (err.code === 'AUTH_REQUIRED') {
          App.state.clearAuth();
          App.router.go('login');
        }
        reject(err);
      };

      xhr.onerror = function () {
        reject({ code: 'NETWORK_ERROR', message: 'No connection. Check your network.' });
      };
      xhr.ontimeout = function () {
        reject({ code: 'NETWORK_ERROR', message: 'Request timed out. Try again.' });
      };

      xhr.send(body ? JSON.stringify(body) : null);
    });
  }

  /* Short human-readable message for any error object from request(). */
  function friendly(err) {
    var messages = {
      AUTH_REQUIRED: 'Please log in again.',
      INVALID_PHONE: 'Invalid phone number.',
      INVALID_CODE: 'Wrong code. Try again.',
      CODE_EXPIRED: 'Code expired. Start over.',
      INVALID_PASSWORD: 'Wrong password.',
      CHAT_NOT_FOUND: 'Chat not found.',
      MEDIA_TOO_LARGE: 'File is too large.',
      MESSAGE_SEND_FAILED: 'Failed to send.',
      NETWORK_ERROR: (err && err.message) || 'Network error.',
      RATE_LIMITED: 'Too many attempts. Wait a bit.',
      NOT_ALLOWED: 'This server is private.',
      TELEGRAM_ERROR: 'Telegram error. Try again.'
    };
    return (err && messages[err.code]) || 'Something went wrong.';
  }

  return {
    friendly: friendly,

    requestLogin: function (phoneNumber) {
      return request('POST', '/auth/request-code', { phoneNumber: phoneNumber });
    },
    health: function () {
      return request('GET', '/health', null);
    },
    qrStart: function () {
      return request('POST', '/auth/qr/start', {});
    },
    qrStatus: function () {
      return request('POST', '/auth/qr/status', {
        loginToken: App.state.data.loginToken
      });
    },
    resendCode: function () {
      return request('POST', '/auth/resend-code', {
        loginToken: App.state.data.loginToken
      });
    },
    verifyCode: function (code) {
      return request('POST', '/auth/verify-code', {
        loginToken: App.state.data.loginToken,
        code: code
      });
    },
    verifyTwoFactor: function (password) {
      return request('POST', '/auth/verify-2fa', {
        loginToken: App.state.data.loginToken,
        password: password
      });
    },
    getCurrentUser: function () {
      return request('GET', '/auth/me');
    },
    logout: function () {
      return request('POST', '/auth/logout');
    },
    getChats: function () {
      return request('GET', '/chats');
    },
    getContacts: function () {
      return request('GET', '/contacts');
    },
    getMessages: function (chatId, beforeId) {
      var query = '?limit=' + App.config.CHAT_PAGE_SIZE;
      if (beforeId) query += '&beforeId=' + encodeURIComponent(beforeId);
      return request('GET', '/chats/' + encodeURIComponent(chatId) + '/messages' + query);
    },
    sendMessage: function (chatId, text) {
      return request('POST', '/chats/' + encodeURIComponent(chatId) + '/messages', {
        text: text
      });
    },
    /* Uploads a photo as a raw binary body (the JSON request() helper cannot
     * carry blobs). onProgress, when given, receives 0-100 percentages. */
    sendMedia: function (chatId, blob, caption, onProgress) {
      return new Promise(function (resolve, reject) {
        var xhr = new XMLHttpRequest({ mozSystem: true, mozAnon: true });
        var url =
          App.config.API_BASE_URL + '/chats/' + encodeURIComponent(chatId) + '/media';
        xhr.open('POST', url, true);
        xhr.timeout = App.config.UPLOAD_TIMEOUT_MS;
        xhr.setRequestHeader('Content-Type', blob.type || 'image/jpeg');
        if (caption) {
          // URL-encoded: header values must be ASCII, captions rarely are.
          xhr.setRequestHeader('X-Caption', encodeURIComponent(caption));
        }
        if (App.state.data.sessionToken) {
          xhr.setRequestHeader('Authorization', 'Bearer ' + App.state.data.sessionToken);
        }
        if (xhr.upload && onProgress) {
          xhr.upload.onprogress = function (e) {
            if (e.lengthComputable && e.total > 0) {
              onProgress(Math.round((e.loaded / e.total) * 100));
            }
          };
        }

        xhr.onload = function () {
          var json = null;
          try {
            json = xhr.responseText ? JSON.parse(xhr.responseText) : {};
          } catch (e) {
            reject({ code: 'UNKNOWN_ERROR', message: 'Bad server response.' });
            return;
          }
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(json);
            return;
          }
          var err = (json && json.error) || {
            code: 'UNKNOWN_ERROR',
            message: 'Request failed.'
          };
          if (err.code === 'AUTH_REQUIRED') {
            App.state.clearAuth();
            App.router.go('login');
          }
          reject(err);
        };

        xhr.onerror = function () {
          reject({ code: 'NETWORK_ERROR', message: 'No connection. Check your network.' });
        };
        xhr.ontimeout = function () {
          reject({ code: 'NETWORK_ERROR', message: 'Upload timed out. Try again.' });
        };

        xhr.send(blob);
      });
    },
    /* Downloads a message's image preview. Resolves with a Blob (the JSON
     * request() helper cannot carry binary bodies). */
    getMediaPreview: function (chatId, messageId) {
      return new Promise(function (resolve, reject) {
        var xhr = new XMLHttpRequest({ mozSystem: true, mozAnon: true });
        xhr.open(
          'GET',
          App.config.API_BASE_URL +
            '/chats/' + encodeURIComponent(chatId) +
            '/messages/' + encodeURIComponent(messageId) + '/media',
          true
        );
        xhr.responseType = 'blob';
        xhr.timeout = App.config.REQUEST_TIMEOUT_MS;
        if (App.state.data.sessionToken) {
          xhr.setRequestHeader('Authorization', 'Bearer ' + App.state.data.sessionToken);
        }
        xhr.onload = function () {
          if (xhr.status >= 200 && xhr.status < 300 && xhr.response) {
            resolve(xhr.response);
          } else {
            reject({ code: 'MEDIA_NOT_FOUND', message: 'No preview available.' });
          }
        };
        xhr.onerror = xhr.ontimeout = function () {
          reject({ code: 'NETWORK_ERROR', message: 'No connection. Check your network.' });
        };
        xhr.send(null);
      });
    }
  };
})();

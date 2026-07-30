/* In-memory app state + session token persistence.
 * Only the opaque session token is persisted (localStorage).
 * Never store passwords or verification codes here.
 */
window.App = window.App || {};

App.state = (function () {
  var TOKEN_KEY = 'tg_session_token';

  var state = {
    sessionToken: null,
    /* Opaque token for an in-flight login attempt (memory only). */
    loginToken: null,
    user: null,
    chats: [],
    currentChat: null,
    messages: [],
    nextBeforeId: '',
    /* Unsent compose text, kept while visiting the attach screen. */
    composeDraft: ''
  };

  function loadToken() {
    try {
      state.sessionToken = window.localStorage.getItem(TOKEN_KEY);
    } catch (e) {
      state.sessionToken = null;
    }
    return state.sessionToken;
  }

  function setToken(token) {
    state.sessionToken = token;
    try {
      if (token) {
        window.localStorage.setItem(TOKEN_KEY, token);
      } else {
        window.localStorage.removeItem(TOKEN_KEY);
      }
    } catch (e) {
      /* Storage unavailable — session lives for this run only. */
    }
  }

  function clearAuth() {
    setToken(null);
    state.loginToken = null;
    state.user = null;
    state.chats = [];
    state.currentChat = null;
    state.messages = [];
    state.nextBeforeId = '';
    state.composeDraft = '';
  }

  return {
    data: state,
    loadToken: loadToken,
    setToken: setToken,
    clearAuth: clearAuth
  };
})();

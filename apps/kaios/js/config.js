/* Global app configuration.
 * KaiOS 2.5 target: no ES modules — everything hangs off window.App.
 * Point API_BASE_URL at your backend. On a real device this must be a
 * host reachable from the phone (your computer's LAN IP), not localhost.
 */
window.App = window.App || {};

App.config = {
  API_BASE_URL: 'http://localhost:3000',
  REQUEST_TIMEOUT_MS: 20000,
  CHAT_PAGE_SIZE: 20
};

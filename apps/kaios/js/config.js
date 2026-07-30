/* Global app configuration.
 * KaiOS 2.5 target: no ES modules — everything hangs off window.App.
 * Point API_BASE_URL at your backend. On a real device this must be a
 * host reachable from the phone (your computer's LAN IP), not localhost.
 */
window.App = window.App || {};

App.config = {
  API_BASE_URL: 'https://telegram-kaios.onrender.com',
  // Generous timeout: free-tier hosts (e.g. Render) cold-start in 30-60s
  // after idling, and the first request has to wait that out.
  REQUEST_TIMEOUT_MS: 60000,
  // Photo uploads ride slow 2G/3G radios; give them longer than JSON calls.
  UPLOAD_TIMEOUT_MS: 120000,
  CHAT_PAGE_SIZE: 20
};

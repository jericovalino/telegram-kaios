/* Local appearance settings (theme + chat wallpaper), persisted per device.
 * Telegram's API does not expose the theme chosen in the official app,
 * so these are device-only settings.
 */
window.App = window.App || {};

App.theme = (function () {
  var THEME_KEY = 'tg_theme';
  var WALLPAPER_KEY = 'tg_wallpaper';
  var WALLPAPERS = ['none', 'paris', 'math', 'festive'];

  var theme = 'light';
  var wallpaper = 'none';

  function apply() {
    var cls = document.body.classList;
    if (theme === 'dark') {
      cls.add('theme-dark');
    } else {
      cls.remove('theme-dark');
    }
    for (var i = 0; i < WALLPAPERS.length; i++) {
      cls.remove('wallpaper-' + WALLPAPERS[i]);
    }
    if (wallpaper !== 'none') {
      cls.add('wallpaper-' + wallpaper);
    }
  }

  function save(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (e) {
      /* Storage unavailable — setting lives for this run only. */
    }
  }

  function set(name) {
    theme = name === 'dark' ? 'dark' : 'light';
    save(THEME_KEY, theme);
    apply();
  }

  function toggle() {
    set(theme === 'dark' ? 'light' : 'dark');
  }

  function setWallpaper(name) {
    wallpaper = WALLPAPERS.indexOf(name) !== -1 ? name : 'none';
    save(WALLPAPER_KEY, wallpaper);
    apply();
  }

  function cycleWallpaper() {
    var next = (WALLPAPERS.indexOf(wallpaper) + 1) % WALLPAPERS.length;
    setWallpaper(WALLPAPERS[next]);
  }

  /* Apply saved settings immediately so the first screen renders themed. */
  try {
    var savedTheme = window.localStorage.getItem(THEME_KEY);
    if (savedTheme === 'dark' || savedTheme === 'light') {
      theme = savedTheme;
    }
    var savedWallpaper = window.localStorage.getItem(WALLPAPER_KEY);
    if (WALLPAPERS.indexOf(savedWallpaper) !== -1) {
      wallpaper = savedWallpaper;
    }
  } catch (e) {
    /* ignore */
  }
  apply();

  return {
    current: function () { return theme; },
    set: set,
    toggle: toggle,
    wallpaper: function () { return wallpaper; },
    setWallpaper: setWallpaper,
    cycleWallpaper: cycleWallpaper
  };
})();

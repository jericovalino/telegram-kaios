/* Minimal view router. Views register with:
 *   App.router.register('name', {
 *     render: function (container, params) {},  // build DOM, set softkeys, register focus
 *     onKey: function (key, event) {},          // return true if handled
 *     destroy: function () {}                   // optional cleanup
 *   });
 */
window.App = window.App || {};

App.router = (function () {
  var views = {};
  var current = null;
  var currentName = '';

  function register(name, view) {
    views[name] = view;
  }

  function go(name, params) {
    if (!views[name]) {
      return;
    }
    if (current && current.destroy) {
      current.destroy();
    }
    current = views[name];
    currentName = name;
    var container = document.getElementById('screen');
    container.innerHTML = '';
    container.scrollTop = 0;
    current.render(container, params || {});
  }

  function currentView() {
    return current;
  }

  function setTitle(text) {
    document.getElementById('header').textContent = text;
  }

  return {
    register: register,
    go: go,
    currentView: currentView,
    currentName: function () { return currentName; },
    setTitle: setTitle
  };
})();

/* Keyboard + focus management for D-pad navigation.
 *
 * App.keys      — one global keydown listener that normalizes KaiOS keys
 *                 and forwards them to the active view's onKey handler.
 * App.focus     — reusable list focus manager (register/next/previous/current).
 * App.softkeys  — sets the labels in the bottom soft key bar.
 *
 * Desktop testing aliases: F1 or "[" = SoftLeft, F2 or "]" = SoftRight,
 * Escape = Backspace (Back).
 */
window.App = window.App || {};

App.softkeys = (function () {
  function set(left, center, right) {
    document.getElementById('softkey-left').textContent = left || '';
    document.getElementById('softkey-center').textContent = center || '';
    document.getElementById('softkey-right').textContent = right || '';
  }
  return { set: set };
})();

App.focus = (function () {
  var items = [];
  var index = -1;

  function apply() {
    for (var i = 0; i < items.length; i++) {
      if (i === index) {
        items[i].classList.add('focused');
        scrollIntoView(items[i]);
      } else {
        items[i].classList.remove('focused');
      }
    }
  }

  function scrollIntoView(el) {
    var container = document.getElementById('screen');
    var top = el.offsetTop - container.offsetTop;
    var bottom = top + el.offsetHeight;
    if (top < container.scrollTop) {
      container.scrollTop = top;
    } else if (bottom > container.scrollTop + container.clientHeight) {
      container.scrollTop = bottom - container.clientHeight;
    }
  }

  function register(elements, startIndex) {
    items = elements || [];
    if (items.length === 0) {
      index = -1;
    } else if (typeof startIndex === 'number') {
      index = Math.max(0, Math.min(startIndex, items.length - 1));
    } else {
      index = 0;
    }
    apply();
  }

  function next() {
    if (items.length === 0) return;
    if (index < items.length - 1) {
      index++;
      apply();
    }
  }

  function previous() {
    if (items.length === 0) return;
    if (index > 0) {
      index--;
      apply();
    }
  }

  function current() {
    return index >= 0 ? items[index] : null;
  }

  function currentIndex() {
    return index;
  }

  return {
    register: register,
    next: next,
    previous: previous,
    current: current,
    currentIndex: currentIndex
  };
})();

App.keys = (function () {
  function normalize(e) {
    switch (e.key) {
      case 'ArrowUp':
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'Enter':
      case 'Backspace':
      case 'SoftLeft':
      case 'SoftRight':
        return e.key;
      case 'F1':
      case '[':
        return 'SoftLeft';
      case 'F2':
      case ']':
        return 'SoftRight';
      case 'Escape':
        return 'Backspace';
      default:
        return null;
    }
  }

  function isTypingTarget(e) {
    var tag = e.target && e.target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA';
  }

  document.addEventListener('keydown', function (e) {
    var key = normalize(e);
    if (!key) return;

    // Let inputs keep Backspace (deleting chars) unless the field is empty,
    // in which case Backspace means "go back".
    if (key === 'Backspace' && isTypingTarget(e) && e.target.value !== '') {
      return;
    }

    var view = App.router.currentView();
    if (view && view.onKey) {
      var handled = view.onKey(key, e);
      if (handled) {
        e.preventDefault();
      }
    }
  });

  return {};
})();

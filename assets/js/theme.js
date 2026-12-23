/* Theme: the System / Light / Dark switch, stored as text-diff.theme.
 * The inline script in index.html's <head> applies the stored theme before
 * the first paint; this file keeps it up to date afterwards. Loading this
 * file touches nothing: the page calls Theme.init(window).
 * Exposes one global: Theme. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Theme = api;
}(this, function () {
  'use strict';

  var KEY = 'text-diff.theme';
  var CHOICES = ['system', 'light', 'dark'];
  var QUERY = '(prefers-color-scheme: dark)';

  function normalize(value) {
    return typeof value === 'string' && CHOICES.indexOf(value) !== -1 ? value : 'system';
  }

  // The theme actually shown for a choice.
  function resolve(choice, systemIsDark) {
    choice = normalize(choice);
    if (choice === 'system') return systemIsDark ? 'dark' : 'light';
    return choice;
  }

  function read(storage) {
    try { return normalize(storage.getItem(KEY)); } catch (e) { return 'system'; }
  }

  function write(storage, choice) {
    try { storage.setItem(KEY, normalize(choice)); return true; } catch (e) { return false; }
  }

  function getStorage(win) {
    try { return win.localStorage; } catch (e) { return null; }
  }

  function init(win) {
    var doc = win.document;
    var html = doc.documentElement;
    var media = win.matchMedia ? win.matchMedia(QUERY) : null;
    var storage = getStorage(win);
    var choice = read(storage);
    var buttons = Array.prototype.slice.call(doc.querySelectorAll('[data-theme-choice]'));

    function apply() {
      html.setAttribute('data-theme', resolve(choice, !!(media && media.matches)));
      html.setAttribute('data-theme-pref', choice);
      for (var i = 0; i < buttons.length; i++) {
        var b = buttons[i];
        b.setAttribute('aria-pressed', String(b.getAttribute('data-theme-choice') === choice));
      }
    }

    function choose(next) {
      choice = normalize(next);
      write(storage, choice);
      apply();
    }

    buttons.forEach(function (b) {
      b.addEventListener('click', function () { choose(b.getAttribute('data-theme-choice')); });
    });
    if (media) {
      var onChange = function () { if (choice === 'system') apply(); };
      if (media.addEventListener) media.addEventListener('change', onChange);
      else if (media.addListener) media.addListener(onChange);
    }
    // Another tab changed the theme.
    win.addEventListener('storage', function (e) {
      if (e.key === KEY) { choice = normalize(e.newValue); apply(); }
    });
    apply();
    return { choose: choose, current: function () { return choice; } };
  }

  return {
    KEY: KEY,
    CHOICES: CHOICES.slice(),
    normalize: normalize,
    resolve: resolve,
    read: read,
    write: write,
    init: init
  };
}));

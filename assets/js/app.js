/* App: the page UI only. Logic lives in the pure modules (Settings, Diff).
 * Text is always set with textContent, never as HTML.
 * Exposes one global: App. */
var App = (function (win) {
  'use strict';

  var doc = win.document;
  var theme = win.Theme.init(win);
  var status = doc.getElementById('status');
  var results = doc.getElementById('results-body');

  function say(message) {
    status.textContent = message;
  }

  function showResult(message) {
    var p = doc.createElement('p');
    p.className = 'empty';
    p.textContent = message;
    results.replaceChildren(p);
  }

  Array.prototype.forEach.call(doc.querySelectorAll('[data-open-file]'), function (button) {
    button.addEventListener('click', function () {
      say('Opening files will come in a later version.');
    });
  });

  doc.getElementById('compare').addEventListener('click', function () {
    var message = win.Diff.ready ? '' : 'Comparing isn\u2019t available yet.';
    showResult(message);
    say(message);
  });

  return { theme: theme };
}(window));

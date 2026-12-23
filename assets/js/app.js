/* App: the page UI only. Logic lives in the pure modules (Settings, Diff).
 * Text is always set with textContent, never as HTML.
 * The results list is temporary, for trying the engine by hand: one line
 * per result, marked +, − or a space. The real view comes later.
 * Exposes one global: App. */
var App = (function (win) {
  'use strict';

  var doc = win.document;
  var theme = win.Theme.init(win);
  var status = doc.getElementById('status');
  var results = doc.getElementById('results-body');
  var textA = doc.getElementById('text-a');
  var textB = doc.getElementById('text-b');
  var MAX_LINES = 5000;

  function say(message) {
    status.textContent = message;
  }

  function note(message) {
    var p = doc.createElement('p');
    p.className = 'empty';
    p.textContent = message;
    return p;
  }

  function strip(line) {
    return line.replace(/(\r\n|\r|\n)$/, '');
  }

  // One list line: sign, text, and an optional note in brackets.
  function item(kind, sign, line, extra) {
    var li = doc.createElement('li');
    li.className = kind;
    li.textContent = sign + ' ' + strip(line) + (extra ? '  (' + extra + ')' : '');
    return li;
  }

  function render(result) {
    var list = doc.createElement('ol');
    list.className = 'result-list';
    var count = 0;
    var total = 0;
    var add = function (li) {
      total++;
      if (count < MAX_LINES) { list.appendChild(li); count++; }
    };
    var moveTo = {};
    result.moves.forEach(function (m) { moveTo[m.id] = m; });
    result.ops.forEach(function (op) {
      var i;
      switch (op.type) {
        case 'equal':
          for (i = 0; i < op.b.length; i++) add(item('same', ' ', op.b[i]));
          break;
        case 'removed':
          for (i = 0; i < op.a.length; i++) add(item(op.ignored ? 'same' : 'removed', '\u2212', op.a[i], op.ignored ? 'ignored' : ''));
          break;
        case 'added':
          for (i = 0; i < op.b.length; i++) add(item(op.ignored ? 'same' : 'added', '+', op.b[i], op.ignored ? 'ignored' : ''));
          break;
        case 'changed':
          add(item('removed', '\u2212', op.a[0], 'changed'));
          add(item('added', '+', op.b[0], 'changed'));
          break;
        case 'move-from':
          for (i = 0; i < op.a.length; i++) add(item('removed', '\u2212', op.a[i], 'moved to line ' + (moveTo[op.moveId].bStart + 1)));
          break;
        case 'move-to':
          for (i = 0; i < op.b.length; i++) add(item('added', '+', op.b[i], 'moved from line ' + (moveTo[op.moveId].aStart + 1)));
          break;
        default:
          break;
      }
    });
    var nodes = [list];
    if (total > count) nodes.push(note((total - count) + ' more lines not shown.'));
    results.replaceChildren.apply(results, nodes);
  }

  function summary(result) {
    var s = result.stats;
    var parts = [];
    if (s.added) parts.push(s.added + ' added');
    if (s.removed) parts.push(s.removed + ' removed');
    if (s.changed) parts.push(s.changed + ' changed');
    if (s.moves) parts.push(s.moves + (s.moves === 1 ? ' move' : ' moves'));
    var text = parts.length ? parts.join(', ') + '.' : 'No differences.';
    if (result.approximate) text += ' The texts are large or very different, so this result is approximate.';
    return text;
  }

  Array.prototype.forEach.call(doc.querySelectorAll('[data-open-file]'), function (button) {
    button.addEventListener('click', function () {
      say('Opening files will come in a later version.');
    });
  });

  doc.getElementById('compare').addEventListener('click', function () {
    if (!win.Diff.ready) {
      results.replaceChildren(note('Comparing isn\u2019t available yet.'));
      return;
    }
    var result = win.Diff.compare(textA.value, textB.value);
    if (!result.ops.length) results.replaceChildren(note('Both texts are empty.'));
    else render(result);
    say(summary(result));
  });

  return { theme: theme };
}(window));

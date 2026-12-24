/* App: the page UI only. Logic lives in the pure modules (Settings, Diff,
 * Rows); DiffView draws the rows. Text is always set with textContent.
 * Exposes one global: App. */
var App = (function (win) {
  'use strict';

  var doc = win.document;
  var $ = function (id) { return doc.getElementById(id); };
  var theme = win.Theme.init(win);

  // Above this many characters in both boxes together, only the Compare
  // button compares (typing stays fast); below it, comparing follows typing.
  var AUTO_LIMIT = 200000;
  var AUTO_DELAY = 300;
  var PHONE = '(max-width: 40rem)';

  var textA = $('text-a');
  var textB = $('text-b');
  var status = $('status');
  var summary = $('summary');
  var announce = $('announce');
  var position = $('position');
  var prev = $('prev');
  var next = $('next');
  var diff = $('diff');
  var empty = $('empty');
  var viewNote = $('view-note');
  var approxNote = $('approx-note');
  var contextField = $('context-field');

  var storage = null;
  try { storage = win.localStorage; } catch (e) { storage = null; }
  var settings = win.Settings.load(storage);
  var phone = win.matchMedia ? win.matchMedia(PHONE) : null;

  var result = null; // the last diff result
  var compared = null; // the texts it was made from
  var layout = null;
  var expanded = new Set();
  var current = -1;
  var timer = 0;

  var view = win.DiffView.create(diff, {
    onFold: function (key, rowIndex) {
      expanded.add(key);
      redraw(rowIndex);
      var row = view.rowElement(rowIndex);
      if (row) row.focus();
    },
    onMove: function (rowIndex) {
      var row = layout.rows[rowIndex];
      if (row && row.change >= 0) setCurrent(row.change, false);
    }
  });

  // ---------- Settings and controls ----------

  function save() {
    win.Settings.save(storage, settings);
  }

  function syncControls() {
    Array.prototype.forEach.call(doc.querySelectorAll('#options input, #toolbar input, #toolbar select'), function (input) {
      var value = settings[input.name];
      if (input.type === 'radio') input.checked = String(value) === input.value;
      else if (input.type === 'checkbox') input.checked = value === true;
      else if (input.tagName === 'SELECT') input.value = String(value);
    });
    contextField.hidden = settings.view !== 'changes';
  }

  function readControl(input) {
    if (input.type === 'checkbox') return input.checked;
    if (input.name === 'contextLines') return Number(input.value);
    return input.value;
  }

  function onSettingChange(e) {
    var input = e.target;
    if (!input.name || !(input.name in settings)) return;
    if (input.type === 'radio' && !input.checked) return;
    var changed = Object.assign({}, settings);
    changed[input.name] = readControl(input);
    var next = win.Settings.clean(changed);
    var engineChanged = ['ignoreWhitespace', 'ignoreCase', 'ignoreBlankLines', 'normalizeLineEndings', 'normalizeUnicode']
      .some(function (k) { return next[k] !== settings[k]; });
    settings = next;
    save();
    syncControls();
    if (engineChanged) {
      if (result || canAuto()) compare();
    } else if (result) {
      expanded = new Set();
      redraw();
    }
  }

  // ---------- Comparing ----------

  function canAuto() {
    return textA.value.length + textB.value.length <= AUTO_LIMIT;
  }

  function effectiveView() {
    return settings.view === 'split' && phone && phone.matches ? 'inline' : settings.view;
  }

  function compare() {
    win.clearTimeout(timer);
    timer = 0;
    var a = textA.value;
    var b = textB.value;
    if (!a && !b) { reset(); return; }
    result = win.Diff.compare(a, b, win.Settings.diffOptions(settings));
    compared = { a: a, b: b };
    expanded = new Set();
    current = -1;
    redraw();
    var sum = win.Rows.summary(result, a, b).text;
    summary.textContent = sum;
    status.textContent = '';
  }

  // Lays out and draws the current result. keepRow keeps that row in place.
  function redraw(keepRow) {
    if (!result) return;
    var mode = effectiveView();
    layout = win.Rows.layout(result, mode, { context: settings.contextLines, expanded: expanded });
    empty.hidden = true;
    diff.hidden = false;
    approxNote.hidden = !result.approximate;
    viewNote.hidden = mode === settings.view;
    viewNote.textContent = mode === settings.view ? '' : 'Side by side needs a wider screen, so the inline view is shown.';
    view.show(layout, result, settings.detail, mode, keepRow);
    if (current >= layout.changes.length) current = -1;
    view.setCurrent(-1);
    if (current >= 0) view.setCurrent(current);
    updateNav();
  }

  function reset() {
    result = null;
    layout = null;
    current = -1;
    view.clear();
    diff.hidden = true;
    empty.hidden = false;
    empty.textContent = 'Results will appear here.';
    approxNote.hidden = true;
    viewNote.hidden = true;
    summary.textContent = '';
    updateNav();
  }

  function onType() {
    win.clearTimeout(timer);
    if (canAuto()) {
      status.textContent = '';
      timer = win.setTimeout(compare, AUTO_DELAY);
    } else {
      status.textContent = 'These texts are large, so the result updates when you press Compare.';
    }
  }

  // ---------- Navigation ----------

  function updateNav() {
    var total = layout ? layout.changes.length : 0;
    prev.disabled = total === 0 || current <= 0;
    next.disabled = total === 0 || current >= total - 1;
    position.textContent = total === 0 ? '' : current < 0 ? total + (total === 1 ? ' change' : ' changes') : 'Change ' + (current + 1) + ' of ' + total;
  }

  function setCurrent(index, scroll) {
    if (!layout || index < 0 || index >= layout.changes.length) return;
    current = index;
    view.setCurrent(index, scroll !== false);
    updateNav();
    announce.textContent = 'Change ' + (index + 1) + ' of ' + layout.changes.length;
  }

  function step(delta) {
    if (!layout || !layout.changes.length) return;
    var target = current < 0 ? (delta > 0 ? 0 : layout.changes.length - 1) : current + delta;
    setCurrent(Math.max(0, Math.min(layout.changes.length - 1, target)));
  }

  // ---------- Wiring ----------

  Array.prototype.forEach.call(doc.querySelectorAll('[data-open-file]'), function (button) {
    button.addEventListener('click', function () {
      status.textContent = 'Opening files will come in a later version.';
    });
  });

  $('compare').addEventListener('click', compare);
  $('swap').addEventListener('click', function () {
    var a = textA.value;
    textA.value = textB.value;
    textB.value = a;
    if (result || canAuto()) compare();
  });
  $('clear').addEventListener('click', function () {
    textA.value = '';
    textB.value = '';
    win.clearTimeout(timer);
    status.textContent = '';
    reset();
    textA.focus();
  });
  textA.addEventListener('input', onType);
  textB.addEventListener('input', onType);
  $('options').addEventListener('change', onSettingChange);
  $('toolbar').addEventListener('change', onSettingChange);
  prev.addEventListener('click', function () { step(-1); });
  next.addEventListener('click', function () { step(1); });

  // Alt+Up and Alt+Down move between changes, except while editing text.
  doc.addEventListener('keydown', function (e) {
    if (!e.altKey || e.ctrlKey || e.metaKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    var t = e.target;
    if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.tagName === 'SELECT')) return;
    if (!layout || !layout.changes.length) return;
    e.preventDefault();
    step(e.key === 'ArrowUp' ? -1 : 1);
  });

  if (phone) {
    var onPhone = function () { if (result) redraw(); };
    if (phone.addEventListener) phone.addEventListener('change', onPhone);
    else if (phone.addListener) phone.addListener(onPhone);
  }

  syncControls();
  updateNav();

  return {
    theme: theme,
    compare: compare,
    state: function () {
      return { result: result, layout: layout, current: current, settings: settings, view: view, compared: compared };
    }
  };
}(window));

/* App: the page UI only. Logic lives in the pure modules (Settings, Diff,
 * Rows); DiffView draws the rows. Text is always set with textContent.
 * Exposes one global: App. */
var App = (function (win) {
  'use strict';

  var doc = win.document;
  var $ = function (id) { return doc.getElementById(id); };

  // Inside another page (a frame), the app doesn't start: someone could
  // overlay it to trick clicks. GitHub Pages can't send frame-ancestors,
  // and a <meta> policy can't set it, so the page checks for itself.
  var framed;
  try { framed = win.top !== win.self; } catch (e) { framed = true; }
  if (framed) {
    var box = doc.createElement('main');
    box.className = 'framed';
    var p = doc.createElement('p');
    p.textContent = 'Text Diff can\u2019t run inside another page.';
    var a = doc.createElement('a');
    a.textContent = 'Open Text Diff in its own tab';
    a.href = /^https?:$/.test(win.location.protocol) ? win.location.href.replace(/#.*$/, '') : win.Share.PUBLIC_URL;
    a.target = '_blank';
    a.rel = 'noopener';
    box.appendChild(p);
    box.appendChild(a);
    doc.body.replaceChildren(box);
    return { framed: true };
  }
  var theme = win.Theme.init(win);

  // Above this many characters in both boxes together, only the Compare
  // button compares (typing stays fast); below it, comparing follows typing.
  var AUTO_LIMIT = 200000;
  // Up to this many characters, comparing happens at once on the page.
  var SYNC_LIMIT = 50000;
  var PROGRESS_DELAY = 300;
  var AUTO_DELAY = 300;
  var PHONE = '(max-width: 40rem)';

  var textA = $('text-a');
  var textB = $('text-b');
  var boxes = { a: textA, b: textB };

  // Texts over this size are kept in memory instead of the text box.
  // Chromium's text boxes slow down sharply with length (both boxes at
  // 2,000 lines take about 0.25 s to draw, at 10,000 lines about 5 s).
  var LARGE_LINES = 2000;
  var LARGE_CHARS = 200000;
  var big = { a: null, b: null };
  // A text box turns \r\n and \r into \n, so a text set by the page (an
  // opened file) is also kept exactly, and used while the box still holds
  // it; typing in the box switches to what was typed.
  var exact = { a: null, b: null };
  // The file each side was opened from: { name, size, encoding, bom, note,
  // edited }, or for a document { name, size, doc: true, label, note }.
  var files = { a: null, b: null };
  // A Word or OpenDocument file's extracted text and paragraphs (Docs).
  var docs = { a: null, b: null };
  var opening = { a: 0, b: 0 }; // the newest file read on each side
  // The documents the shown result was made from. With either side a
  // document, results use the Document layout: Redline unless another view
  // is picked (for this session only; the saved view stays), and a sidebar.
  var comparedDocs = { a: null, b: null };
  var docView = 'redline';
  var wasDocMode = false;
  var SIDE_LIMIT = 8; // changes listed before "+ N more"
  var sideAll = false;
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
  var app = $('app');
  var counters = $('counters');
  var statusBar = $('status-bar');
  var chip = $('invisible-chip');
  var invisibleBox = $('invisible');
  var moreButton = $('more');
  var moreMenu = $('more-menu');
  var optionsBox = $('options');
  var optionsToggle = $('options-toggle');
  var timing = { start: 0, background: false };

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
  var progressTimer = 0;
  var running = null; // the texts of the comparison in the runner
  var progress = $('progress');
  var progressText = $('progress-text');
  var progressBar = $('progress-bar');
  var runner = win.Runner.create(function (m) { onReply(m); });

  var view = win.DiffView.create(diff, {
    map: $('change-map'),
    onMapChange: function (index) { setCurrent(index); },
    onMergeChoice: function (change, choice) { mergeChoose(change, choice); },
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

  function isDocMode() {
    return !!(comparedDocs.a || comparedDocs.b);
  }

  // The view picked: the saved one, or the Document layout's own.
  function chosenView() {
    return isDocMode() ? docView : settings.view;
  }

  // Documents read in a proportional font unless one was chosen.
  function fontOf(view) {
    if (settings.textFont === 'auto' && isDocMode()) return 'proportional';
    return win.Settings.fontFor(settings, view);
  }

  function syncControls() {
    Array.prototype.forEach.call(doc.querySelectorAll('#options input, #toolbar input, #toolbar select'), function (input) {
      var value = input.name === 'textFont' ? fontOf(chosenView()) : input.name === 'view' ? chosenView() : settings[input.name];
      if (input.type === 'radio') input.checked = String(value) === input.value;
      else if (input.type === 'checkbox') input.checked = value === true;
      else if (input.tagName === 'SELECT') input.value = String(value);
    });
    $('options-summary').textContent = win.Settings.describe(settings).text + '.';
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
    if (input.name === 'view' && isDocMode()) {
      docView = input.value;
      syncControls();
      expanded = new Set();
      redraw();
      return;
    }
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

  // Results show only after the first Compare; from then on (until Clear)
  // edits to small texts update them by themselves.
  var live = false;

  function small() {
    return textOf('a').length + textOf('b').length <= AUTO_LIMIT;
  }

  function canAuto() {
    return live && small();
  }

  function effectiveView() {
    var v = chosenView();
    // Merging shows the changes in one column, beside or above the result.
    if (merging) return v === 'changes' ? 'changes' : 'inline';
    return v === 'split' && phone && phone.matches ? 'inline' : v;
  }

  // Compares the two texts. Small texts are compared at once on the page,
  // which feels instant; larger ones go to the runner (a worker), with
  // progress and Cancel shown if it takes longer than PROGRESS_DELAY.
  function compare() {
    win.clearTimeout(timer);
    timer = 0;
    var a = textOf('a');
    var b = textOf('b');
    if (!a && !b) { reset(); return; }
    var options = win.Settings.diffOptions(settings);
    timing = { start: win.performance.now(), background: false };
    if (a.length + b.length <= SYNC_LIMIT) {
      cancelRun();
      finish(win.Diff.compare(a, b, options), a, b);
      return;
    }
    timing.background = runner.mode() !== 'page';
    running = { a: a, b: b };
    runner.run(a, b, options);
    win.clearTimeout(progressTimer);
    // On the page (no worker) progress shows at once: the page may stall.
    progressTimer = win.setTimeout(showProgress, runner.mode() === 'page' ? 0 : PROGRESS_DELAY);
    results.hidden = false;
  }

  function finish(res, a, b) {
    if (merging) {
      leaveMerge();
      say('The comparison changed, so merging stopped.');
    }
    result = res;
    compared = { a: a, b: b };
    comparedDocs = { a: docs.a && docs.a.text === a ? docs.a : null, b: docs.b && docs.b.text === b ? docs.b : null };
    // Two documents: a paragraph that only changed kind is a change too.
    if (comparedDocs.a && comparedDocs.b) result = win.Outline.kindChanges(result, comparedDocs.a.paragraphs, comparedDocs.b.paragraphs);
    if (isDocMode() && !wasDocMode) docView = 'redline';
    wasDocMode = isDocMode();
    sideAll = false;
    syncControls();
    expanded = new Set();
    current = -1;
    redraw();
    var sum = win.Rows.summary(result, a, b);
    summary.textContent = sum.text;
    summary.classList.toggle('quiet', !sum.identical);
    showCounters();
    clearComparing();
    updatePatchBar();
    showInvisible();
    showStatusBar(win.performance.now() - timing.start);
    updateFileBar();
  }

  // "+12 −5 ~3 ↕1", each read out by its label.
  function showCounters() {
    var items = win.Rows.counters(result.stats);
    counters.replaceChildren.apply(counters, items.map(function (c) {
      var span = doc.createElement('span');
      span.className = 'count-' + c.kind;
      // \ufe0e keeps ↕ a plain symbol, not a colored emoji.
      span.textContent = c.text.replace('\u2195', '\u2195\ufe0e');
      span.setAttribute('aria-label', c.label);
      span.setAttribute('title', c.label);
      span.setAttribute('role', 'img');
      return span;
    }));
  }

  // Line endings of a text in a word: LF, CRLF, CR, mixed, or none.
  function endingsOf(text) {
    var crlf = (text.match(/\r\n/g) || []).length;
    var cr = (text.match(/\r(?!\n)/g) || []).length;
    var lf = (text.match(/(^|[^\r])\n/g) || []).length;
    var kinds = [crlf && 'CRLF', lf && 'LF', cr && 'CR'].filter(Boolean);
    return kinds.length > 1 ? 'mixed line endings' : kinds[0] || 'no line breaks';
  }

  function encodingOf(side) {
    if (files[side] && files[side].doc) return files[side].label;
    return files[side] ? files[side].encoding + (files[side].bom ? ' with BOM' : '') : 'typed text';
  }

  // Encoding, line endings, ignore options, context, and how long it took.
  function showStatusBar(ms) {
    var pair = function (x, y) { return x === y ? x : x + ' \u2192 ' + y; };
    var d = win.Settings.describe(settings);
    var parts = [
      pair(encodingOf('a'), encodingOf('b')) + ' \u00b7 ' + pair(endingsOf(compared.a), endingsOf(compared.b)),
      d.ignored.length ? 'Ignore: ' + d.ignored.join(', ') : 'Ignore: nothing',
      'Context: ' + settings.contextLines + (settings.contextLines === 1 ? ' line' : ' lines')
    ];
    var took = 'Compared in ' + Math.max(1, Math.round(ms)) + ' ms' + (timing.background ? ' in background' : '') +
      (result.approximate ? ' \u00b7 approximate' : '');
    statusBar.replaceChildren();
    parts.forEach(function (t) {
      var span = doc.createElement('span');
      span.textContent = t;
      statusBar.appendChild(span);
    });
    var gap = doc.createElement('span');
    gap.className = 'grow';
    statusBar.appendChild(gap);
    var end = doc.createElement('span');
    end.id = 'compared-in';
    end.textContent = took;
    statusBar.appendChild(end);
    statusBar.hidden = false;
  }

  // Notes on differences that can't be seen.
  function showInvisible() {
    var box = $('invisible');
    var list = box.querySelector('ul');
    var notes = win.Invisible.find(compared.a, compared.b, {
      bomA: !!(files.a && files.a.bom),
      bomB: !!(files.b && files.b.bom)
    });
    list.replaceChildren.apply(list, notes.map(function (n) {
      var li = doc.createElement('li');
      li.textContent = n.text;
      li.setAttribute('data-kind', n.kind);
      return li;
    }));
    // The chip opens the notes; it shows only when there are some.
    chip.hidden = !notes.length;
    chip.textContent = notes.length + (notes.length === 1 ? ' invisible difference' : ' invisible differences');
    if (!notes.length) { box.hidden = true; chip.setAttribute('aria-expanded', 'false'); }
  }

  // ---------- Status line ----------

  // Messages about comparing (large texts, cancelled, failed) are cleared
  // by the next result; others (files, patches) stay until replaced.
  var statusFromComparing = false;

  function say(text, fromComparing) {
    status.textContent = text;
    statusFromComparing = !!fromComparing;
  }

  function clearComparing() {
    if (statusFromComparing) say('');
  }

  // ---------- Patches ----------

  // The exact text of one side as compared, with its byte order mark.
  function exactText(side) {
    var f = files[side];
    return (f && f.bom ? '\ufeff' : '') + compared[side];
  }

  function makePatch() {
    return win.Patch.unified(exactText('a'), exactText('b'), {
      nameA: files.a ? files.a.name : '',
      nameB: files.b ? files.b.name : '',
      context: settings.contextLines
    });
  }

  function updatePatchBar() {
    var note = $('patch-note');
    if (!result) return;
    var same = exactText('a') === exactText('b');
    $('copy-patch').disabled = same;
    $('download-patch').disabled = same;
    var notes = [];
    if (same) notes.push('The texts are exactly the same, so there is no patch.');
    if (!same && isDocMode()) notes.push('The patch describes the extracted text of the documents, not the files themselves.');
    else if (win.Diff.hiddenDifferences(result) > 0 || (files.a && files.b && files.a.bom !== files.b.bom)) {
      notes.push('The patch describes the texts exactly, including differences the options hide in the view.');
    }
    if (!same && ((files.a && /UTF-16/.test(files.a.encoding)) || (files.b && /UTF-16/.test(files.b.encoding)))) {
      notes.push('The patch is UTF-8 text, while a file was UTF-16.');
    }
    note.textContent = notes.join(' ');
    note.hidden = !notes.length;
  }

  function patchFileName() {
    var f = files.b || files.a;
    var base = f ? f.name.replace(/\.[^.\/]*$/, '') : '';
    return (base || 'changes') + '.patch';
  }

  // Saves a file the browser's way; returns its name.
  function download(blob, name) {
    var url = win.URL.createObjectURL(blob);
    var link = doc.createElement('a');
    link.href = url;
    link.download = name;
    doc.body.appendChild(link);
    link.click();
    link.remove();
    win.setTimeout(function () { win.URL.revokeObjectURL(url); }, 10000);
    return name;
  }

  function copyText(text) {
    var fallback = function () {
      var area = doc.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.className = 'sr-only';
      doc.body.appendChild(area);
      area.select();
      var ok = false;
      try { ok = doc.execCommand('copy'); } catch (e) { ok = false; }
      area.remove();
      return ok;
    };
    if (win.navigator.clipboard && win.navigator.clipboard.writeText) {
      return win.navigator.clipboard.writeText(text).then(function () { return true; }, fallback);
    }
    return Promise.resolve(fallback());
  }

  function onReply(m) {
    if (m.type === 'progress') {
      if (m.phase === 'details' && m.total > 0) {
        progressBar.value = m.done / m.total;
        progressText.textContent = 'Comparing\u2026 ' + Math.round((100 * m.done) / m.total) + '%';
      } else {
        progressBar.removeAttribute('value');
        progressText.textContent = 'Comparing lines\u2026';
      }
      return;
    }
    hideProgress();
    var texts = running;
    running = null;
    if (m.type === 'result') finish(m.result, texts.a, texts.b);
    else say('The comparison failed: ' + m.message, true);
  }

  function showProgress() {
    if (!running) return;
    progress.hidden = false;
  }

  function hideProgress() {
    win.clearTimeout(progressTimer);
    progress.hidden = true;
    progressBar.removeAttribute('value');
    progressText.textContent = 'Comparing\u2026';
  }

  // Stops a running comparison, if any (a newer one replaces it).
  function cancelRun() {
    if (!runner.busy()) return;
    runner.cancel();
    running = null;
    hideProgress();
  }

  // Lays out and draws the current result. keepRow keeps that row in place.
  function redraw(keepRow) {
    if (!result) return;
    var mode = effectiveView();
    layout = win.Rows.layout(result, mode, { context: settings.contextLines, expanded: expanded, lines: isDocMode() });
    empty.hidden = true;
    diff.hidden = false;
    approxNote.hidden = !result.approximate;
    var narrowed = !merging && mode !== chosenView();
    viewNote.hidden = !narrowed;
    viewNote.textContent = narrowed ? 'Side by side needs a wider screen, so the inline view is shown.' : '';
    view.show(layout, result, settings.detail, mode, keepRow, {
      showWs: settings.showWhitespace,
      font: fontOf(mode),
      merge: merging ? { choice: merging.choice, choosable: merging.choosable } : null,
      docs: isDocMode() ? { a: comparedDocs.a && comparedDocs.a.paragraphs, b: comparedDocs.b && comparedDocs.b.paragraphs } : null
    });
    results.hidden = false;
    if (current >= layout.changes.length) current = -1;
    view.setCurrent(-1);
    if (current >= 0) view.setCurrent(current);
    updateNav();
    renderSidebar();
    layoutMerge();
  }

  // ---------- Merging ----------

  var merging = null; // a Merge while merge mode is on
  var mergeTab = 'changes';
  var mergedBox = $('merged');

  function canMerge() {
    return !!result && !isDocMode();
  }

  function enterMerge() {
    setMenu(false);
    if (!canMerge() || merging) return;
    merging = win.Merge.create(result);
    mergeTab = 'changes';
    $('results').classList.add('merging');
    $('merge-bar').hidden = false;
    $('merge-pane').hidden = false;
    $('merge-confirm').hidden = true;
    $('edit-texts').hidden = true;
    $('new-comparison').hidden = true;
    mergedBox.value = merging.text();
    redraw();
    layoutMerge();
    updateMerge();
    say('Merging: decide each change, or edit the result by hand.');
    $('merge-count').focus();
  }

  function leaveMerge() {
    merging = null;
    win.setTimeout(offerUpdate, 0);
    $('results').classList.remove('merging', 'merge-side', 'merge-show-result');
    $('merge-bar').hidden = true;
    $('merge-pane').hidden = true;
    $('merge-tabs').hidden = true;
    $('merge-confirm').hidden = true;
    $('edit-texts').hidden = false;
    $('new-comparison').hidden = false;
  }

  function exitMerge(confirmed) {
    if (!merging) return;
    var open = merging.total - merging.decided();
    if (!confirmed && (open > 0 || merging.edited())) {
      var parts = [];
      if (open) parts.push(plural(open, 'change is', 'changes are') + ' still undecided');
      if (merging.edited()) parts.push('your edits to the result will be lost');
      $('merge-confirm-text').textContent = 'Leave the merge? ' + parts.join(', and ') + '.';
      $('merge-confirm').hidden = false;
      $('merge-confirm-no').focus();
      return;
    }
    leaveMerge();
    redraw();
    say('');
    moreButton.focus();
  }

  // Side by side on a wide screen: the result replaces the right pane.
  // Otherwise (inline, or a phone) the result is a tab of its own.
  function layoutMerge() {
    if (!merging) return;
    var side = settings.view === 'split' && !(phone && phone.matches) && !isDocMode();
    var res = $('results');
    res.classList.toggle('merge-side', side);
    $('merge-tabs').hidden = side;
    res.classList.toggle('merge-show-result', !side && mergeTab === 'result');
    Array.prototype.forEach.call(doc.querySelectorAll('[data-merge-tab]'), function (t) {
      t.setAttribute('aria-selected', String(t.getAttribute('data-merge-tab') === mergeTab));
    });
  }

  function updateMerge() {
    if (!merging) return;
    var count = $('merge-count');
    count.textContent = merging.decided() + ' of ' + merging.total + ' decided';
    // Lines an ignore option hides take the changed text; say so quietly.
    $('merge-ignore-note').hidden = !win.Settings.describe(settings).ignored.length;
    $('merge-undo').disabled = !merging.canUndo();
    $('merge-redo').disabled = !merging.canRedo();
  }

  // After a choice, undo or redo: the result and the buttons follow.
  function mergeChanged() {
    var top = mergedBox.scrollTop;
    mergedBox.value = merging.text();
    mergedBox.scrollTop = top;
    updateMerge();
    view.refresh();
  }

  function mergeChoose(change, choice) {
    if (!merging) return;
    if (merging.choose(change, choice)) mergeChanged();
  }

  function mergeUndo(redo) {
    if (!merging) return;
    if (redo ? merging.redo() : merging.undo()) mergeChanged();
  }

  // The file the merge is saved as: like the changed file (or the original
  // if only it was a file): encoding, byte order mark, line endings.
  function mergeTarget() {
    var side = files.b && !files.b.doc ? 'b' : files.a && !files.a.doc ? 'a' : 'b';
    var f = files[side];
    var text = compared[side];
    var name = f ? f.name : 'merged.txt';
    var dot = name.lastIndexOf('.');
    return {
      name: f ? (dot > 0 ? name.slice(0, dot) + '-merged' + name.slice(dot) : name + '-merged') : name,
      encoding: f ? f.encoding : 'UTF-8',
      bom: !!(f && f.bom),
      eol: win.Merge.eolOf(text),
      finalNewline: text === '' || /[\r\n]$/.test(text)
    };
  }

  function mergedOutput() {
    var t = mergeTarget();
    return { target: t, text: win.Merge.finish(merging.text(), t) };
  }

  $('menu-merge').addEventListener('click', enterMerge);
  $('merge-exit').addEventListener('click', function () { exitMerge(false); });
  $('merge-confirm-yes').addEventListener('click', function () { exitMerge(true); });
  $('merge-confirm-no').addEventListener('click', function () {
    $('merge-confirm').hidden = true;
    $('merge-exit').focus();
  });
  $('merge-confirm').addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { e.preventDefault(); $('merge-confirm').hidden = true; $('merge-exit').focus(); }
  });
  $('merge-all-b').addEventListener('click', function () { merging.chooseAll('b'); mergeChanged(); });
  $('merge-all-a').addEventListener('click', function () { merging.chooseAll('a'); mergeChanged(); });
  $('merge-undo').addEventListener('click', function () { mergeUndo(false); });
  $('merge-redo').addEventListener('click', function () { mergeUndo(true); });
  mergedBox.addEventListener('input', function () {
    if (!merging) return;
    merging.edit(mergedBox.value);
    updateMerge();
    view.refresh();
  });
  $('merge-copy').addEventListener('click', function () {
    copyText(mergedOutput().text).then(function (ok) {
      say(ok ? 'Merged text copied.' : 'Copying failed. Select the merged text and copy it by hand.');
    });
  });
  $('merge-download').addEventListener('click', function () {
    var out = mergedOutput();
    var enc = win.Merge.encode(out.text, out.target.encoding, out.target.bom);
    var name = download(new win.Blob([enc.bytes], { type: 'text/plain' }), out.target.name);
    say('Merged file downloaded as ' + name + ' (' + out.target.encoding + ').' +
      (enc.lost ? ' ' + plural(enc.lost, 'character', 'characters') + ' can\u2019t be saved in ' + out.target.encoding + ' and became \u201c?\u201d.' : ''));
  });
  Array.prototype.forEach.call(doc.querySelectorAll('[data-merge-tab]'), function (t) {
    t.addEventListener('click', function () {
      mergeTab = t.getAttribute('data-merge-tab');
      layoutMerge();
      if (mergeTab === 'result') mergedBox.focus();
    });
  });

  // ---------- Export report ----------

  var exportDialog = $('export-dialog');

  // How much context a report has: lines, or paragraphs in Redline.
  function contextText() {
    var n = settings.contextLines;
    var paras = isDocMode() || settings.view === 'redline';
    return n + ' ' + (paras ? (n === 1 ? 'paragraph' : 'paragraphs') : (n === 1 ? 'line' : 'lines')) + ' of context';
  }

  function askReport() {
    setMenu(false);
    if (!result) return;
    $('report-changes-label').textContent = 'Changes only, with ' + contextText();
    if (exportDialog.showModal) exportDialog.showModal(); else exportDialog.setAttribute('open', '');
    exportDialog.querySelector('input[name="report-scope"]:checked').focus();
  }

  // The report: documents in Redline, texts in the view picked; changes
  // only (with the context lines) or everything.
  function exportReport(scope) {
    var docMode = isDocMode();
    var view = docMode ? 'redline' : settings.view;
    if (scope === 'changes' && (view === 'split' || view === 'inline')) view = 'changes';
    if (scope === 'full' && view === 'changes') view = 'inline';
    var opts = { context: settings.contextLines, lines: docMode };
    var lay = win.Rows.layout(result, view, opts);
    if (scope === 'full' && view === 'redline') {
      var keys = new Set(lay.rows.filter(function (r) { return r.fold; }).map(function (r) { return r.key; }));
      lay = win.Rows.layout(result, view, Object.assign({}, opts, { expanded: keys }));
    }
    var nameOf = function (side) { return files[side] ? files[side].name : side === 'a' ? 'the original text' : 'the changed text'; };
    var html = win.Report.html({
      nameA: nameOf('a'), nameB: nameOf('b'),
      date: new Date().toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' }),
      summary: win.Rows.summary(result, compared.a, compared.b).text,
      options: win.Settings.describe(settings).text,
      counters: win.Rows.counters(result.stats),
      view: view, layout: lay, result: result, detail: settings.detail,
      docs: docMode ? { a: comparedDocs.a && comparedDocs.a.paragraphs, b: comparedDocs.b && comparedDocs.b.paragraphs } : null,
      theme: doc.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark',
      scope: scope === 'full' ? 'Full text' : 'Changes only, with ' + contextText()
    });
    var f = files.b || files.a;
    var base = f ? f.name.replace(/\.[^.\/]*$/, '') : 'comparison';
    var name = download(new win.Blob([html], { type: 'text/html' }), base + '-report.html');
    say('Report downloaded as ' + name + '.');
  }

  $('menu-report').addEventListener('click', askReport);
  $('export-cancel').addEventListener('click', function () { exportDialog.close(); });
  $('export-go').addEventListener('click', function () {
    var scope = exportDialog.querySelector('input[name="report-scope"]:checked').value;
    exportDialog.close();
    exportReport(scope);
  });
  exportDialog.addEventListener('close', function () { moreButton.focus(); });

  // ---------- Share links ----------

  var shareBox = $('share-confirm');

  // Copy share link: first a note on what a link holds, then the link.
  function askShare() {
    setMenu(false);
    if (!result || isDocMode()) return;
    shareBox.hidden = false;
    $('share-yes').focus();
  }

  function closeShare() {
    shareBox.hidden = true;
    moreButton.focus();
  }

  function copyShareLink() {
    shareBox.hidden = true;
    win.Share.encode({
      a: compared.a, b: compared.b,
      nameA: files.a ? files.a.name : '', nameB: files.b ? files.b.name : '',
      options: win.Settings.diffOptions(settings)
    }).then(function (data) {
      var url = win.Share.link(win.location.href, data);
      if (url.length > win.Share.MAX_LINK) {
        say('Too long to share as a link \u2014 use Download patch or Export report instead.');
        return;
      }
      return copyText(url).then(function (ok) {
        say(ok ? 'Share link copied. Anyone with it can read both texts.' : 'Copying the link failed.');
      });
    }, function () {
      say('The share link could not be made.');
    }).then(function () { moreButton.focus(); });
  }

  // Opens a shared link: both texts, their names and the options, then
  // compares. A damaged link leaves the page empty. The link is taken out
  // of the address bar once read.
  function openShared(data) {
    return win.Share.decode(data).then(function (p) {
      clearAll();
      setText('a', p.a);
      setText('b', p.b);
      ['a', 'b'].forEach(function (side) {
        var name = side === 'a' ? p.nameA : p.nameB;
        if (!name) return;
        files[side] = { name: name, size: new win.TextEncoder().encode(side === 'a' ? p.a : p.b).length, encoding: 'UTF-8', bom: false,
          note: 'Opened from a shared link, which stores the text as UTF-8.', edited: false };
        showFileInfo(side);
      });
      // The options apply to this comparison; they are not saved.
      settings = win.Settings.clean(Object.assign({}, settings, p.options));
      syncControls();
      compareAndShow();
      say('Opened from a shared link.');
    }, function (e) {
      say(e.message === 'This shared link was made by a newer version of Text Diff.' ? e.message + ' Nothing was opened.'
        : 'This shared link is damaged or incomplete, so nothing was opened.');
    }).then(function () {
      if (win.history && win.history.replaceState) win.history.replaceState(null, '', win.location.href.replace(/#.*$/, ''));
    });
  }

  function checkHash() {
    var data = win.Share.fromHash(win.location.hash);
    if (data !== null) openShared(data);
  }

  $('menu-share').addEventListener('click', askShare);
  $('share-yes').addEventListener('click', copyShareLink);
  $('share-no').addEventListener('click', closeShare);
  shareBox.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { e.preventDefault(); closeShare(); }
  });
  win.addEventListener('hashchange', checkHash);

  // ---------- Document layout: the sidebar ----------

  var sidebar = $('doc-sidebar');
  var sheetOpen = $('sheet-open');
  var SIGN = { added: '+', removed: '\u2212', changed: '~', moved: '\u2195\ufe0e' };

  function renderSidebar() {
    var on = isDocMode() && !!layout;
    $('menu-merge').hidden = isDocMode();
    $('merge-doc-note').hidden = !isDocMode();
    $('menu-share').hidden = isDocMode();
    $('share-doc-note').hidden = !isDocMode();
    sidebar.hidden = !on;
    sheetOpen.hidden = !on;
    $('results').classList.toggle('doc-layout', on);
    if (!on) { closeSheet(false); return; }
    var metaA = comparedDocs.a && comparedDocs.a.paragraphs;
    var metaB = comparedDocs.b && comparedDocs.b.paragraphs;
    var items = win.Outline.changes(layout, metaA, metaB);
    var exact = comparedDocs.b && comparedDocs.b.pagesExact ? comparedDocs.b : comparedDocs.a && comparedDocs.a.pagesExact && !comparedDocs.b ? comparedDocs.a : null;
    var sum = win.Outline.summary(result, exact ? win.Outline.changedPages(items, exact.pages) : null);
    var counts = $('doc-counts');
    counts.replaceChildren();
    [['added', '+' + sum.added, 'added'], ['removed', '\u2212' + sum.removed, 'removed'],
      ['changed', String(sum.changed), 'changed'], ['moved', String(sum.moved), 'moved']].forEach(function (x) {
      var d = doc.createElement('div');
      d.className = x[0];
      var dt = doc.createElement('dt');
      dt.textContent = x[2];
      var dd = doc.createElement('dd');
      dd.textContent = x[1];
      d.appendChild(dt);
      d.appendChild(dd);
      counts.appendChild(d);
    });
    var bar = $('doc-bar');
    bar.replaceChildren();
    sum.bar.forEach(function (seg) {
      var span = doc.createElement('span');
      span.className = seg.kind;
      span.style.width = Math.max(0.5, seg.share * 100) + '%';
      bar.appendChild(span);
    });
    $('doc-percent').textContent = sum.percentText;
    $('doc-pages').textContent = sum.pagesText;
    $('doc-pages').hidden = !sum.pagesText;
    if (current >= SIDE_LIMIT) sideAll = true;
    var shown = sideAll ? items : items.slice(0, SIDE_LIMIT);
    var list = $('doc-changes');
    list.replaceChildren();
    shown.forEach(function (it) {
      var li = doc.createElement('li');
      var b = doc.createElement('button');
      b.type = 'button';
      b.className = 'change-item';
      b.setAttribute('data-change', String(it.index));
      if (it.index === current) b.setAttribute('aria-current', 'true');
      // Its name is its text: a hidden "Change 2, changed:" then what shows.
      var said = doc.createElement('span');
      said.className = 'sr-only';
      said.textContent = 'Change ' + (it.index + 1) + ', ' + it.kind + ': ';
      var sign = doc.createElement('span');
      sign.className = 'change-sign ' + it.kind;
      sign.textContent = SIGN[it.kind] || '';
      sign.setAttribute('aria-hidden', 'true');
      var loc = doc.createElement('span');
      loc.className = 'change-loc';
      loc.textContent = it.location.replace(/^Page (\d+)$/, 'p.$1');
      loc.setAttribute('dir', 'auto');
      var from = comparedDocs[it.side];
      var laidOut = { word: 'Word', libreoffice: 'LibreOffice' }[from && from.pageSource];
      if (/^Page /.test(it.location) && laidOut) loc.title = 'Page as last laid out by ' + laidOut;
      var label = doc.createElement('span');
      label.className = 'change-label';
      label.setAttribute('dir', 'auto');
      label.textContent = it.label;
      b.appendChild(said);
      b.appendChild(sign);
      b.appendChild(loc);
      b.appendChild(label);
      li.appendChild(b);
      list.appendChild(li);
    });
    var more = $('doc-more');
    more.hidden = shown.length >= items.length;
    more.textContent = '+ ' + (items.length - shown.length) + ' more';
  }

  // Marks the current change in the list, showing all if it is hidden.
  function markSidebar() {
    if (sidebar.hidden) return;
    if (current >= SIDE_LIMIT && !sideAll) { renderSidebar(); }
    var cur = null;
    Array.prototype.forEach.call(sidebar.querySelectorAll('.change-item'), function (b) {
      var on = Number(b.getAttribute('data-change')) === current;
      if (on) { b.setAttribute('aria-current', 'true'); cur = b; } else b.removeAttribute('aria-current');
    });
    if (cur && cur.scrollIntoView && (!phone || !phone.matches || sidebar.classList.contains('open'))) cur.scrollIntoView({ block: 'nearest' });
  }

  // On a phone the sidebar is a sheet opened from the bottom bar.
  function openSheet() {
    sidebar.classList.add('open');
    sheetOpen.setAttribute('aria-expanded', 'true');
    var focus = sidebar.querySelector('.change-item[aria-current="true"]') || sidebar.querySelector('.change-item') || $('sheet-close');
    focus.focus();
  }

  function closeSheet(refocus) {
    if (!sidebar.classList.contains('open')) return;
    sidebar.classList.remove('open');
    sheetOpen.setAttribute('aria-expanded', 'false');
    if (refocus !== false) sheetOpen.focus();
  }

  function reset() {
    cancelRun();
    shareBox.hidden = true;
    comparedDocs = { a: null, b: null };
    wasDocMode = false;
    sidebar.hidden = true;
    sheetOpen.hidden = true;
    closeSheet(false);
    live = false;
    result = null;
    layout = null;
    current = -1;
    view.clear();
    diff.hidden = true;
    empty.hidden = false;
    empty.textContent = 'Results will appear here.';
    $('invisible').hidden = true;
    chip.hidden = true;
    chip.setAttribute('aria-expanded', 'false');
    approxNote.hidden = true;
    viewNote.hidden = true;
    summary.textContent = '';
    counters.replaceChildren();
    statusBar.hidden = true;
    results.hidden = true;
    setScreen('start');
    updateNav();
  }

  // ---------- Screens ----------

  var results = $('results');

  // 'start': the editor panes; 'results': panes folded into the file bar.
  function setScreen(screen) {
    app.setAttribute('data-screen', screen);
    $('file-bar').hidden = screen !== 'results';
    $('new-confirm').hidden = true;
    // Reopen as goes with the file: in the pane, or in the file bar.
    ['a', 'b'].forEach(function (side) {
      var reopenLabel = doc.querySelector('[data-reopen="' + side + '"]').closest('.reopen');
      var home = screen === 'results' ? $('chip-' + side) : $('file-info-' + side);
      if (reopenLabel.parentNode !== home) home.appendChild(reopenLabel);
      reopenLabel.hidden = !files[side] || !!files[side].doc || !files[side].bytes;
    });
    if (screen === 'start') refreshGutters();
  }

  // Phones show one of Original, Changed or Result at a time.
  function setTab(tab) {
    app.setAttribute('data-tab', tab);
    Array.prototype.forEach.call(doc.querySelectorAll('.phone-tabs [role="tab"]'), function (t) {
      t.setAttribute('aria-selected', String(t.getAttribute('data-tab') === tab));
    });
    if (tab !== 'result') refreshGutters();
  }

  // Compare and show the results (the Compare button, Ctrl+Enter).
  function compareAndShow() {
    if (!textOf('a') && !textOf('b')) { say('Paste or open a text on each side first.'); return; }
    live = true;
    compare();
    setScreen('results');
    setTab('result');
    var top = $('file-bar');
    if (top.scrollIntoView) top.scrollIntoView({ block: 'nearest' });
  }

  function lineCount(text) {
    if (!text) return 0;
    return text.split('\n').length - (/\n$/.test(text) ? 1 : 0);
  }

  function plural(n, one, many) {
    return n.toLocaleString('en') + ' ' + (n === 1 ? one : many);
  }

  // "Original · release-notes.md · 214 lines" for the file bar.
  function updateFileBar() {
    ['a', 'b'].forEach(function (side) {
      var chip2 = $('chip-' + side);
      var t = compared ? compared[side] : textOf(side);
      var d = docs[side];
      var parts = [files[side] ? files[side].name : t ? 'pasted' : 'empty',
        d ? (d.pages ? plural(d.pages, 'page', 'pages') : plural(d.paragraphs.length, 'paragraph', 'paragraphs')) : plural(lineCount(t), 'line', 'lines')];
      if (files[side]) parts.push(d ? files[side].label : files[side].encoding);
      var label = chip2.querySelector('.chip-text') || doc.createElement('span');
      label.className = 'chip-text';
      label.textContent = '';
      var name = doc.createElement('span');
      name.className = 'side';
      name.textContent = side === 'a' ? 'Original' : 'Changed';
      label.appendChild(name);
      label.appendChild(doc.createTextNode(' \u00b7 '));
      // The name is a button that opens another file for this side only.
      var pick = doc.createElement('button');
      pick.type = 'button';
      pick.className = 'chip-file';
      pick.textContent = parts[0];
      pick.setAttribute('data-replace', side);
      pick.title = 'Open another file in its place, or drop one here';
      pick.setAttribute('aria-label', name.textContent + ': ' + parts[0] + '. Open another file in its place');
      label.appendChild(pick);
      label.appendChild(doc.createTextNode(' \u00b7 ' + parts.slice(1).join(' \u00b7 ')));
      if (!label.parentNode) chip2.insertBefore(label, chip2.firstChild);
      // A document's chip offers its extracted text.
      var action = chip2.querySelector('.chip-action');
      if (d && !action) {
        action = doc.createElement('button');
        action.type = 'button';
        action.className = 'link chip-action';
        action.textContent = 'View extracted text';
        action.setAttribute('data-doc-view', side);
        // The visible words first in the name (what voice control users say).
        action.setAttribute('aria-label', 'View extracted text of the ' + (side === 'a' ? 'original' : 'changed') + ' document');
        action.addEventListener('click', function () { viewExtracted(side); });
        label.parentNode.insertBefore(action, label.nextSibling);
      } else if (!d && action) {
        action.remove();
      }
    });
  }

  // The pane header: where the text came from, and how long it is.
  function updatePane(side) {
    var t = textOf(side);
    $('source-' + side).textContent = files[side] ? files[side].name + (files[side].edited ? ' (edited)' : '') : t ? 'pasted' : 'empty';
    $('count-' + side).textContent = docs[side] ? plural(docs[side].paragraphs.length, 'paragraph', 'paragraphs')
      : t ? plural(lineCount(t), 'line', 'lines') + ' \u00b7 ' + plural(t.length, 'character', 'characters') : '';
    $('drop-' + side).hidden = !!t || big[side] !== null || !!docs[side];
  }

  var gutters = [];
  function refreshGutters() {
    gutters.forEach(function (g) { g.refresh(); });
  }

  function onEdit(e) {
    var side = e.target === textA ? 'a' : 'b';
    if (files[side] && !files[side].edited) { files[side].edited = true; showFileInfo(side); }
    updatePane(side);
    onType();
  }

  function onType() {
    win.clearTimeout(timer);
    if (!live) return;
    if (small()) {
      clearComparing();
      timer = win.setTimeout(compare, AUTO_DELAY);
    } else {
      say('These texts are large, so the result updates when you press Compare.', true);
    }
  }

  // ---------- Large texts ----------

  function isLarge(text) {
    if (text.length > LARGE_CHARS) return true;
    var lines = 0;
    for (var i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) {
      if (++lines > LARGE_LINES) return true;
    }
    return false;
  }

  function textOf(side) {
    if (docs[side]) return docs[side].text;
    if (big[side] !== null) return big[side];
    var value = boxes[side].value;
    var kept = exact[side];
    if (kept !== null && kept !== value && kept.replace(/\r\n?/g, '\n') === value) return kept;
    return value;
  }

  function sizeText(text) {
    var lines = text ? text.split('\n').length - (/\n$/.test(text) ? 1 : 0) : 0;
    var mb = text.length / 1e6;
    return 'Large text: ' + lines.toLocaleString('en') + ' lines, ' + (mb >= 1 ? mb.toFixed(1) + ' million' : Math.round(text.length / 1000) + ' thousand') + ' characters';
  }

  // Puts a text on one side: in the text box, or in memory if it is large.
  function setText(side, text, forceBox) {
    setTextOnly(side, text, forceBox);
    updatePane(side);
    if (gutters.length) refreshGutters();
  }

  function setTextOnly(side, text, forceBox) {
    docs[side] = null;
    $('doc-' + side).hidden = true;
    var card = $('big-' + side);
    if (!forceBox && isLarge(text)) {
      big[side] = text;
      boxes[side].value = '';
      boxes[side].hidden = true;
      card.hidden = false;
      card.querySelector('.big-text-size').textContent = sizeText(text);
    } else {
      big[side] = null;
      boxes[side].value = text;
      exact[side] = text;
      boxes[side].hidden = false;
      card.hidden = true;
    }
  }

  // Puts a document on one side: its text in memory, a card in the pane.
  function setDoc(side, d) {
    setTextOnly(side, '');
    docs[side] = d;
    boxes[side].hidden = true;
    $('big-' + side).hidden = true;
    var card = $('doc-' + side);
    card.hidden = false;
    card.querySelector('.doc-card-title').textContent = d.label;
    card.querySelector('.doc-card-size').textContent = docSize(d);
    updatePane(side);
    if (gutters.length) refreshGutters();
  }

  // "12 pages · 340 paragraphs · 18,204 words"
  function docSize(d) {
    var words = (d.text.match(/\S+/g) || []).length;
    var parts = [];
    if (d.pages) parts.push(plural(d.pages, 'page', 'pages'));
    parts.push(plural(d.paragraphs.length, 'paragraph', 'paragraphs'), plural(words, 'word', 'words'));
    return parts.join(' \u00b7 ');
  }

  // Shows the extracted text of a side's document, read-only.
  function viewExtracted(side) {
    var d = docs[side];
    if (!d) return;
    var dialog = $('extracted');
    $('extracted-title').textContent = 'Extracted text of ' + files[side].name;
    $('extracted-text').value = d.text;
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute('open', '');
    $('extracted-text').focus();
    $('extracted-text').setSelectionRange(0, 0);
  }

  // A paste that would make a text large goes to memory, not the box.
  function onPaste(e) {
    var box = e.target;
    var side = box === textA ? 'a' : 'b';
    var pasted = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
    var next = box.value.slice(0, box.selectionStart) + pasted + box.value.slice(box.selectionEnd);
    if (!isLarge(next)) return;
    e.preventDefault();
    setText(side, next);
    $('big-' + side).querySelector('button').focus();
    onType();
  }

  // ---------- Files ----------

  function hasFiles(e) {
    var types = e.dataTransfer && e.dataTransfer.types;
    return !!types && Array.prototype.indexOf.call(types, 'Files') !== -1;
  }

  function showFileInfo(side) {
    var box = $('file-info-' + side);
    var note = $('file-note-' + side);
    var f = files[side];
    box.hidden = !f;
    note.hidden = !f || !f.note;
    doc.querySelector('[data-reopen="' + side + '"]').closest('.reopen').hidden = !f || !!f.doc || !f.bytes;
    updatePane(side);
    if (!f) return;
    note.textContent = f.note || '';
    if (f.doc) { box.querySelector('.file-name').textContent = win.TextFiles.formatSize(f.size) + ' \u00b7 ' + f.label; return; }
    box.querySelector('.file-name').textContent = win.TextFiles.formatSize(f.size) + ' \u00b7 ' + f.encoding +
      (f.bom ? ' with byte order mark' : '') + (f.edited ? ' \u00b7 edited' : '');
    doc.querySelector('[data-reopen="' + side + '"]').value = f.encoding;
  }

  // Decodes the same bytes again in the chosen encoding, for this file
  // only (the choice is not saved), and compares again.
  function reopen(side, encoding) {
    var f = files[side];
    if (!f || !f.bytes) return;
    var out = win.TextFiles.decodeAs(f.bytes, encoding);
    files[side] = { name: f.name, size: f.size, bytes: f.bytes, encoding: out.encoding, bom: out.bom, note: out.note, edited: false };
    setText(side, out.text);
    showFileInfo(side);
    if (result || canAuto()) compare();
    else onType();
  }

  // Reads a file into one side. Binary or unreadable files leave the box
  // as it was and say why.
  function openFile(side, file) {
    var name = file.name || 'The file';
    var ticket = ++opening[side];
    var refuse = function (why) {
      if (ticket !== opening[side]) return;
      // Messages that already say what to do end there.
      say(name + ' ' + why + (/ again$/.test(why) ? '.' : ', so it was not opened.'));
    };
    if (file.size > win.TextFiles.MAX_BYTES) { refuse('is larger than 200 MB'); return Promise.resolve(false); }
    say('Opening ' + name + '\u2026');
    var read = file.arrayBuffer ? file.arrayBuffer() : new Promise(function (resolve, reject) {
      var r = new win.FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
      r.readAsArrayBuffer(file);
    });
    // Resolves true once the side holds the file, false if it was refused.
    return read.then(function (buffer) {
      if (ticket !== opening[side]) return false;
      var bytes = new Uint8Array(buffer);
      if (win.PdfText.isPdf(bytes)) return openPdf(side, name, file.size, bytes, ticket, refuse);
      if (win.Docs.kind(bytes)) return openDocument(side, name, file.size, bytes, ticket, refuse);
      var out = win.TextFiles.decode(bytes);
      if (!out.ok) { refuse(out.message); return false; }
      files[side] = { name: name, size: file.size, bytes: new Uint8Array(buffer), encoding: out.encoding, bom: out.bom, note: out.note, edited: false };
      setText(side, out.text);
      showFileInfo(side);
      say('');
      if (result || canAuto()) compare();
      else onType();
      return true;
    }, function () {
      refuse('could not be read');
      return false;
    });
  }

  // Reads a PDF in a worker of its own, with progress per page and Cancel
  // in the pane. The side keeps what it had until the PDF has been read.
  var pdfReads = { a: null, b: null };
  var lastPdfMode = ''; // where the last PDF was read: worker, blob-worker or page
  function openPdf(side, name, size, bytes, ticket, refuse) {
    if (pdfReads[side]) pdfReads[side].cancel();
    var box = $('reading-' + side);
    var text = box.querySelector('.reading-text');
    var bar = box.querySelector('progress');
    say('');
    text.textContent = 'Reading ' + name + '\u2026';
    bar.removeAttribute('value');
    box.hidden = false;
    var job = win.Runner.readPdf(bytes, function (done, total) {
      if (ticket !== opening[side]) return;
      text.textContent = 'Reading ' + name + ': page ' + Math.min(done + 1, total) + ' of ' + total;
      bar.value = total ? done / total : 0;
    });
    job.name = name;
    pdfReads[side] = job;
    return job.promise.then(function (d) {
      lastPdfMode = job.mode();
      if (pdfReads[side] === job) { pdfReads[side] = null; box.hidden = true; }
      offerUpdate();
      if (ticket !== opening[side]) return;
      files[side] = { name: name, size: size, doc: true, label: d.label, note: d.notes.join(' '), edited: false };
      setDoc(side, d);
      showFileInfo(side);
      if (result || canAuto()) compare();
      else onType();
      return true;
    }, function (e) {
      if (pdfReads[side] === job) { pdfReads[side] = null; box.hidden = true; }
      offerUpdate();
      if (e.cancelled) { if (ticket === opening[side]) say('Reading ' + name + ' was cancelled.'); return false; }
      refuse(e.message);
      return false;
    });
  }

  // Reads a Word or OpenDocument file (in the worker when there is one).
  // A refused file leaves the side as it was.
  function openDocument(side, name, size, bytes, ticket, refuse) {
    say('Reading ' + name + '\u2026');
    extracting++;
    var done = function (v) { extracting--; offerUpdate(); return v; };
    return runner.extract(bytes).then(function (d) {
      if (ticket !== opening[side]) return done(false);
      files[side] = { name: name, size: size, doc: true, label: d.label, note: d.notes.join(' '), edited: false };
      setDoc(side, d);
      showFileInfo(side);
      say('');
      if (result || canAuto()) compare();
      else onType();
      return done(true);
    }, function (e) {
      refuse(e.message);
      return done(false);
    });
  }

  // ---------- The installed app ----------

  // Files opened with the installed app (file handlers, Chromium desktop):
  // the first goes to Original, the second to Changed, then they compare.
  function openLaunched(list) {
    var picked = list.slice(0, 2);
    if (!picked.length) return Promise.resolve();
    if (merging) leaveMerge();
    clearAll();
    return Promise.all(picked.map(function (f, i) { return openFile(i ? 'b' : 'a', f); })).then(function (ok) {
      if (ok.every(Boolean)) compareAndShow();
    });
  }

  if (win.launchQueue && typeof win.launchQueue.setConsumer === 'function') {
    win.launchQueue.setConsumer(function (params) {
      var handles = params && params.files ? Array.prototype.slice.call(params.files, 0, 2) : [];
      if (!handles.length) return;
      Promise.all(handles.map(function (h) { return h.getFile(); })).then(openLaunched, function () {
        say('The files could not be opened.');
      });
    });
  }

  // Served over http(s) the page is an installable app; opened as a file
  // it is not, and the manifest isn't even linked (it would only fail).
  var served = /^https?:$/.test(win.location.protocol);
  if (served) {
    var manifest = doc.createElement('link');
    manifest.rel = 'manifest';
    manifest.href = 'manifest.webmanifest';
    doc.head.appendChild(manifest);
  }

  // The browser's color around the app follows the theme picked.
  function themeColor() {
    var bg = win.getComputedStyle(doc.documentElement).getPropertyValue('--bg').trim();
    if (!bg) return;
    Array.prototype.forEach.call(doc.querySelectorAll('meta[name="theme-color"]'), function (m) {
      // System: each meta's own theme (by its media query); else the one picked.
      var system = doc.documentElement.getAttribute('data-theme-pref') === 'system';
      m.setAttribute('content', system ? m.getAttribute('data-bg') : bg);
    });
  }
  new win.MutationObserver(themeColor).observe(doc.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-theme-pref'] });
  themeColor();

  // ---------- Offline and updates ----------

  // The service worker: over https or on this computer (localhost) only,
  // never from a file. It saves the app so it works offline; a new version
  // waits until the person reloads.
  var extracting = 0; // Word and OpenDocument files being read
  var sw = win.navigator.serviceWorker;
  var secure = served && (win.location.protocol === 'https:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(win.location.hostname));
  var waitingWorker = null;
  var reloading = false;
  var updateBar = $('update-bar');
  var pill = $('privacy-pill');

  function busyWithWork() {
    return !!merging || !!pdfReads.a || !!pdfReads.b || extracting > 0;
  }

  // "A new version is ready · Reload", never during a merge or a read.
  function offerUpdate() {
    updateBar.hidden = !waitingWorker || busyWithWork();
  }

  function worksOffline() {
    pill.title = 'Your texts and files stay on this device.' + (sw && sw.controller ? ' Works offline.' : '');
    $('menu-offline-pdf').hidden = !(sw && sw.controller);
  }

  // Asks the service worker something; resolves with its reply.
  function askWorker(message) {
    return new Promise(function (resolve, reject) {
      if (!sw || !sw.controller) { reject(new Error('no worker')); return; }
      var channel = new win.MessageChannel();
      channel.port1.onmessage = function (e) { resolve(e.data); };
      sw.controller.postMessage(message, [channel.port2]);
    });
  }

  function megabytes(n) {
    return (n / 1048576).toFixed(1) + ' MB';
  }

  function watchWorker(reg) {
    var waitFor = function (w) {
      if (!w) return;
      w.addEventListener('statechange', function () {
        if (w.state === 'installed' && sw.controller) { waitingWorker = w; offerUpdate(); }
      });
    };
    if (reg.waiting && sw.controller) { waitingWorker = reg.waiting; offerUpdate(); }
    waitFor(reg.installing);
    reg.addEventListener('updatefound', function () { waitFor(reg.installing); });
  }

  if (secure && sw) {
    sw.register('sw.js', { scope: './', updateViaCache: 'none' }).then(watchWorker, function () { /* no offline use, nothing else changes */ });
    sw.addEventListener('controllerchange', function () {
      worksOffline();
      // Only after the person pressed Reload.
      if (reloading) win.location.reload();
    });
    worksOffline();
  }

  $('update-reload').addEventListener('click', function () {
    if (!waitingWorker || busyWithWork()) return;
    reloading = true;
    waitingWorker.postMessage({ type: 'skip-waiting' });
  });

  // "Make PDF reading available offline": the worker saves pdf.js (the
  // page itself can't fetch anything, by its policy).
  var offlinePdf = $('menu-offline-pdf');
  offlinePdf.textContent = 'Make PDF reading available offline (' + megabytes(win.SwCore.PDFJS_BYTES) + ')';
  offlinePdf.addEventListener('click', function () {
    setMenu(false);
    say('Saving PDF reading for offline use (' + megabytes(win.SwCore.PDFJS_BYTES) + ')\u2026');
    askWorker({ type: 'cache-pdf' }).then(function (r) {
      say(r && r.ok ? 'PDF reading now works offline (' + megabytes(r.bytes) + ' saved).' : 'PDF reading could not be saved for offline use. Try again while online.');
    }, function () {
      say('PDF reading could not be saved for offline use.');
    });
  });

  // ---------- Install ----------

  // "Install app" when the browser offers it: in the menu, and in the
  // header unless the person closed that offer (remembered); gone once
  // installed.
  var DISMISSED = 'text-diff.installDismissed';
  var installEvent = null;
  var installItem = $('menu-install');
  var installOffer = $('install-offer');
  function dismissed() {
    try { return !!storage && storage.getItem(DISMISSED) === '1'; } catch (e) { return false; }
  }
  function showInstall() {
    installItem.hidden = !installEvent;
    installOffer.hidden = !installEvent || dismissed();
  }
  function install() {
    setMenu(false);
    if (!installEvent) return;
    var ev = installEvent;
    installEvent = null;
    showInstall();
    ev.prompt();
  }
  win.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    installEvent = e;
    showInstall();
  });
  win.addEventListener('appinstalled', function () {
    installEvent = null;
    showInstall();
    say('Text Diff is installed.');
  });
  installItem.addEventListener('click', install);
  $('install-header').addEventListener('click', install);
  $('install-dismiss').addEventListener('click', function () {
    try { if (storage) storage.setItem(DISMISSED, '1'); } catch (e) { /* not remembered, still hidden now */ }
    showInstall();
    say('Install app is still in the \u22ef menu.');
    var first = doc.querySelector('.theme-switch button');
    if (first) first.focus();
  });

  // ---------- Navigation ----------

  function updateNav() {
    var total = layout ? layout.changes.length : 0;
    prev.disabled = total === 0 || current <= 0;
    next.disabled = total === 0 || current >= total - 1;
    position.textContent = total === 0 ? '' : current < 0 ? total + (total === 1 ? ' change' : ' changes') : (current + 1) + ' of ' + total;
    position.setAttribute('aria-label', total === 0 ? 'No changes' : current < 0 ? position.textContent : 'Change ' + (current + 1) + ' of ' + total);
  }

  function setCurrent(index, scroll) {
    if (!layout || index < 0 || index >= layout.changes.length) return;
    current = index;
    view.setCurrent(index, scroll !== false);
    updateNav();
    markSidebar();
    announce.textContent = 'Change ' + (index + 1) + ' of ' + layout.changes.length;
  }

  function step(delta) {
    if (!layout || !layout.changes.length) return;
    var target = current < 0 ? (delta > 0 ? 0 : layout.changes.length - 1) : current + delta;
    setCurrent(Math.max(0, Math.min(layout.changes.length - 1, target)));
  }

  // ---------- Wiring ----------

  Array.prototype.forEach.call(doc.querySelectorAll('[data-open-file]'), function (button) {
    var side = button.getAttribute('data-open-file');
    var input = $('file-' + side);
    button.addEventListener('click', function () { input.click(); });
    input.addEventListener('change', function () {
      if (input.files && input.files[0]) openFile(side, input.files[0]);
      input.value = '';
    });
    // Each box also takes a dropped file.
    var panel = button.closest('.pane');
    panel.addEventListener('dragover', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      panel.classList.add('drop-target');
    });
    panel.addEventListener('dragleave', function (e) {
      if (!panel.contains(e.relatedTarget)) panel.classList.remove('drop-target');
    });
    panel.addEventListener('drop', function (e) {
      panel.classList.remove('drop-target');
      if (!hasFiles(e)) return;
      e.preventDefault();
      openFile(side, e.dataTransfer.files[0]);
    });
  });

  $('compare').addEventListener('click', compareAndShow);
  $('edit-texts').addEventListener('click', function () {
    setScreen('start');
    setTab('a');
    textA.focus();
  });
  Array.prototype.forEach.call(doc.querySelectorAll('.phone-tabs [role="tab"]'), function (t) {
    t.addEventListener('click', function () { setTab(t.getAttribute('data-tab')); });
  });
  chip.addEventListener('click', function () {
    var open = invisibleBox.hidden;
    invisibleBox.hidden = !open;
    chip.setAttribute('aria-expanded', String(open));
  });

  // The ⋯ menu.
  function setMenu(open) {
    moreMenu.hidden = !open;
    moreButton.setAttribute('aria-expanded', String(open));
    if (open) {
      var first = moreMenu.querySelector('input, button, select');
      if (first) first.focus();
    }
  }
  moreButton.addEventListener('click', function () { setMenu(moreMenu.hidden); });
  moreMenu.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { setMenu(false); moreButton.focus(); }
  });
  doc.addEventListener('click', function (e) {
    if (!moreMenu.hidden && !moreMenu.contains(e.target) && e.target !== moreButton) setMenu(false);
  });

  // The comparison options, opened from the Compare bar or the menu.
  function setOptions(open) {
    optionsBox.hidden = !open;
    optionsToggle.setAttribute('aria-expanded', String(open));
    optionsToggle.textContent = open ? 'Hide options' : 'Options';
  }
  optionsToggle.addEventListener('click', function () { setOptions(optionsBox.hidden); });
  $('menu-options').addEventListener('click', function () {
    setMenu(false);
    setScreen('start');
    setTab('a');
    setOptions(true);
    var first = optionsBox.querySelector('input');
    if (first) first.focus();
  });

  // Ctrl+Enter (⌘+Enter on a Mac) compares, from anywhere.
  var mac = /Mac|iPhone|iPad/.test(win.navigator.platform || '');
  if (mac) $('kbd-hint').replaceChildren((function () { var k = doc.createElement('kbd'); k.textContent = '\u2318'; return k; }()), doc.createTextNode(' + '), (function () { var k = doc.createElement('kbd'); k.textContent = 'Enter'; return k; }()));
  doc.addEventListener('keydown', function (e) {
    // Not while merging: comparing again would drop the merge.
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey && !merging) {
      e.preventDefault();
      compareAndShow();
    }
  });

  // "Try an example": a short realistic pair with each kind of change.
  var EXAMPLE_A = [
    '# Release notes', '', '## Version 2.4', '', 'Released on March 3, 2026.', '',
    '- Faster startup on older phones', '- Export to CSV and PDF', '',
    '## Known issues', '', '- Printing is slow on Firefox', '- Large tables scroll slowly on phones', '',
    '## Settings', '', 'timeout: 30', 'retries: 3', '',
    '## Thanks', '', 'Thanks to everyone who tested the beta.', 'We read every report you sent.', ''
  ].join('\n');
  var EXAMPLE_B = [
    '# Release notes', '', '## Version 2.4', '', 'Released on March 10, 2026.', '',
    '- Dark mode follows your system setting', '- Search works offline', '- Export to CSV and PDF', '',
    '## Settings', '', 'timeout: 45', 'retries: 3', '',
    '## Thanks', '', 'Thanks to everyone who reported bugs in the beta.', 'We read every report you sent.', '',
    '## Known issues', '', '- Printing is slow on Firefox', '- Large tables scroll slowly on phones', ''
  ].join('\n');
  Array.prototype.forEach.call(doc.querySelectorAll('[data-example]'), function (b) {
    b.addEventListener('click', function () {
      files.a = files.b = null;
      showFileInfo('a');
      showFileInfo('b');
      setText('a', EXAMPLE_A);
      setText('b', EXAMPLE_B);
      say('An example is in both boxes. Press Compare to see the changes.', true);
      textA.focus();
    });
  });
  Array.prototype.forEach.call(doc.querySelectorAll('[data-reopen]'), function (select) {
    select.addEventListener('change', function () { reopen(select.getAttribute('data-reopen'), select.value); });
  });
  $('copy-patch').addEventListener('click', function () {
    var patch = makePatch();
    copyText(patch).then(function (ok) {
      say(ok ? 'Patch copied.' : 'The patch could not be copied here; use Download patch instead.');
    });
  });
  $('download-patch').addEventListener('click', function () {
    var name = download(new win.Blob([makePatch()], { type: 'text/x-diff' }), patchFileName());
    say('Patch downloaded as ' + name + '.');
  });
  $('cancel').addEventListener('click', function () {
    cancelRun();
    say('Comparison cancelled.', true);
  });
  $('swap').addEventListener('click', function () {
    var sa = { text: textOf('a'), doc: docs.a };
    var sb = { text: textOf('b'), doc: docs.b };
    var place = function (side, x) { if (x.doc) setDoc(side, x.doc); else setText(side, x.text); };
    place('a', sb);
    place('b', sa);
    var f = files.a;
    files.a = files.b;
    files.b = f;
    showFileInfo('a');
    showFileInfo('b');
    if (result || canAuto()) compare();
    if (result) updateFileBar();
  });
  // Empties both sides (stopping any comparison) and shows the start screen.
  function clearAll() {
    ['a', 'b'].forEach(function (side) { opening[side]++; if (pdfReads[side]) pdfReads[side].cancel(); });
    setText('a', '');
    setText('b', '');
    files.a = files.b = null;
    showFileInfo('a');
    showFileInfo('b');
    win.clearTimeout(timer);
    say('');
    reset();
    setTab('a');
    textA.focus();
  }
  $('clear').addEventListener('click', clearAll);

  // New comparison: back to the empty start screen. Typed text (not from
  // a file, or a file edited here) can't be opened again, so that asks
  // first, in the page; opened files go without asking.
  var confirmBox = $('new-confirm');
  function hasTyped() {
    return ['a', 'b'].some(function (side) {
      return textOf(side) !== '' && (!files[side] || files[side].edited);
    });
  }
  function closeConfirm() {
    confirmBox.hidden = true;
    var back = $('new-comparison');
    (back.offsetParent ? back : moreButton).focus();
  }
  function newComparison() {
    setMenu(false);
    if (hasTyped()) {
      confirmBox.hidden = false;
      $('new-confirm-no').focus();
      return;
    }
    confirmBox.hidden = true;
    clearAll();
  }
  $('new-comparison').addEventListener('click', newComparison);
  $('menu-new').addEventListener('click', newComparison);
  $('new-confirm-yes').addEventListener('click', function () {
    confirmBox.hidden = true;
    clearAll();
  });
  $('new-confirm-no').addEventListener('click', closeConfirm);
  confirmBox.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { e.preventDefault(); closeConfirm(); }
  });
  // Alt+N on the results screen (by key position, so it works on a Mac).
  doc.addEventListener('keydown', function (e) {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.code !== 'KeyN') return;
    if (app.getAttribute('data-screen') !== 'results' || !confirmBox.hidden) return;
    e.preventDefault();
    newComparison();
  });

  // The file names in the file bar: click or drop to replace one side,
  // which compares again at once.
  ['a', 'b'].forEach(function (side) {
    var chipEl = $('chip-' + side);
    chipEl.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('[data-replace]')) $('file-' + side).click();
    });
    chipEl.addEventListener('dragover', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      var b = chipEl.querySelector('.chip-file');
      if (b) b.classList.add('drop-target');
    });
    chipEl.addEventListener('dragleave', function () {
      var b = chipEl.querySelector('.chip-file');
      if (b) b.classList.remove('drop-target');
    });
    chipEl.addEventListener('drop', function (e) {
      var b = chipEl.querySelector('.chip-file');
      if (b) b.classList.remove('drop-target');
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      openFile(side, e.dataTransfer.files[0]);
    });
  });
  textA.addEventListener('input', onEdit);
  textB.addEventListener('input', onEdit);
  textA.addEventListener('paste', onPaste);
  textB.addEventListener('paste', onPaste);
  Array.prototype.forEach.call(doc.querySelectorAll('[data-big-edit]'), function (button) {
    button.addEventListener('click', function () {
      var side = button.getAttribute('data-big-edit');
      setText(side, textOf(side), true);
      boxes[side].focus();
    });
  });
  Array.prototype.forEach.call(doc.querySelectorAll('[data-big-remove]'), function (button) {
    button.addEventListener('click', function () {
      var side = button.getAttribute('data-big-remove');
      setText(side, '');
      files[side] = null;
      showFileInfo(side);
      boxes[side].focus();
      onType();
    });
  });
  Array.prototype.forEach.call(doc.querySelectorAll('[data-doc-remove]'), function (button) {
    button.addEventListener('click', function () {
      var side = button.getAttribute('data-doc-remove');
      opening[side]++;
      setText(side, '');
      files[side] = null;
      showFileInfo(side);
      boxes[side].focus();
      onType();
    });
  });
  Array.prototype.forEach.call(doc.querySelectorAll('[data-read-cancel]'), function (button) {
    button.addEventListener('click', function () {
      var side = button.getAttribute('data-read-cancel');
      if (pdfReads[side]) pdfReads[side].cancel();
    });
  });
  Array.prototype.forEach.call(doc.querySelectorAll('[data-doc-view]'), function (button) {
    button.addEventListener('click', function () { viewExtracted(button.getAttribute('data-doc-view')); });
  });
  $('extracted-close').addEventListener('click', function () { $('extracted').close(); });
  $('doc-changes').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('.change-item') : null;
    if (!b) return;
    setCurrent(Number(b.getAttribute('data-change')));
    if (sidebar.classList.contains('open')) closeSheet();
  });
  $('doc-more').addEventListener('click', function () {
    sideAll = true;
    var focusAt = sidebar.querySelectorAll('.change-item').length;
    renderSidebar();
    var items = sidebar.querySelectorAll('.change-item');
    if (items[focusAt]) items[focusAt].focus();
  });
  sheetOpen.addEventListener('click', function () {
    if (sidebar.classList.contains('open')) closeSheet(); else openSheet();
  });
  $('sheet-close').addEventListener('click', function () { closeSheet(); });
  sidebar.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && sidebar.classList.contains('open')) { e.preventDefault(); closeSheet(); }
  });
  $('options').addEventListener('change', onSettingChange);
  $('toolbar').addEventListener('change', onSettingChange);
  prev.addEventListener('click', function () { step(-1); });
  next.addEventListener('click', function () { step(1); });

  // Typing in a text box, a field or the merged result: single-key and
  // undo shortcuts are left to it.
  function typing(t) {
    return !!t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.isContentEditable);
  }

  var shortcutsDialog = $('shortcuts-dialog');
  var shortcutsFrom = null; // where focus goes back to
  function showShortcuts() {
    var from = doc.activeElement;
    // Opened from the menu, which closes: back to the menu's button.
    shortcutsFrom = from && moreMenu.contains(from) ? moreButton : from;
    setMenu(false);
    if (shortcutsDialog.open) return;
    if (shortcutsDialog.showModal) shortcutsDialog.showModal(); else shortcutsDialog.setAttribute('open', '');
    $('shortcuts-close').focus();
  }
  $('menu-shortcuts').addEventListener('click', showShortcuts);
  $('shortcuts-close').addEventListener('click', function () { shortcutsDialog.close(); });
  shortcutsDialog.addEventListener('close', function () {
    if (shortcutsFrom && doc.contains(shortcutsFrom) && shortcutsFrom.offsetParent !== null) shortcutsFrom.focus();
    else moreButton.focus();
  });

  var VIEWS = ['split', 'inline', 'changes', 'redline'];

  // Shortcuts outside text boxes: ? this list; Alt+1 to 4 the views (by key
  // position, so Option+digit works on a Mac); M merging; Ctrl+Z and
  // Ctrl+Shift+Z (Ctrl+Y) undo and redo merge choices.
  doc.addEventListener('keydown', function (e) {
    if (typing(e.target) || e.defaultPrevented) return;
    var mod = e.ctrlKey || e.metaKey;
    if (e.key === '?' && !mod && !e.altKey) {
      e.preventDefault();
      showShortcuts();
      return;
    }
    var digit = /^Digit([1-4])$/.exec(e.code);
    if (digit && e.altKey && !mod && !e.shiftKey && result && app.getAttribute('data-screen') === 'results') {
      e.preventDefault();
      var radio = doc.querySelector('#toolbar input[name="view"][value="' + VIEWS[Number(digit[1]) - 1] + '"]');
      if (radio && !radio.checked) {
        radio.checked = true;
        radio.dispatchEvent(new win.Event('change', { bubbles: true }));
      }
      say('View: ' + radio.parentNode.textContent.trim() + '.');
      return;
    }
    if (merging && mod && !e.altKey && (e.code === 'KeyZ' || e.code === 'KeyY')) {
      e.preventDefault();
      mergeUndo(e.code === 'KeyY' || e.shiftKey);
      return;
    }
    if (!mod && !e.altKey && (e.key === 'm' || e.key === 'M') && app.getAttribute('data-screen') === 'results' && canMerge() && !merging) {
      e.preventDefault();
      enterMerge();
    }
  });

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

  gutters = [win.Editor.attach(textA, $('gutter-a')), win.Editor.attach(textB, $('gutter-b'))];
  results.hidden = true;
  syncControls();
  updatePane('a');
  updatePane('b');
  setScreen('start');
  updateNav();
  checkHash();

  return {
    theme: theme,
    compare: compare,
    runner: function () { return runner.mode(); },
    busy: function () { return runner.busy(); },
    // Puts a text on one side (large texts are kept out of the text box).
    setText: function (side, text) { setText(side, String(text)); onType(); },
    files: function () { return { a: files.a, b: files.b }; },
    screen: function () { return app.getAttribute('data-screen'); },
    pdfReader: function () { return lastPdfMode; },
    state: function () {
      return { result: result, layout: layout, current: current, settings: settings, view: view, compared: compared };
    }
  };
}(window));

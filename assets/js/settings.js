/* Settings: saving and loading the user's settings. Pure: no DOM, and the
 * storage object (localStorage in the page) is passed in. Every value is
 * checked against the schema; anything unknown, missing or invalid falls
 * back to its default. Texts and files are never stored, only settings.
 * Exposes one global: Settings. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Settings = api;
}(this, function () {
  'use strict';

  var KEY = 'text-diff.settings';
  var MAX_STORED_LENGTH = 10000;

  // name -> { type, default, and values for a choice }. A choice's values
  // may be strings or numbers; the value must be one of them exactly.
  var SCHEMA = {
    // What counts as a change (passed to the diff engine).
    ignoreWhitespace: { type: 'choice', values: ['none', 'all', 'trailing', 'amount'], default: 'none' },
    ignoreCase: { type: 'boolean', default: false },
    ignoreBlankLines: { type: 'boolean', default: false },
    normalizeLineEndings: { type: 'boolean', default: true },
    normalizeUnicode: { type: 'boolean', default: true },
    // How the result is shown.
    view: { type: 'choice', values: ['split', 'inline', 'changes', 'redline'], default: 'split' },
    detail: { type: 'choice', values: ['lines', 'words', 'chars'], default: 'words' },
    contextLines: { type: 'choice', values: [0, 3, 5, 10], default: 3 },
    showWhitespace: { type: 'boolean', default: false },
    // 'auto' until chosen: monospace, except proportional in Redline.
    textFont: { type: 'choice', values: ['auto', 'mono', 'proportional'], default: 'auto' }
  };
  var DIFF_OPTIONS = ['ignoreWhitespace', 'ignoreCase', 'ignoreBlankLines', 'normalizeLineEndings', 'normalizeUnicode'];
  var NAMES = Object.keys(SCHEMA);

  function isValid(name, value) {
    var rule = SCHEMA[name];
    if (!rule) return false;
    switch (rule.type) {
      case 'boolean': return value === true || value === false;
      case 'choice':
        return (typeof value === 'string' || typeof value === 'number') && rule.values.indexOf(value) !== -1;
      default: return false;
    }
  }

  function defaults() {
    var out = {};
    for (var i = 0; i < NAMES.length; i++) out[NAMES[i]] = SCHEMA[NAMES[i]].default;
    return out;
  }

  // Returns a complete, valid settings object built only from schema names.
  function clean(input) {
    var out = defaults();
    if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
    for (var i = 0; i < NAMES.length; i++) {
      var name = NAMES[i];
      if (!Object.prototype.hasOwnProperty.call(input, name)) continue;
      var value;
      try { value = input[name]; } catch (e) { continue; }
      // + 0 turns -0 into 0, so a value reads back as it was saved.
      if (isValid(name, value)) out[name] = typeof value === 'number' ? value + 0 : value;
    }
    return out;
  }

  // Reads settings from storage. Never throws: a missing, oversized,
  // damaged or unreadable entry gives the defaults.
  function load(storage) {
    var raw = null;
    try { raw = storage && storage.getItem(KEY); } catch (e) { raw = null; }
    if (typeof raw !== 'string' || raw.length > MAX_STORED_LENGTH) return defaults();
    var parsed;
    try { parsed = JSON.parse(raw); } catch (e) { return defaults(); }
    return clean(parsed);
  }

  // Writes the cleaned settings. Returns the saved object, or null when
  // storage is unavailable or full.
  function save(storage, settings) {
    var value = clean(settings);
    try {
      storage.setItem(KEY, JSON.stringify(value));
      return value;
    } catch (e) {
      return null;
    }
  }

  // The engine's options from a settings object.
  function diffOptions(settings) {
    var s = clean(settings);
    var out = {};
    for (var i = 0; i < DIFF_OPTIONS.length; i++) out[DIFF_OPTIONS[i]] = s[DIFF_OPTIONS[i]];
    return out;
  }

  // The font the results use in a view: 'mono' or 'proportional'.
  function fontFor(settings, view) {
    var f = clean(settings).textFont;
    if (f !== 'auto') return f;
    return view === 'redline' ? 'proportional' : 'mono';
  }

  // The active comparison options in words: { ignored: [...], same:
  // [...], text } for the Compare bar and the status bar.
  function describe(settings) {
    var s = clean(settings);
    var ignored = [];
    var ws = { all: 'all whitespace', trailing: 'trailing spaces', amount: 'amount of whitespace' }[s.ignoreWhitespace];
    if (ws) ignored.push(ws);
    if (s.ignoreCase) ignored.push('case');
    if (s.ignoreBlankLines) ignored.push('blank lines');
    var same = [];
    if (s.normalizeLineEndings) same.push('line endings');
    if (s.normalizeUnicode) same.push('Unicode forms');
    var parts = [ignored.length ? 'Ignoring ' + ignored.join(', ') : 'Comparing exactly'];
    if (same.length) parts.push(same.join(' and ') + ' treated the same');
    return { ignored: ignored, same: same, text: parts.join(' \u00b7 ') };
  }

  return {
    KEY: KEY,
    describe: describe,
    fontFor: fontFor,
    diffOptions: diffOptions,
    SCHEMA: SCHEMA,
    defaults: defaults,
    isValid: isValid,
    clean: clean,
    load: load,
    save: save
  };
}));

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

  // name -> { type, default, and either values (enum) or min/max (integer) }
  var SCHEMA = {
    granularity: { type: 'enum', values: ['word', 'char', 'line'], default: 'word' },
    view: { type: 'enum', values: ['split', 'unified'], default: 'split' },
    ignoreCase: { type: 'boolean', default: false },
    ignoreWhitespace: { type: 'boolean', default: false },
    contextLines: { type: 'integer', min: 0, max: 20, default: 3 }
  };
  var NAMES = Object.keys(SCHEMA);

  function isValid(name, value) {
    var rule = SCHEMA[name];
    if (!rule) return false;
    switch (rule.type) {
      case 'boolean': return value === true || value === false;
      case 'enum': return typeof value === 'string' && rule.values.indexOf(value) !== -1;
      case 'integer':
        return typeof value === 'number' && Math.floor(value) === value &&
          value >= rule.min && value <= rule.max;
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
      if (isValid(name, value)) out[name] = SCHEMA[name].type === 'integer' ? value + 0 : value;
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

  return {
    KEY: KEY,
    SCHEMA: SCHEMA,
    defaults: defaults,
    isValid: isValid,
    clean: clean,
    load: load,
    save: save
  };
}));

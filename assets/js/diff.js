/* Diff: the diff engine. Pure: no DOM, tested in Node.
 * Placeholder for now; comparing texts comes in a later step.
 * Exposes one global: Diff. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Diff = api;
}(this, function () {
  'use strict';

  return {
    // False until the engine exists, so the page can say so.
    ready: false
  };
}));

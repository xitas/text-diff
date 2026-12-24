/* Editor: line numbers next to a text box. Page UI only.
 *
 * A text box can't number its lines, and its lines wrap. So a hidden
 * mirror with the same width, font and wrapping measures how tall each
 * line really is, and the gutter gets one number per line at that height.
 * The gutter follows the box's scrolling, and is measured again after
 * typing, resizing and changes in wrapping (all batched into one frame).
 * Exposes one global: Editor. */
var Editor = (function (win) {
  'use strict';

  var doc = win.document;
  var COPY = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'tabSize', 'whiteSpace',
    'overflowWrap', 'wordBreak', 'paddingLeft', 'paddingRight', 'boxSizing'];

  function attach(textarea, gutter) {
    var inner = gutter.firstElementChild;
    var mirror = doc.createElement('div');
    mirror.setAttribute('aria-hidden', 'true');
    mirror.style.cssText = 'position:absolute;left:-10000px;top:0;visibility:hidden;height:auto;overflow:hidden;';
    doc.body.appendChild(mirror);
    var frame = 0;
    var lastKey = '';

    function measure() {
      frame = 0;
      if (textarea.hidden || !textarea.offsetParent) return;
      var cs = win.getComputedStyle(textarea);
      for (var i = 0; i < COPY.length; i++) mirror.style[COPY[i]] = cs[COPY[i]];
      // The width text wraps at: the box without its scroll bar.
      var width = textarea.clientWidth;
      var value = textarea.value;
      var key = width + '|' + cs.whiteSpace + '|' + cs.fontSize + '|' + value.length + '|' + value;
      if (key === lastKey) { sync(); return; }
      lastKey = key;
      mirror.style.width = width + 'px';
      var lines = value.split('\n');
      var parts = [];
      for (var k = 0; k < lines.length; k++) {
        var d = doc.createElement('div');
        // An empty line still takes one line of height.
        d.textContent = lines[k] || '\u200b';
        parts.push(d);
      }
      mirror.replaceChildren.apply(mirror, parts);
      var nums = [];
      for (var n = 0; n < parts.length; n++) {
        var g = doc.createElement('div');
        g.textContent = String(n + 1);
        g.style.height = parts[n].getBoundingClientRect().height + 'px';
        nums.push(g);
      }
      inner.replaceChildren.apply(inner, nums);
      sync();
    }

    function sync() {
      gutter.scrollTop = textarea.scrollTop;
    }

    function schedule() {
      if (!frame) frame = win.requestAnimationFrame(measure);
    }

    textarea.addEventListener('input', schedule);
    textarea.addEventListener('scroll', sync, { passive: true });
    if (win.ResizeObserver) new win.ResizeObserver(schedule).observe(textarea);
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(schedule);
    schedule();
    return {
      refresh: function () { lastKey = ''; schedule(); },
      measureNow: measure
    };
  }

  return { attach: attach };
}(window));

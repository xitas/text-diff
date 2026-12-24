/* Xml: a small, strict XML parser for the parts of Word and OpenDocument
 * files. Pure: no DOM, so it runs in Node, in a Web Worker (which has no
 * DOMParser) and on the page.
 *
 * parse(text, options) returns the root element:
 *   { name, attrs: { name: value }, children: [element | string] }
 * Names are 'prefix:local'. Known namespaces get a fixed prefix whatever
 * the file calls them (see NAMESPACES), so 'w:p' is always a Word
 * paragraph; other namespaced names keep their own prefix.
 *
 * Safe by design for untrusted files: a DOCTYPE (and so any entity
 * declaration) is refused, only the five built-in entities and numeric
 * character references are read, and nesting depth is limited.
 * Errors throw an Error whose message says what is wrong.
 * Exposes one global: Xml. */
(function (root, factory) {
  'use strict';
  var api = factory();
  api.factory = factory; // for building the Blob worker from loaded code
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Xml = api;
}(this, function () {
  'use strict';

  var MAX_DEPTH = 256;

  var NAMESPACES = {
    'http://schemas.openxmlformats.org/wordprocessingml/2006/main': 'w',
    'http://purl.oclc.org/ooxml/wordprocessingml/main': 'w',
    'http://schemas.openxmlformats.org/package/2006/relationships': 'pr',
    'http://schemas.openxmlformats.org/package/2006/content-types': 'ct',
    'http://schemas.openxmlformats.org/markup-compatibility/2006': 'mc',
    'urn:oasis:names:tc:opendocument:xmlns:office:1.0': 'office',
    'urn:oasis:names:tc:opendocument:xmlns:text:1.0': 'text',
    'urn:oasis:names:tc:opendocument:xmlns:table:1.0': 'table',
    'urn:oasis:names:tc:opendocument:xmlns:style:1.0': 'style',
    'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0': 'fo',
    'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0': 'manifest',
    'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0': 'draw'
  };

  var ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
  var NAME = /[^\s/>=]+/y;
  var ATTR = /\s*([^\s/>=]+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;

  function fail(why, at) {
    throw new Error('The XML is damaged: ' + why + ' (at character ' + at + ')');
  }

  function decode(s, at) {
    if (s.indexOf('&') === -1) return s;
    return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);?/g, function (m, ref) {
      if (m[m.length - 1] !== ';') fail('an unfinished character reference', at);
      if (ref[0] === '#') {
        var code = ref[1] === 'x' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
        if (!(code > 0 && code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff)) fail('a bad character reference', at);
        return String.fromCodePoint(code);
      }
      if (!Object.prototype.hasOwnProperty.call(ENTITIES, ref)) fail('an unknown entity &' + ref + ';', at);
      return ENTITIES[ref];
    });
  }

  // Resolves 'p:local' with the namespace declarations in scope.
  function resolve(qname, scope, isAttr) {
    var colon = qname.indexOf(':');
    var prefix = colon === -1 ? '' : qname.slice(0, colon);
    var local = colon === -1 ? qname : qname.slice(colon + 1);
    if (prefix === 'xml' || prefix === 'xmlns') return qname;
    if (!prefix && isAttr) return local; // unprefixed attributes have no namespace
    var uri = scope[prefix];
    if (uri === undefined) return qname;
    var known = NAMESPACES[uri];
    if (known) return known + ':' + local;
    return prefix ? qname : local;
  }

  function parse(text) {
    if (typeof text !== 'string') throw new Error('The XML is not text');
    var i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
    var n = text.length;
    var stack = [];
    var scopes = [{ '': undefined }];
    var root = null;
    var top = null;

    function addText(s, at) {
      if (!top) {
        if (/\S/.test(s)) fail('text outside the root element', at);
        return;
      }
      top.children.push(s);
    }

    while (i < n) {
      var lt = text.indexOf('<', i);
      if (lt === -1) { addText(decode(text.slice(i), i), i); break; }
      if (lt > i) addText(decode(text.slice(i, lt), i), i);
      var c = text.charCodeAt(lt + 1);
      if (c === 0x3f) { // <? ... ?>
        var pe = text.indexOf('?>', lt + 2);
        if (pe === -1) fail('an unfinished processing instruction', lt);
        i = pe + 2;
        continue;
      }
      if (c === 0x21) { // <!
        if (text.startsWith('<!--', lt)) {
          var ce = text.indexOf('-->', lt + 4);
          if (ce === -1) fail('an unfinished comment', lt);
          i = ce + 3;
          continue;
        }
        if (text.startsWith('<![CDATA[', lt)) {
          var de = text.indexOf(']]>', lt + 9);
          if (de === -1) fail('an unfinished CDATA section', lt);
          addText(text.slice(lt + 9, de), lt);
          i = de + 3;
          continue;
        }
        fail('a DOCTYPE or declaration, which is not allowed', lt);
      }
      if (c === 0x2f) { // </name>
        var ge = text.indexOf('>', lt + 2);
        if (ge === -1) fail('an unfinished end tag', lt);
        var qn = text.slice(lt + 2, ge).trim();
        if (!top || top.qname !== qn) fail('a mismatched end tag </' + qn + '>', lt);
        delete top.qname;
        stack.pop();
        scopes.pop();
        top = stack[stack.length - 1] || null;
        i = ge + 1;
        continue;
      }
      // A start tag.
      NAME.lastIndex = lt + 1;
      var m = NAME.exec(text);
      if (!m || m.index !== lt + 1) fail('a bad tag', lt);
      var qname = m[0];
      var j = NAME.lastIndex;
      var raw = [];
      var scope = null;
      for (;;) {
        ATTR.lastIndex = j;
        var am = ATTR.exec(text);
        if (!am) break;
        var an = am[1];
        var av = decode(am[2] !== undefined ? am[2] : am[3], j);
        if (an === 'xmlns' || an.startsWith('xmlns:')) {
          if (!scope) scope = Object.create(scopes[scopes.length - 1]);
          scope[an === 'xmlns' ? '' : an.slice(6)] = av;
        }
        raw.push(an, av);
        j = ATTR.lastIndex;
      }
      while (j < n && /\s/.test(text[j])) j++;
      var selfClose = false;
      if (text[j] === '/') { selfClose = true; j++; }
      if (text[j] !== '>') fail('a bad attribute in <' + qname + '>', j);
      scope = scope || scopes[scopes.length - 1];
      var attrs = {};
      for (var k = 0; k < raw.length; k += 2) {
        if (raw[k] === 'xmlns' || raw[k].startsWith('xmlns:')) continue;
        attrs[resolve(raw[k], scope, true)] = raw[k + 1];
      }
      var el = { name: resolve(qname, scope, false), attrs: attrs, children: [] };
      if (top) top.children.push(el);
      else if (root) fail('a second root element', lt);
      else root = el;
      if (!selfClose) {
        if (stack.length >= MAX_DEPTH) fail('elements nested too deeply', lt);
        el.qname = qname;
        stack.push(el);
        scopes.push(scope);
        top = el;
      }
      i = j + 1;
    }
    if (stack.length) fail('an unclosed <' + stack[stack.length - 1].qname + '>', n);
    if (!root) fail('no root element', 0);
    return root;
  }

  // Helpers for walking the tree.
  function child(el, name) {
    if (!el) return null;
    for (var i = 0; i < el.children.length; i++) {
      var c = el.children[i];
      if (typeof c !== 'string' && c.name === name) return c;
    }
    return null;
  }

  function childrenNamed(el, name) {
    var out = [];
    if (!el) return out;
    for (var i = 0; i < el.children.length; i++) {
      var c = el.children[i];
      if (typeof c !== 'string' && c.name === name) out.push(c);
    }
    return out;
  }

  // Every element with this name, in document order (depth first).
  function findAll(el, name, out) {
    out = out || [];
    if (!el) return out;
    var stack = [el];
    var order = [];
    while (stack.length) {
      var e = stack.pop();
      order.push(e);
      for (var i = e.children.length - 1; i >= 0; i--) if (typeof e.children[i] !== 'string') stack.push(e.children[i]);
    }
    for (var k = 0; k < order.length; k++) if (order[k].name === name) out.push(order[k]);
    return out;
  }

  return { parse: parse, child: child, childrenNamed: childrenNamed, findAll: findAll, NAMESPACES: NAMESPACES };
}));

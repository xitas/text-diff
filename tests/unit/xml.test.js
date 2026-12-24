'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Xml = require('../../assets/js/xml.js');

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

test('elements, attributes, text, entities and CDATA', () => {
  const root = Xml.parse('<?xml version="1.0"?>\n<!-- c --><a x="1" y=\'two &amp; &#x33;\'>t &lt;&#169;&gt;<b/><![CDATA[<raw>]]></a>');
  assert.equal(root.name, 'a');
  assert.deepEqual(root.attrs, { x: '1', y: 'two & 3' });
  assert.deepEqual(root.children[0], 't <\u00a9>');
  assert.equal(root.children[1].name, 'b');
  assert.equal(root.children[2], '<raw>');
});

test('known namespaces get fixed prefixes, whatever the file calls them', () => {
  const root = Xml.parse(`<doc:document xmlns:doc="${W}"><doc:body><doc:p doc:rsid="1"/></doc:body></doc:document>`);
  assert.equal(root.name, 'w:document');
  const p = Xml.child(Xml.child(root, 'w:body'), 'w:p');
  assert.deepEqual(p.attrs, { 'w:rsid': '1' });
  // A default namespace applies to elements, not to attributes.
  const rels = Xml.parse('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Target="x"/></Relationships>');
  assert.equal(Xml.findAll(rels, 'pr:Relationship')[0].attrs.Target, 'x');
  // Unknown namespaces keep their own prefix.
  assert.equal(Xml.parse('<z:a xmlns:z="urn:other"/>').name, 'z:a');
});

test('findAll keeps document order', () => {
  const root = Xml.parse('<r><p i="1"><p i="2"/></p><q><p i="3"/></q></r>');
  assert.deepEqual(Xml.findAll(root, 'p').map((p) => p.attrs.i), ['1', '2', '3']);
});

test('refuses DOCTYPEs, unknown entities and broken markup with a clear error', () => {
  const bad = [
    ['<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>', /DOCTYPE/],
    ['<a>&nbsp;</a>', /unknown entity/],
    ['<a>&#0;</a>', /bad character reference/],
    ['<a><b></a>', /mismatched/],
    ['<a>', /unclosed/],
    ['<a/><b/>', /second root/],
    ['text', /no root|outside/],
    ['<a b=1/>', /bad attribute/],
    ['<a><!-- never ends', /unfinished comment/],
    ['', /no root/],
  ];
  for (const [xml, why] of bad) assert.throws(() => Xml.parse(xml), why, xml);
});

test('deep nesting is refused, not a stack overflow', () => {
  const deep = '<a>'.repeat(300) + '</a>'.repeat(300);
  assert.throws(() => Xml.parse(deep), /nested too deeply/);
  const ok = '<a>'.repeat(200) + '</a>'.repeat(200);
  assert.equal(Xml.parse(ok).name, 'a');
});

test('random damage never escapes as anything but a clear error', () => {
  const good = `<w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t xml:space="preserve">Hello &amp; bye</w:t></w:r></w:p></w:body></w:document>`;
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 2000; i++) {
    const chars = [...good];
    for (let k = 0; k < 3; k++) chars[Math.floor(rnd() * chars.length)] = '<>&"/=a; '[Math.floor(rnd() * 9)];
    try { Xml.parse(chars.join('')); } catch (e) { assert.match(e.message, /^The XML is damaged/); }
  }
});

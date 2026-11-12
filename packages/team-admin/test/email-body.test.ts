import assert from 'node:assert/strict'
import test from 'node:test'

import { isPlainEmailBody, renderEmailBody } from '../src/email-body.js'
import { appendEmailSignature, isStoredBodyOf } from '../src/email-signature.js'

/*
 * An email body as it leaves (docs/standards/email-signatures.md → "The
 * body"): the composer's Markdown becomes the HTML part and readable text, and
 * a plain body — every email before the composer formatted anything — leaves
 * exactly as written.
 */

const signature = { html: '<p>Ada</p>', text: 'Ada', inlineImages: [] }

test('a plain body stays plain text, byte for byte', () => {
  for (const body of ['Hello', 'Dobrý den,\n\ndíky za zprávu.\nJoska', 'Hi <there>\nBye\n\n',
    'Call me on 777 123 456 or see https://example.com/menu', 'Price 5 * 3 and a_b stay as typed']) {
    assert.equal(isPlainEmailBody(body), true, body)
    assert.deepEqual(renderEmailBody(body), { text: body, html: null })
    assert.deepEqual(appendEmailSignature(body, null), { text: body })
  }
})

test('prose that only looks like Markdown is not code or a heading', () => {
  assert.equal(isPlainEmailBody('Regards\n---'), false)
  const underlined = renderEmailBody('Regards\n---')
  assert.doesNotMatch(underlined.html ?? '', /<h[12]>/)
  const indented = renderEmailBody('Address:\n\n    Jiráskova 415\n    Litvínov')
  assert.equal(indented.html, null)
  assert.equal(indented.text, 'Address:\n\n    Jiráskova 415\n    Litvínov')
})

test('formatting becomes HTML and the text part reads without the markup', () => {
  const body = 'Dobrý den,\n\n**sklad** a *marže*:\n\n- recepty\n- odpisy\n\n1. one\n2. two\n\n'
    + '> quoted line\n\nRead [the menu](https://example.com/menu) or write to l.gabel@email.cz'
  const rendered = renderEmailBody(body)
  assert.match(rendered.html ?? '', /<strong>sklad<\/strong>/)
  assert.match(rendered.html ?? '', /<em>marže<\/em>/)
  assert.match(rendered.html ?? '', /<ul>\s*<li>recepty<\/li>/)
  assert.match(rendered.html ?? '', /<ol>/)
  assert.match(rendered.html ?? '', /<blockquote>/)
  assert.match(rendered.html ?? '', /href="https:\/\/example\.com\/menu"/)
  assert.match(rendered.html ?? '', /href="mailto:l\.gabel@email\.cz"/)
  assert.equal(rendered.text, 'Dobrý den,\n\nsklad a marže:\n\n- recepty\n- odpisy\n\n1. one\n2. two\n\n'
    + '> quoted line\n\nRead the menu (https://example.com/menu) or write to l.gabel@email.cz')
})

test("a marketing footer's rule leaves as written, so the text part starts with the body", () => {
  const body = 'Hallo Jana, diesen Samstag gibt es 20 % Rabatt.\n\n----------\n\nAlle Newsletter abbestellen: …'
  const rendered = renderEmailBody(body)
  assert.match(rendered.html ?? '', /<hr ?\/?>/)
  assert.equal(rendered.text, body)
  assert.ok(appendEmailSignature(body, signature).text.startsWith(body))
  assert.equal(isStoredBodyOf(`${body}\n\n-- \nAda`, body), true)
})

test('nested lists keep their markers, indented under their parent', () => {
  assert.equal(renderEmailBody('- parent\n  - child\n- sibling').text, '- parent\n   - child\n- sibling')
  assert.equal(renderEmailBody('3. third\n4. fourth').text, '3. third\n4. fourth')
})

test('an escape the editor wrote is not left in the text part', () => {
  const rendered = renderEmailBody('file\\_name and 5 \\* 3')
  assert.equal(rendered.text, 'file_name and 5 * 3')
  assert.doesNotMatch(rendered.html ?? '', /\\/)
})

test('nothing an author writes reaches the HTML part as markup', () => {
  const rendered = renderEmailBody('**hi** <script>alert(1)</script> [x](javascript:alert(1))')
  assert.doesNotMatch(rendered.html ?? '', /<script/)
  assert.doesNotMatch(rendered.html ?? '', /href="javascript/)
})

test('a Gmail draft is read as plain text', () => {
  assert.deepEqual(renderEmailBody('**not bold**', 'plain'), { text: '**not bold**', html: null })
  assert.deepEqual(appendEmailSignature('**not bold**', null, 'plain'), { text: '**not bold**' })
  assert.equal(appendEmailSignature('**not bold**', signature, 'plain').text, '**not bold**\n\n-- \nAda')
})

test('a formatted body carries HTML with or without a signature', () => {
  assert.deepEqual(appendEmailSignature('**Hi**', null), { text: 'Hi', html: '<div><p><strong>Hi</strong></p></div>' })
  const signed = appendEmailSignature('**Hi**', signature)
  assert.equal(signed.text, 'Hi\n\n-- \nAda')
  assert.match(signed.html ?? '', /^<div><p><strong>Hi<\/strong><\/p><\/div>\n<br>\n<div class="nessie-email-signature">/)
})

test('a retry matches the stored text part of a formatted body', () => {
  assert.equal(isStoredBodyOf('Hi\n\n-- \nAda', '**Hi**'), true)
  assert.equal(isStoredBodyOf('Hi', '**Hi**'), true)
  assert.equal(isStoredBodyOf('Hello', '**Hi**'), false)
  assert.equal(isStoredBodyOf('Hello\n\n-- \nAda', 'Hello'), true)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { isRichTextLink, RichMarkdown, richTextChange } from '../src/inputs/rich-markdown'

test('formats and clears the selected occurrence of repeated words', () => {
  const formatted = new RichMarkdown('teď teď').apply('bold', { start: 4, end: 7 })
  assert.equal(formatted?.source, 'teď **teď**')
  const model = new RichMarkdown(formatted?.source ?? '')
  assert.equal(model.text, 'teď teď')
  assert.equal(model.apply('bold', { start: 4, end: 7 })?.source, 'teď teď')
})

test('edits and removes the selected link while keeping merge fields and media', () => {
  const media = '![Logo](https://example.com/logo.png)'
  const model = new RichMarkdown(`Hi {{first_name}}\n[🙂](https://example.com/old)\n${media}`)
  const selection = { start: 18, end: 20 }
  assert.equal(model.linkDestination(selection), 'https://example.com/old')
  assert.equal(model.apply('link', selection, 'https://example.com/new(one)')?.source,
    `Hi {{first_name}}\n[🙂](<https://example.com/new(one)>)\n${media}`)
  assert.equal(model.apply('link', selection)?.source, `Hi {{first_name}}\n🙂\n${media}`)
  assert.equal(isRichTextLink('https://user@example.com'), false)
  assert.equal(isRichTextLink('javascript:alert(1)'), false)
  assert.equal(isRichTextLink('mailto:ana@example.com'), true)
})

test('literal edits preserve wrappers and keep code verbatim', () => {
  const model = new RichMarkdown('**abc** *def*')
  assert.equal(model.literalEdit({ start: 1, end: 6 }, '!', undefined).source, '**a**\\!*f*')
  const code = new RichMarkdown('`ab`')
  assert.equal(code.literalEdit({ start: 1, end: 1 }, '`', undefined).source, '``a`b``')
  assert.deepEqual(richTextChange('🙂🙂', '🙂', { start: 0, end: 2 }), [{ start: 0, end: 2 }, ''])
  assert.deepEqual(richTextChange('a😀b', 'a😃b', { start: 0, end: 0 }), [{ start: 1, end: 3 }, '😃'])
  assert.deepEqual(richTextChange('😀', '', { start: 0, end: 0 }), [{ start: 0, end: 2 }, ''])
  assert.deepEqual(richTextChange('a🙂z', 'a🙃z', { start: 0, end: 0 }), [{ start: 1, end: 3 }, '🙃'])
  // The old and new code points have the same trailing UTF-16 unit.
  const sameSuffix = String.fromCodePoint(0x1fa42)
  assert.deepEqual(richTextChange('a🙂z', `a${sameSuffix}z`, { start: 0, end: 0 }),
    [{ start: 1, end: 3 }, sameSuffix])
  assert.deepEqual(richTextChange('a🙂z', 'a🙂z', { start: 0, end: 0 }), [{ start: 0, end: 0 }, ''])
})

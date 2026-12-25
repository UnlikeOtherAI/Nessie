import assert from 'node:assert/strict'
import test from 'node:test'
import { isRichTextLink, nessieMarkdown, nessiePlainText, RichMarkdown, richTextChange } from '../src/inputs/rich-markdown'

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
  assert.equal(model.literalEdit({ start: 1, end: 6 }, '!', undefined).source, '**a**!*f*')
  assert.equal(model.literalEdit({ start: 1, end: 6 }, '!', '**').source, '**a**__!__*f*')
  const bold = new RichMarkdown('teď **teď** _a_')
  assert.equal(bold.literalEdit({ start: 4, end: 7 }, '🙂', '**').source, 'teď **🙂** _a_')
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

/** Types character by character, as a person does. */
function typed(text: string, into = '', at?: number): string {
  let model = new RichMarkdown(into)
  let place = at ?? model.text.length
  for (const char of text) {
    const edit = model.literalEdit({ start: place, end: place }, char, undefined)
    model = new RichMarkdown(edit.source)
    place = model.displayOffset(edit.selection.end)
  }
  return model.source
}

test('ordinary punctuation is stored as typed', () => {
  for (const text of ['Hello. Nice e-mail!', 'first_name+tag@example.com', '3.50 (net) | 5 > 4 #tag', '[sic] a~b',
    'https://example.com/_a_/b-c.html?x=1&y=2#top']) assert.equal(typed(text), text)
})

test('formatting characters read as typed', () => {
  const cases: [string, string][] = [
    ['- item', '\\- item'], ['1. item', '1\\. item'], ['-5', '-5'], ['3.5', '3.5'], ['# a', '\\# a'], ['> a', '\\> a'],
    ['*a*', '\\*a\\*'], ['_a_', '\\_a_'], ['~~a~~', '~\\~a~\\~'], ['[a](b)', '[a]\\(b)'], ['&amp;', '&amp\\;'],
    ['---', '\\---'], ['a\n- b', 'a\n\\- b'],
  ]
  for (const [text, source] of cases) {
    assert.equal(typed(text), source)
    assert.equal(new RichMarkdown(source).text, text)
    assert.equal(nessiePlainText(source), text)
  }
})

test('an edit that makes a list escapes it, and a real list stays', () => {
  assert.equal(typed(' ', '-a', 1), '\\- a')
  assert.equal(typed('b', '- a'), '- ab')
  assert.equal(typed('\n', '- a', 0), '\n- a')
  assert.equal(typed('x', '\\- a', 0), 'x\\- a')
  assert.equal(new RichMarkdown('- item').literalEdit({ start: 2, end: 6 }, 'x', undefined).source, '- x')
})

test('words after formatting join it and spaces stand outside', () => {
  assert.equal(typed('c', '**ab** d', 2), '**abc** d')
  assert.equal(typed('c', '[ab](https://example.com)'), '[ab](https://example.com)c')
  const model = new RichMarkdown('**ab**')
  const space = model.literalEdit({ start: 2, end: 2 }, ' ', undefined)
  assert.deepEqual([space.source, space.continues], ['**ab** ', '**'])
  assert.equal(model.literalEdit({ start: 2, end: 2 }, 'c', '**').source, '**ab**c')
})

test('commands work on the selected words', () => {
  const applied = (command: 'bold' | 'italic' | 'inlineCode', source: string, start: number, end: number) =>
    new RichMarkdown(source).apply(command, { start, end })?.source
  assert.equal(applied('bold', 'one two', 4, 7), 'one **two**')
  assert.equal(applied('bold', '**abc**', 1, 2), '**a**b**c**')
  assert.equal(applied('bold', '**a** b', 0, 3), '**a b**')
  assert.equal(applied('bold', '**a**b', 1, 2), '**ab**')
  assert.equal(applied('bold', '## a', 0, 1), '## **a**')
  assert.equal(applied('italic', '**ab**', 0, 2), '**_ab_**')
  assert.equal(applied('bold', 'a\nb', 0, 3), '**a**\n**b**')
  assert.equal(applied('inlineCode', 'a\\*b', 0, 3), '`a*b`')
  assert.equal(applied('bold', 'ab', 1, 1), undefined)
  assert.deepEqual([...new RichMarkdown('a **b**').active({ start: 2, end: 3 })], ['bold'])
  assert.deepEqual([...new RichMarkdown('a **b** c').active({ start: 2, end: 2 })], [])
  assert.deepEqual([...new RichMarkdown('a **b** c').active({ start: 3, end: 3 })], ['bold'])
})

test('plain text keeps words, addresses and pictures', () => {
  const picture = '![Logo](https://example.com/logo.png)'
  assert.equal(nessiePlainText(`## Plan\n**Hi** [us](https://example.com)\n- a\n${picture}`),
    `Plan\nHi us (https://example.com)\n- a\n${picture}`)
  const words = `- 5 * 3 ${picture}\n1. [x](y)`
  assert.equal(nessieMarkdown(words), `\\- 5 \\* 3 ${picture}\n1\\. [x\\]\\(y)`)
  assert.equal(nessiePlainText(nessieMarkdown(words)), words)
})

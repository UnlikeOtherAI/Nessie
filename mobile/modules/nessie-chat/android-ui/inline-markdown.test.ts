import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type InlineMentionScanner, parseInlineMarkdown } from './inline-markdown'

test('inline Markdown keeps whitespace, escaped punctuation and ordinary nested styling', () => {
  assert.deepEqual(parseInlineMarkdown('  **bold _italic_**\n\\*plain\\*  `` a ` b ``  '), [
    { kind: 'text', value: '  ' },
    { kind: 'strong', children: [{ kind: 'text', value: 'bold ' },
      { kind: 'emphasis', children: [{ kind: 'text', value: 'italic' }] }] },
    { kind: 'text', value: '\n*plain*  ' },
    { kind: 'code', value: 'a ` b' },
    { kind: 'text', value: '  ' },
  ])
  assert.deepEqual(parseInlineMarkdown('name_with_underscores'), [{ kind: 'text', value: 'name_with_underscores' }])
  assert.deepEqual(parseInlineMarkdown('*emphasis **strong***'), [{ kind: 'emphasis', children: [
    { kind: 'text', value: 'emphasis ' }, { kind: 'strong', children: [{ kind: 'text', value: 'strong' }] },
  ] }])
  assert.deepEqual(parseInlineMarkdown('*before `*` after*'), [{ kind: 'emphasis', children: [
    { kind: 'text', value: 'before ' }, { kind: 'code', value: '*' }, { kind: 'text', value: ' after' },
  ] }])
})

test('only explicit HTTP(S) links without embedded credentials become actionable', () => {
  assert.deepEqual(parseInlineMarkdown('[**report**](https://example.test/files/a(b).pdf)'), [
    { kind: 'link', href: 'https://example.test/files/a(b).pdf',
      children: [{ kind: 'strong', children: [{ kind: 'text', value: 'report' }] }] },
  ])
  const unsafe = '[credentials](https://user:pass@example.test) [unsupported](javascript:alert(1))'
  assert.deepEqual(parseInlineMarkdown(unsafe), [{ kind: 'text', value: unsafe }])
  assert.deepEqual(parseInlineMarkdown('\\[escaped](https://example.test)'), [
    { kind: 'text', value: '[escaped](https://example.test)' },
  ])
})

test('mentions are clickable in formatted prose and kept literal in code, links and escapes', () => {
  const name = '@Matěj Machač'
  const scan: InlineMentionScanner = (text, at) => text.startsWith(name, at) ? { label: name, userId: 'matej' } : undefined
  const mention = { kind: 'mention', value: name, userId: 'matej' }
  const source = [
    '**' + name + '**',
    '`' + name + '`',
    '[**' + name + '**](https://example.test)',
    '\\' + name,
    '~~~text',
    name,
    '~~~',
    name,
  ].join('\n')
  assert.deepEqual(parseInlineMarkdown('~~~ ' + name, scan), [{ kind: 'code', value: '' }])
  assert.deepEqual(parseInlineMarkdown(source, scan), [
    { kind: 'strong', children: [mention] },
    { kind: 'text', value: '\n' },
    { kind: 'code', value: name },
    { kind: 'text', value: '\n' },
    { kind: 'link', href: 'https://example.test/',
      children: [{ kind: 'strong', children: [{ kind: 'text', value: name }] }] },
    { kind: 'text', value: '\n' + name + '\n' },
    { kind: 'code', value: name + '\n' },
    { kind: 'text', value: '\n' },
    mention,
  ])
})

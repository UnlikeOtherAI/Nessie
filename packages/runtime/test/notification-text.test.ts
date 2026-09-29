import assert from 'node:assert/strict'
import test from 'node:test'

import { markdownToPlainText, notificationPreview } from '../src/notification-text.js'

test('the push that showed raw Markdown reads as words', () => {
  const reply = [
    'Created the test person **"Nessie agent check"**.',
    '',
    'Record id: `f7c76260-e147-4ee9-9c66-895cdf21359f`',
    '',
    'I used email `nessie-agent-check@example.invalid` as the unique key.',
  ].join('\n')
  assert.equal(
    notificationPreview(reply, 300),
    'Created the test person "Nessie agent check". Record id: f7c76260-e147-4ee9-9c66-895cdf21359f '
      + 'I used email nessie-agent-check@example.invalid as the unique key.',
  )
})

test('headings, lists, quotes, links and images keep their words only', () => {
  assert.equal(
    markdownToPlainText([
      '# Weekly summary',
      '- first *item*',
      '- second __item__',
      '> quoted ~~text~~',
      'See [the board](https://example.com/board) and ![a chart](chart.png).',
    ].join('\n')),
    [
      'Weekly summary',
      'first item',
      'second item',
      'quoted text',
      'See the board and a chart.',
    ].join('\n'),
  )
})

test('code keeps its text and tables keep their cells', () => {
  assert.equal(markdownToPlainText('```ts\nconst a = 1\n```'), 'const a = 1')
  assert.equal(
    markdownToPlainText('| Name | Count |\n| --- | --- |\n| Deals | 9 |'),
    'Name Count\nDeals 9',
  )
})

test('text that only looks like Markdown survives', () => {
  assert.equal(markdownToPlainText('snake_case_name and 2 * 3 = 6'), 'snake_case_name and 2 * 3 = 6')
  assert.equal(markdownToPlainText('Escaped \\*stars\\* stay'), 'Escaped *stars* stay')
  assert.equal(markdownToPlainText('Tom &amp; Jerry <b>raw</b>'), 'Tom & Jerry <b>raw</b>')
})

test('the cut happens after the Markdown is removed', () => {
  assert.equal(notificationPreview('**Bold words** here', 10), 'Bold words')
  assert.equal(notificationPreview('   ', 10), '')
  // Characters, not UTF-16 units: an emoji is never split.
  assert.equal(notificationPreview('👋 hello', 1), '👋')
})

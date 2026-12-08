import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeTextEdits, textEdit } from '../src/components/features/knowledge/html/html-merge'

// Two people, or a person and the designer, change one HTML file at once. What
// each changed is kept when the changes are apart; when they meet, the caller
// decides, because no rule can say whose words should stand.

const base = '<h1>Report</h1>\n<p>First</p>\n<p>Second</p>\n'

test('a change is the one stretch between what stayed the same at either end', () => {
  assert.equal(textEdit(base, base), null)
  assert.deepEqual(textEdit('abcdef', 'abXYef'), { from: 2, to: 4, insert: 'XY' })
  assert.deepEqual(textEdit('aaa', 'aaaa'), { from: 3, to: 3, insert: 'a' })
  assert.deepEqual(textEdit('abc', 'ac'), { from: 1, to: 2, insert: '' })
})

test('changes to different parts of the file are both kept, in either order', () => {
  const mine = base.replace('First', 'First, edited here')
  const theirs = base.replace('Second', 'Second, edited there')
  const both = '<h1>Report</h1>\n<p>First, edited here</p>\n<p>Second, edited there</p>\n'
  assert.equal(mergeTextEdits(base, mine, theirs), both)
  assert.equal(mergeTextEdits(base, theirs, mine), both)
})

test('a change in the head and one in the body are apart', () => {
  const page = '<html><head><title>Old</title></head><body><p>Text</p></body></html>'
  const mine = page.replace('<p>Text</p>', '<p>New text</p>')
  const theirs = page.replace('Old', 'New title')
  assert.equal(mergeTextEdits(page, mine, theirs),
    '<html><head><title>New title</title></head><body><p>New text</p></body></html>')
})

test('when only one side changed, that side is the answer', () => {
  const changed = base.replace('Report', 'Quarterly report')
  assert.equal(mergeTextEdits(base, base, changed), changed)
  assert.equal(mergeTextEdits(base, changed, base), changed)
  assert.equal(mergeTextEdits(base, changed, changed), changed)
})

test('changes that meet have no merge', () => {
  assert.equal(mergeTextEdits(base, base.replace('First', 'Mine'), base.replace('First', 'Theirs')), null)
  assert.equal(mergeTextEdits('ab', 'aXb', 'aYb'), null, 'two insertions at one place have no order')
})

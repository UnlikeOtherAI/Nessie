import assert from 'node:assert/strict'
import test from 'node:test'
import { bindSelectedMentionUserIds } from '../src/services/selected-mention-tokens.js'

const people = [
  { id: 'alex', displayName: 'Alex' },
  { id: 'first', displayName: 'Alex Smith' },
  { id: 'second', displayName: 'Alex Smith' },
  { id: 'jan', displayName: 'Ján' },
  { id: 'symbol', displayName: 'C++ (Ops)' },
  { id: 'nested', displayName: 'Team @Alex' },
  { id: 'none', displayName: null },
]

test('selected identities require complete directory labels on distinct spans', () => {
  const ids = ['alex', 'first', 'second', 'jan', 'none']
  for (const content of ['Only @', 'a@Alex', '@@Alex', '@Alexandra', '@Jáně', '@Jań', '@Ján\u0301']) {
    assert.deepEqual(bindSelectedMentionUserIds(content, ids, people), [], content)
  }
  assert.deepEqual(bindSelectedMentionUserIds('(@Alex Smith), @JÁN!', ids, people), ['jan'])
  assert.deepEqual(bindSelectedMentionUserIds('(@Alex Smith), @JÁN!', ['second', 'jan', 'second'], people), ['second', 'jan'])
  assert.deepEqual(bindSelectedMentionUserIds('@Alex Smith, @Alex Smith; @Alex', ids, people), ['alex', 'first', 'second'])
  assert.deepEqual(bindSelectedMentionUserIds('@Alex Smith', ['alex'], people), [])
  assert.deepEqual(bindSelectedMentionUserIds('@Team @Alex and **@C++ (Ops)**', ['alex', 'nested', 'symbol'], people),
    ['nested', 'symbol'])
})

import assert from 'node:assert/strict'
import test from 'node:test'

import { shouldShowSearchPassage } from '../src/components/features/search/search-passage.js'

test('suppresses a search snippet that matches the card title after normalising whitespace and case', () => {
  assert.equal(shouldShowSearchPassage('Google Analytics', 'Google Analytics'), false)
  assert.equal(shouldShowSearchPassage('Google Analytics', '  google   analytics  '), false)
  assert.equal(shouldShowSearchPassage('QA Supervised Member', 'qa supervised member'), false)
  assert.equal(shouldShowSearchPassage('General', ''), false)
  assert.equal(shouldShowSearchPassage('General', '   '), false)
  assert.equal(shouldShowSearchPassage('General', null), false)
  assert.equal(shouldShowSearchPassage('General', undefined), false)
})

test('keeps a search snippet that adds information beyond the card title', () => {
  assert.equal(shouldShowSearchPassage('Google Analytics', 'Connect GA4 reporting properties'), true)
  assert.equal(shouldShowSearchPassage('QA Supervised Member', 'sales@salesnerd.live'), true)
  assert.equal(shouldShowSearchPassage('Bug #42', 'Fix login redirect loop when session expires'), true)
})

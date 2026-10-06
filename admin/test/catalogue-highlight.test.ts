import assert from 'node:assert/strict'
import test from 'node:test'

import { highlightSegments } from '../src/components/shared/catalogue/CatalogueHighlight.js'

/** The matched run a store card marks, for the App Store and the Agent Store alike. */

test('highlightSegments marks every occurrence, case-insensitively, in document order', () => {
  assert.deepEqual(highlightSegments('GitHub Enterprise', 'git'), [
    { match: true, text: 'Git' },
    { match: false, text: 'Hub Enterprise' },
  ])
  assert.deepEqual(highlightSegments('ab-AB-ab', 'ab'), [
    { match: true, text: 'ab' },
    { match: false, text: '-' },
    { match: true, text: 'AB' },
    { match: false, text: '-' },
    { match: true, text: 'ab' },
  ])
})

test('the query is matched literally, so a metacharacter cannot behave like a pattern', () => {
  // No regex is built from user input; "a.b" must not match "axb".
  assert.deepEqual(highlightSegments('a.b and axb', 'a.b'), [
    { match: true, text: 'a.b' },
    { match: false, text: ' and axb' },
  ])
})

test('a query too short to search, or absent from the text, leaves the string whole', () => {
  assert.deepEqual(highlightSegments('GitHub', 'g'), [{ match: false, text: 'GitHub' }])
  assert.deepEqual(highlightSegments('GitHub', 'zulip'), [{ match: false, text: 'GitHub' }])
  assert.deepEqual(highlightSegments('', 'git'), [{ match: false, text: '' }])
})

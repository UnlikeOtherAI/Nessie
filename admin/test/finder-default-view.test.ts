import assert from 'node:assert/strict'
import test from 'node:test'

import { resolveFinderDefaultView } from '../src/components/features/knowledge/finder/finder-view'

/**
 * The view the Documents Finder opens in when the address names none, on the
 * Documents section and on a project's Docs tab alike: the reader's navigation
 * style presets it, and the classic view they last used on this device fills in
 * the rest (docs/plans/2026-09-29-navigation-style-preference.md).
 */

test('Tree opens the Tree view, whatever this device last used', () => {
  for (const stored of [null, 'columns', 'list', 'tree', 'nonsense']) {
    assert.equal(resolveFinderDefaultView({ chosen: 'tree', stored }), 'tree', `stored ${String(stored)}`)
  }
})

test('Classic opens the classic view this device last used', () => {
  assert.equal(resolveFinderDefaultView({ chosen: 'classic', stored: 'columns' }), 'columns')
  assert.equal(resolveFinderDefaultView({ chosen: 'classic', stored: 'list' }), 'list')
  // The vocabulary the cookie had before, read through the same migration.
  assert.equal(resolveFinderDefaultView({ chosen: 'classic', stored: 'column' }), 'columns')
  assert.equal(resolveFinderDefaultView({ chosen: 'classic', stored: 'full' }), 'list')
})

test('Classic never opens Tree, and opens Columns when nothing classic was remembered', () => {
  assert.equal(resolveFinderDefaultView({ chosen: 'classic', stored: 'tree' }), 'columns')
  assert.equal(resolveFinderDefaultView({ chosen: 'classic', stored: null }), 'columns')
  assert.equal(resolveFinderDefaultView({ chosen: 'classic', stored: 'nonsense' }), 'columns')
})

test('someone who has never chosen keeps what this device last used, Tree included', () => {
  assert.equal(resolveFinderDefaultView({ chosen: undefined, stored: 'tree' }), 'tree')
  assert.equal(resolveFinderDefaultView({ chosen: undefined, stored: 'list' }), 'list')
  assert.equal(resolveFinderDefaultView({ chosen: undefined, stored: 'columns' }), 'columns')
  assert.equal(resolveFinderDefaultView({ chosen: undefined, stored: null }), 'columns')
})

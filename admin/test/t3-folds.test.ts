import assert from 'node:assert/strict'
import test from 'node:test'
import { withT3Fold } from '../src/hooks/useT3Folds'

test('a T3 group keeps only a fold that differs from how it starts', () => {
  const closed = withT3Fold({}, 'list:id:docs', false, true)
  assert.deepEqual(closed, { 'list:id:docs': false })
  assert.deepEqual(withT3Fold(closed, 'menu:id:docs', false, true), { 'list:id:docs': false, 'menu:id:docs': false })
  assert.deepEqual(withT3Fold(closed, 'list:id:docs', true, true), {})
})

test('the oldest T3 folds leave first, and a group pressed again counts as the newest', () => {
  let stored: Readonly<Record<string, boolean>> = {}
  for (let index = 0; index < 200; index++) stored = withT3Fold(stored, `list:id:g${index}`, false, true)
  stored = withT3Fold(stored, 'list:id:g0', false, true)
  stored = withT3Fold(stored, 'list:id:new', false, true)
  assert.equal(Object.keys(stored).length, 200)
  assert.equal(stored['list:id:g0'], false)
  assert.equal('list:id:g1' in stored, false)
})

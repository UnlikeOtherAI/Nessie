import assert from 'node:assert/strict'
import test from 'node:test'
import { routeBackLabelKey } from '../src/navigation/route-back-labels'

test('static route-parent labels have translation keys; dynamic owner labels stay untouched', () => {
  assert.equal(routeBackLabelKey('Back to Channels'), 'navigation.parents.backChannels')
  assert.equal(routeBackLabelKey('Task Sets'), 'navigation.parents.taskSets')
  assert.equal(routeBackLabelKey('Back'), 'navigation.parents.back')
  assert.equal(routeBackLabelKey('Back from my draft'), null)
})

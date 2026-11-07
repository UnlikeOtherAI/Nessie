import assert from 'node:assert/strict'
import test from 'node:test'
import { orderedNavigation } from '../src/navigation/section-order'

test('saved navigation retains available sections, appends new ones and never revives removed shortcuts', () => {
  const items = ['channels', 'comms', 'knowledge', 'admin', 'project:launch'].map(id => ({ id }))
  assert.deepEqual(orderedNavigation(items, ['project:removed', 'admin', 'project:launch', 'admin', 'finance'])
    .map(item => item.id), ['admin', 'project:launch', 'channels', 'comms', 'knowledge'])
  assert.deepEqual(orderedNavigation(items).map(item => item.id), items.map(item => item.id))
})

import assert from 'node:assert/strict'
import test from 'node:test'
import type { NormalisedItem, OutboundChange } from '@nessie/board-sources'
import { linearOutboundMatches } from '../src/linear-outbound-match.js'

const item: NormalisedItem = { externalId: 'issue', externalKey: 'KM-1', url: 'https://linear.app/issue',
  title: 'Accepted', description: null, stateId: 'review', stateName: 'In Review', priority: 'high',
  dueDate: '2026-10-08', assignee: { externalUserId: 'person', displayName: 'Synthetic' },
  labels: [{ id: 'b', label: 'B' }, { id: 'a', label: 'A' }], fields: { estimate: 3 },
  archived: false, createdAt: '2026-10-08T00:00:00Z', updatedAt: '2026-10-08T00:00:00Z' }

test('fresh absolute field comparisons cover supported writes and refuse unread or ignored metadata', () => {
  const changes: OutboundChange[] = [{ stateId: 'review' }, { title: 'Accepted' }, { description: null },
    { priority: 'high' }, { dueDate: '2026-10-08' }, { assigneeExternalUserId: 'person' },
    { labelIds: ['a', 'b'] }, { fields: { estimate: 3 } }]
  assert.equal(linearOutboundMatches({ ...item, priority: 'none' }, { priority: null }), true)
  for (const change of changes) assert.equal(linearOutboundMatches(item, change), true)
  for (const change of [{ title: 'Different' }, { stateId: 'demo' }, { description: 'Changed' },
    { priority: null }, { dueDate: null }, { assigneeExternalUserId: null }, { labelIds: ['a'] },
    { fields: { estimate: 4 } }, { fields: { unsupported: 'ignored' } }, {}]) {
    assert.equal(linearOutboundMatches(item, change), false)
  }
})

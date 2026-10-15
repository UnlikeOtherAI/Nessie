import assert from 'node:assert/strict'
import test from 'node:test'
import { CommsMessageSchema } from '@nessie/schemas'
import { buildTimeline } from '../src/components/features/comms/timeline-groups.js'

const message = (id: string, authorUserId: string, authorLabel: string | null, minute: string) =>
  CommsMessageSchema.parse({ id, authorUserId, authorLabel, streamId: null, authorKind: 'person', kind: 'outbound',
    body: 'Original words', occurredAt: `2026-10-15T09:${minute}:00Z`, deliveryState: null, replyDisposition: null })
const AUTHOR = '83000000-0000-4000-8000-000000000002'
const OTHER = '83000000-0000-4000-8000-000000000003'
const FIRST = '83000000-0000-4000-8000-000000000010'
const SECOND = '83000000-0000-4000-8000-000000000011'

test('same retained human ID groups named and null labels without changing message facts', () => {
  const first = message(FIRST, AUTHOR, 'Žofie Černá 🍵', '00')
  const second = message(SECOND, AUTHOR, null, '01')
  const groups = buildTimeline([first, second], 'UTC').filter((item) => item.kind === 'group')
  assert.equal(groups.length, 1)
  assert.deepEqual(groups[0]?.messages, [first, second])
  assert.equal(first.authorLabel, 'Žofie Černá 🍵')
  assert.equal(second.authorLabel, null)
})

test('different retained human IDs with null canonical labels remain separate groups', () => {
  const groups = buildTimeline([message(FIRST, AUTHOR, null, '00'), message(SECOND, OTHER, null, '01')], 'UTC')
    .filter((item) => item.kind === 'group')
  assert.deepEqual(groups.map((group) => group.messages.map((entry) => entry.id)), [[FIRST], [SECOND]])
})

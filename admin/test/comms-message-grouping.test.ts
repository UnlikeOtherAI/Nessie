import assert from 'node:assert/strict'
import test from 'node:test'
import { CommsMessageSchema } from '@nessie/schemas'
import { buildTimeline } from '../src/components/features/comms/timeline-groups.js'
import { projectCommsHumanDisplay } from '../src/components/features/comms/message-display.js'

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

test('a current null dominates older labels in joined/separate groups and notes without mutating raw facts', () => {
  const older = message(FIRST, AUTHOR, 'Older human label', '00')
  const current = message(SECOND, AUTHOR, null, '01')
  const separate = { ...older, id: '83000000-0000-4000-8000-000000000013', occurredAt: '2026-10-15T10:00:00Z' }
  const note = { ...older, id: '83000000-0000-4000-8000-000000000014', kind: 'note' as const }
  const other = message('83000000-0000-4000-8000-000000000012', OTHER, 'Local other author', '02')
  const nonhuman = (['customer', 'provider', 'agent'] as const).map((authorKind) => ({ ...older, authorKind }))
  const raw = [older, current, separate, note, other, ...nonhuman]
  const snapshot = structuredClone(raw)
  const projected = projectCommsHumanDisplay(raw)
  assert.deepEqual(raw, snapshot)
  for (const index of [0, 2, 3]) {
    assert.deepEqual(projected[index], { ...raw[index], authorLabel: null })
    assert.notEqual(projected[index], raw[index])
  }
  for (const index of [1, 4, 5, 6, 7]) assert.equal(projected[index], raw[index])
  assert.equal(projectCommsHumanDisplay([older])[0], older, 'No null from another collection is retained')
})

test('null evidence survives message-ID replacement order before either consumer deduplicates its pages', () => {
  const named = message(FIRST, AUTHOR, 'Older projection', '00')
  const nullProjection = { ...named, authorLabel: null }
  for (const raw of [[named, nullProjection], [nullProjection, named]]) {
    const byId = new Map(projectCommsHumanDisplay(raw).map((entry) => [entry.id, entry]))
    assert.deepEqual(byId.get(FIRST), nullProjection)
    assert.equal(named.authorLabel, 'Older projection')
  }
})

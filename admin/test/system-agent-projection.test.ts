import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentRecordSchema, WsSnapshotSchema } from '@nessie/schemas'
import { mergeAgentSnapshot, patchAgentStatusRecord, snapshotToRecords } from '../src/facades/agents/realtime-snapshot'

const id = '11111111-1111-4111-8111-111111111111'
const otherId = '11111111-1111-4111-8111-111111111112'
const at = '2026-10-16T09:00:00.000Z'

test('realtime never reintroduces system singleton operations into the directory; scoped working state remains', () => {
  const identity = { id, name: 'Built-in colleague', role: 'Research', visibility: 'team',
    todosEnabled: false, createdAt: at, channelIds: [id] }
  const system = AgentRecordSchema.parse({ ...identity, systemManaged: true })
  const ordinary = AgentRecordSchema.parse({ ...identity, id: otherId, status: 'idle',
    lastActivityAt: at, updatedAt: at, systemManaged: false })
  const snapshot = WsSnapshotSchema.parse({ agents: [id, otherId].map((agentId) => ({
    agentId, status: 'executing', since: at, currentRunId: id,
    currentToolName: 'Scoped operation', currentToolStartedAt: at,
  })) })
  const merged = mergeAgentSnapshot([system, ordinary], snapshot)
  assert.ok(merged)
  assert.equal(merged[0], system)
  assert.equal(merged[1]?.status, 'executing')
  const patched = patchAgentStatusRecord(merged, { ...snapshot.agents[0]!, ts: at })
  assert.equal(patched?.[0], system)
  assert.deepEqual(Object.keys(system).sort(), Object.keys(identity).concat('systemManaged').sort())
  assert.equal(snapshotToRecords(snapshot)[id]?.currentToolName, 'Scoped operation',
    'the existing per-conversation working/presence projection is not suppressed')
  assert.equal(snapshotToRecords(snapshot)[id]?.status, 'executing')
})

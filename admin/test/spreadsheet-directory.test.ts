import assert from 'node:assert/strict'
import test from 'node:test'
import type { SpreadsheetPresenceEvent } from '@nessie/schemas'
import { resolvePresenceActorNames } from '../src/components/features/knowledge/spreadsheet/live/presence-store'

const presence = (input: { clientId: string; who: string; draft: string }): SpreadsheetPresenceEvent => ({
  clientId: input.clientId, pageId: '11111111-1111-4111-8111-111111111111', sheet: 0, sheetName: 'Sheet1',
  actor: { type: 'user', id: 'person', color: '#336699', displayName: input.who },
  cursor: { r: 1, c: 1 }, selection: { r0: 1, c0: 1, r1: 1, c1: 1 },
  draft: { r: 1, c: 1, text: input.draft }, ts: '2026-10-22T12:00:00.000Z',
})

test('directory changes refresh stationary spreadsheet peer names without changing frames or drafts', () => {
  const original = presence({ clientId: 'stationary', who: 'Dana', draft: 'Private draft remains unchanged' })
  const frame = { ...original, actor: { ...original.actor, displayName: 'Old name' } }
  const agentFrame = { ...original, clientId: 'agent-client', actor: { ...original.actor,
    id: 'agent', type: 'agent' as const, displayName: 'Old agent' } }
  const names = new Map([[frame.actor.id, 'Jana Nová'], ['agent', 'Field agent']])
  const lookup = (_kind: 'user' | 'agent', id: string) => ({ name: names.get(id) ?? 'Unknown user' })
  const projected = resolvePresenceActorNames([frame, agentFrame], lookup)
  assert.equal(projected[0]?.actor.displayName, 'Jana Nová')
  assert.equal(projected[1]?.actor.displayName, 'Field agent')
  assert.deepEqual(projected[0], { ...frame, actor: { ...frame.actor, displayName: 'Jana Nová' } })
  assert.equal(frame.actor.displayName, 'Old name')
  names.delete(frame.actor.id)
  assert.equal(resolvePresenceActorNames([frame], lookup)[0]?.actor.displayName, 'Unknown user')
})

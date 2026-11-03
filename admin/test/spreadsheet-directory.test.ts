import assert from 'node:assert/strict'
import test from 'node:test'
import type { CollabPresenceEvent } from '@nessie/schemas'
import { resolveFrameNames } from '../src/lib/collaboration-presence/store'

const PAGE = '11111111-1111-4111-8111-111111111111'
const PERSON = '22222222-2222-4222-8222-222222222222'
const AGENT = '44444444-4444-4444-8444-444444444444'

const presence = (input: { clientId: string; who: string; draft: string }): CollabPresenceEvent => ({
  clientId: input.clientId, reason: 'move', ts: '2026-10-22T12:00:00.000Z',
  location: { surface: 'spreadsheet', resourceId: PAGE, mode: 'editing', anchor: {
    kind: 'cells', sheet: 0, sheetName: 'Sheet1', cursor: { r: 1, c: 1 }, selection: { r0: 1, c0: 1, r1: 1, c1: 1 },
  } },
  detail: { surface: 'spreadsheet', draft: { r: 1, c: 1, text: input.draft } },
  participant: { type: 'user', id: PERSON, color: '#336699', displayName: input.who },
})

test('directory changes refresh stationary spreadsheet peer names without changing frames or drafts', () => {
  const original = presence({ clientId: 'stationary', who: 'Dana', draft: 'Private draft remains unchanged' })
  const frame = { ...original, participant: { ...original.participant, displayName: 'Old name' } }
  const agentFrame = { ...original, clientId: 'agent-client', participant: { ...original.participant,
    id: AGENT, type: 'agent' as const, displayName: 'Old agent' } }
  const names = new Map([[PERSON, 'Jana Nová'], [AGENT, 'Field agent']])
  const lookup = (_kind: 'user' | 'agent', id: string) => {
    const name = names.get(id)
    return name ? { name, named: true } : { name: id.slice(0, 8), named: false }
  }
  const projected = resolveFrameNames([frame, agentFrame], lookup)
  assert.equal(projected[0]?.participant.displayName, 'Jana Nová')
  assert.equal(projected[1]?.participant.displayName, 'Field agent')
  assert.deepEqual(projected[0], { ...frame, participant: { ...frame.participant, displayName: 'Jana Nová' } })
  assert.equal(frame.participant.displayName, 'Old name')
  // A person the directory can no longer name keeps the short id the readers
  // standard prints, not the stale stamped name.
  names.delete(PERSON)
  assert.equal(resolveFrameNames([frame], lookup)[0]?.participant.displayName, PERSON.slice(0, 8))
  // With no name stamped either, the directory's answer is all there is.
  const unnamed = { ...frame, participant: { ...frame.participant, displayName: null } }
  assert.equal(resolveFrameNames([unnamed], lookup)[0]?.participant.displayName, PERSON.slice(0, 8))
})

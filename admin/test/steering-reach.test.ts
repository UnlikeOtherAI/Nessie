import assert from 'node:assert/strict'
import test from 'node:test'

import type { ThreadMessageRecord } from '../src/lib/api-client'
import {
  isSharedRoom,
  steeringReach,
  steeringSubLineMessage,
  steersFromThoughtProcess,
} from '../src/components/features/channels/steering-reach'

// What a composer, the sub-line under the viewer's message and the thought
// process may promise about a working run. The run's stored requester is the
// only fact about the run; the room and the exchange are structure.

const ME = 'person-me'
const ANNA = 'person-anna'
const FIN = { id: 'agent-fin', name: 'Fin' }
const MAX = { id: 'agent-max', name: 'Max' }
const ROOT = 'root-message'

const dm = { channel: { type: 'dm' as const }, users: [{ id: ME }], agents: [FIN], currentUserId: ME }
const shared = {
  channel: { type: 'standard' as const }, users: [{ id: ME }, { id: ANNA }], agents: [FIN, MAX], currentUserId: ME,
}
const run = (rootMessageId: string | null, steeringRequesterUserId: string | null = ME, agentId = FIN.id) =>
  ({ agentId, rootMessageId, steeringRequesterUserId })

test('next_step: the requester, on the run\'s own exchange, in any room the server steers it', () => {
  assert.deepEqual(steeringReach({ ...dm, pending: [run(null)], rootMessageId: null }), { agent: FIN, reach: 'next_step' })
  assert.deepEqual(steeringReach({ ...dm, pending: [run(ROOT)], rootMessageId: ROOT }), { agent: FIN, reach: 'next_step' })
  // A thread is the run's exchange in a shared room too.
  assert.deepEqual(steeringReach({ ...shared, pending: [run(ROOT)], rootMessageId: ROOT }), { agent: FIN, reach: 'next_step' })
  assert.deepEqual(
    steeringReach({ ...shared, pending: [run(ROOT, ME, MAX.id)], rootMessageId: ROOT }),
    { agent: MAX, reach: 'next_step' },
  )
})

test('after_finish only in a one-on-one room, with the run\'s reply root', () => {
  assert.deepEqual(
    steeringReach({ ...dm, pending: [run(ROOT)], rootMessageId: null }),
    { agent: FIN, reach: 'after_finish', runRoot: ROOT },
  )
  assert.deepEqual(
    steeringReach({ ...dm, pending: [run(null)], rootMessageId: ROOT }),
    { agent: FIN, reach: 'after_finish', runRoot: null },
  )
  assert.deepEqual(
    steeringReach({ ...dm, pending: [run('other-root')], rootMessageId: ROOT }),
    { agent: FIN, reach: 'after_finish', runRoot: 'other-root' },
  )
})

test('null where a client cannot promise anything', () => {
  // A non-requester in a shared room's thread: Anna asked Fin.
  assert.equal(steeringReach({ ...shared, pending: [run(ROOT, ANNA)], rootMessageId: ROOT }), null)
  // A shared room's main chat never reaches a run mid-flight.
  assert.equal(steeringReach({ ...shared, pending: [run(null)], rootMessageId: null }), null)
  // Nor does a main-chat message reach a threaded run there.
  assert.equal(steeringReach({ ...shared, pending: [run(ROOT)], rootMessageId: null }), null)
  // A DM with two agents is not a one-on-one room.
  const twoAgents = { ...dm, agents: [FIN, MAX] }
  assert.equal(steeringReach({ ...twoAgents, pending: [run(null)], rootMessageId: null }), null)
  assert.equal(steeringReach({ ...twoAgents, pending: [run(ROOT)], rootMessageId: null }), null)
  // A run nobody steers, another person's DM, an external agent, no run at all.
  assert.equal(steeringReach({ ...dm, pending: [run(null, null)], rootMessageId: null }), null)
  assert.equal(steeringReach({ ...dm, users: [{ id: ANNA }], pending: [run(null)], rootMessageId: null }), null)
  assert.equal(steeringReach({
    ...dm, channel: { type: 'dm', systemChannelType: 'external_agent' }, pending: [run(null)], rootMessageId: null,
  }), null)
  assert.equal(steeringReach({ ...dm, pending: [], rootMessageId: null }), null)
  assert.equal(steeringReach({ ...dm, currentUserId: undefined, pending: [run(null)], rootMessageId: null }), null)
})

test('the thought process takes a steer from the stored requester while the run works, in any room', () => {
  assert.equal(steersFromThoughtProcess(run(null), ME, true), true)
  assert.equal(steersFromThoughtProcess(run(ROOT), ME, true), true)
  assert.equal(steersFromThoughtProcess(run(null, ANNA), ME, true), false)
  assert.equal(steersFromThoughtProcess(run(null, null), ME, true), false)
  assert.equal(steersFromThoughtProcess(run(null), ME, false), false)
  assert.equal(steersFromThoughtProcess(run(null), undefined, true), false)
})

test('a room is shared unless it is a DM whose only person is the viewer', () => {
  assert.equal(isSharedRoom(dm), false)
  assert.equal(isSharedRoom(shared), true)
  assert.equal(isSharedRoom({ ...dm, users: [{ id: ME }, { id: ANNA }] }), true)
  assert.equal(isSharedRoom({ ...dm, channel: { type: 'standard' } }), true)
})

const message = (id: string, userId: string | null, extra: Partial<ThreadMessageRecord> = {}): ThreadMessageRecord => ({
  content: id, createdAt: '2026-10-12T10:00:00.000Z', id, role: userId ? 'user' : 'assistant',
  threadId: 'thread', userId, ...extra,
})
const eyes = { agentId: FIN.id, createdAt: '2026-10-12T10:00:01.000Z', emoji: '👀', id: 'eyes', messageId: 'mine' }

test('the sub-line sits under the viewer\'s own newest message until the working marker lands', () => {
  const reach = { agent: FIN, reach: 'next_step' as const }
  const mine = message('mine', ME)
  assert.deepEqual(
    steeringSubLineMessage({ currentUserId: ME, messages: [message('earlier', ME), mine], reach }),
    { messageId: 'mine', reach },
  )
  // 👀 from the working agent is the state from then on.
  assert.equal(steeringSubLineMessage({
    currentUserId: ME, messages: [{ ...mine, reactions: [eyes] }], reach,
  }), null)
  // Another agent's marker says nothing about this run.
  assert.deepEqual(steeringSubLineMessage({
    currentUserId: ME, messages: [{ ...mine, reactions: [{ ...eyes, agentId: MAX.id }] }], reach,
  }), { messageId: 'mine', reach })
  // A deleted newest row is skipped; the one before it is still the viewer's.
  assert.deepEqual(steeringSubLineMessage({
    currentUserId: ME, messages: [mine, message('gone', ME, { deletedAt: '2026-10-12T10:01:00.000Z' })], reach,
  }), { messageId: 'mine', reach })
})

test('never on a message the viewer did not write, an answered one, or with nothing live', () => {
  const reach = { agent: FIN, reach: 'after_finish' as const, runRoot: ROOT }
  assert.equal(steeringSubLineMessage({ currentUserId: ME, messages: [message('anna', ANNA)], reach }), null)
  assert.equal(steeringSubLineMessage({ currentUserId: ME, messages: [message('mine', ME), message('reply', null)], reach }), null)
  assert.equal(steeringSubLineMessage({ currentUserId: ME, messages: [message('mine', ME)], reach: null }), null)
  assert.equal(steeringSubLineMessage({ currentUserId: ME, messages: [], reach }), null)
})

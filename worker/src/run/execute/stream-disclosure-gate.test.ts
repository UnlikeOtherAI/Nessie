import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createConsumedSourceSink } from './disclosure-basis.js'
import { roomShareOf, runReplyBasis, runReplyIsRestricted } from './agent-message.js'
import type { RunContext } from './types.js'

// The gate reads disclosure and delegation fields; the rest of a RunContext
// is irrelevant to it, so the fixture states only what the predicate consults.
const contextWith = (
  consumedSources: RunContext['consumedSources'],
  boundAgentIds: readonly string[] = [],
  soleReaderUserId: string | null = null,
): RunContext =>
  ({
    boundAgentIds,
    channel: {
      id: 'channel-1',
      organizationId: 'org-1',
      projectId: 'project-1',
      teamId: 'team-1',
    },
    consumedSources,
    run: {},
    soleReaderUserId,
  }) as unknown as RunContext

test('a run that has consumed nothing is unrestricted, so it streams', () => {
  assert.equal(runReplyIsRestricted(contextWith(createConsumedSourceSink())), false)
})

test('sources the destination already implies never restrict the stream', () => {
  const sink = createConsumedSourceSink()
  sink.addAll([
    { scopeId: 'org-1', scopeType: 'organization' },
    { scopeId: 'project-1', scopeType: 'project' },
    { scopeId: 'team-1', scopeType: 'team' },
    { scopeId: 'channel-1', scopeType: 'channel' },
  ])

  assert.equal(runReplyIsRestricted(contextWith(sink)), false)
})

test('the gate flips the moment a privileged source is consumed', () => {
  const sink = createConsumedSourceSink()
  const context = contextWith(sink)

  // Iteration 1: nothing privileged yet — this run's text may stream.
  assert.equal(runReplyIsRestricted(context), false)

  // Iteration 2: a tool reads a source the room does not imply.
  sink.add({ scopeId: 'user-9', scopeType: 'user' })

  assert.equal(runReplyIsRestricted(context), true)
})

test('the gate is monotone: consuming an implied source afterwards cannot re-open it', () => {
  const sink = createConsumedSourceSink()
  const context = contextWith(sink)
  sink.add({ scopeId: 'user-9', scopeType: 'user' })
  assert.equal(runReplyIsRestricted(context), true)

  // The sink is additive, so nothing consumed later can shrink the basis. This
  // is what makes the predicate safe to call per delta: a stream that has been
  // cut off never resumes mid-reply.
  sink.addAll([
    { scopeId: 'org-1', scopeType: 'organization' },
    { scopeId: 'channel-1', scopeType: 'channel' },
  ])

  assert.equal(runReplyIsRestricted(context), true)
})

test('reading a bound agent\'s documents keeps streaming enabled', () => {
  const sink = createConsumedSourceSink()
  sink.add({ scopeId: 'agent-1', scopeType: 'agent' })

  assert.equal(runReplyIsRestricted(contextWith(sink, ['agent-1'])), false)
})

test('reading an unbound agent\'s documents cuts the stream', () => {
  const sink = createConsumedSourceSink()
  sink.add({ scopeId: 'agent-1', scopeType: 'agent' })

  assert.equal(runReplyIsRestricted(contextWith(sink, ['agent-2'])), true)
})

test('in a person\'s own assistant DM, reading their mail keeps the reply open', () => {
  // A Gmail or connected-mailbox read stamps its owner's user scope. In that
  // owner's Personal Assistant DM they are the whole audience, so the reply is
  // neither withheld from anyone nor cut off mid-stream.
  const sink = createConsumedSourceSink()
  sink.add({ scopeId: 'user-owner', scopeType: 'user' })

  assert.equal(runReplyBasis(contextWith(sink, [], 'user-owner')).length, 0)
  assert.equal(runReplyIsRestricted(contextWith(sink, [], 'user-owner')), false)
  // The same read answered anywhere without a sole reader stays restricted.
  assert.equal(runReplyIsRestricted(contextWith(sink)), true)
})

test('personal mail stays owner-bound in an assistant DM that a supervisor could open later', () => {
  const sink = createConsumedSourceSink()
  sink.assembled().add({ scopeType: 'user', scopeId: 'user-owner' })
  const ownerDm = contextWith(sink, [], 'user-owner')
  assert.deepEqual(runReplyBasis(ownerDm), [{ scopeType: 'user', scopeId: 'user-owner' }])
  assert.equal(runReplyIsRestricted(ownerDm), true)
  assert.equal(runReplyIsRestricted(contextWith(sink)), true)
})

test('in a person\'s own assistant DM, another person\'s material still restricts', () => {
  const sink = createConsumedSourceSink()
  sink.addAll([
    { scopeId: 'user-owner', scopeType: 'user' },
    { scopeId: 'user-9', scopeType: 'user' },
  ])

  assert.deepEqual(runReplyBasis(contextWith(sink, [], 'user-owner')), [
    { scopeId: 'user-9', scopeType: 'user' },
  ])
})

test('in a person\'s own assistant DM, their teams\' and projects\' material keeps the reply open', () => {
  // A DeepCRM answer stamps the connector's team; the DM sits on the system
  // Personal Assistant team, so only the owner's own reach makes it implied.
  const reach = [
    { scopeId: 'crm-team', scopeType: 'team' },
    { scopeId: 'docs-project', scopeType: 'project' },
  ]
  const sink = createConsumedSourceSink()
  sink.addAll(reach)
  const inOwnDm = { ...contextWith(sink, [], 'user-owner'), soleReaderScopes: reach } as RunContext

  assert.equal(runReplyIsRestricted(inOwnDm), false)
  // A team the owner is not in still cuts the stream.
  sink.add({ scopeId: 'foreign-team', scopeType: 'team' })
  assert.deepEqual(runReplyBasis(inOwnDm), [{ scopeId: 'foreign-team', scopeType: 'team' }])
  // Without a sole reader, one person's reach implies nothing.
  const shared = { ...contextWith(sink), soleReaderScopes: reach } as RunContext
  assert.equal(runReplyIsRestricted(shared), true)
})

test('a sole reader\'s private rooms still restrict their own DM', () => {
  // Only team and project reach is implied: what was built from a private room
  // stays withheld from them once they leave it.
  const room = { scopeId: 'private-room', scopeType: 'channel' }
  const sink = createConsumedSourceSink()
  sink.add(room)
  const inOwnDm = { ...contextWith(sink, [], 'user-owner'), soleReaderScopes: [room] } as RunContext
  assert.deepEqual(runReplyBasis(inOwnDm), [room])
})

test('a post shared into this room keeps the room\'s reply open; reading its source does not', () => {
  // The shared post was built from a private room with its sharer.
  const privateRoom = { scopeId: 'ceo-room', scopeType: 'channel' }
  const lineage = {
    basisScopes: [privateRoom],
    disclosureSources: [{ sourceAuthorUserId: 'user-sharer', sourceChannelId: 'ceo-room' }],
  }
  const sink = createConsumedSourceSink()
  sink.addRoomSharedTurn(lineage, 'user-sharer')
  const context = contextWith(sink)

  // The reply is still stamped with its source, and shared into the room by its sharer.
  assert.deepEqual(runReplyBasis(context), [privateRoom])
  assert.deepEqual(roomShareOf(context), { requestedBy: null, restriction: [], sharedBy: 'user-sharer' })
  assert.equal(runReplyIsRestricted(context), false)

  // Reading the private room itself is not reading what was shared, and it
  // never re-opens once closed.
  sink.addPrivateConversationSource({ sourceAuthorUserId: 'user-sharer', sourceChannelId: 'ceo-room' })
  assert.equal(runReplyIsRestricted(context), true)
  sink.addRoomSharedTurn(lineage, 'user-sharer')
  assert.equal(runReplyIsRestricted(context), true)
})

test('a room share needs one person who shared all of it, whoever wrote its private source', () => {
  const lineage = (room: string, author: string) => ({
    basisScopes: [{ scopeId: room, scopeType: 'channel' }],
    disclosureSources: [{ sourceAuthorUserId: author, sourceChannelId: room }],
  })
  const twoSharers = createConsumedSourceSink()
  twoSharers.addRoomSharedTurn(lineage('room-a', 'user-a'), 'user-a')
  twoSharers.addRoomSharedTurn(lineage('room-b', 'user-b'), 'user-b')
  assert.equal(roomShareOf(contextWith(twoSharers)).sharedBy, null)
  assert.equal(runReplyIsRestricted(contextWith(twoSharers)), true)

  // The share's read already required its sharer to read the conversation;
  // somebody else's words in it do not stop the reply built on it.
  const memberShared = createConsumedSourceSink()
  memberShared.addRoomSharedTurn(lineage('room-a', 'user-b'), 'user-a')
  assert.equal(roomShareOf(contextWith(memberShared)).sharedBy, 'user-a')
  assert.equal(runReplyIsRestricted(contextWith(memberShared)), false)

  // A scope another person also shared is covered by whoever shared all of it.
  const overlap = createConsumedSourceSink()
  overlap.addRoomSharedTurn({ basisScopes: [{ scopeId: 'team-x', scopeType: 'team' }], disclosureSources: [] }, 'user-b')
  overlap.addRoomSharedTurn({ basisScopes: [{ scopeId: 'team-x', scopeType: 'team' }], disclosureSources: [] }, 'user-a')
  assert.equal(roomShareOf(contextWith(overlap)).sharedBy, 'user-a')
})

test('runReplyIsRestricted remains synchronous for per-delta calls', () => {
  const result = runReplyIsRestricted(contextWith(createConsumedSourceSink()))

  assert.equal(typeof result, 'boolean')
})

test('delegated results and awaiting coordinators do not stream premature answers', () => {
  const context = contextWith(createConsumedSourceSink())
  context.run.delegationInvocationId = 'assignment-1'
  assert.equal(runReplyIsRestricted(context), true)
  context.run.delegationInvocationId = null
  context.run.delegationAwaitingResults = true
  assert.equal(runReplyIsRestricted(context), true)
})

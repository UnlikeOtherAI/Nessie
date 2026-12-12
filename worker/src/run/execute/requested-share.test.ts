import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createAgentMessage, roomShareOf, runReplyIsRestricted } from './agent-message.js'
import { createConsumedSourceSink, type ConsumedSourceSink } from './disclosure-basis.js'
import type { RunContext } from './types.js'

// Rule 4 (docs/standards/disclosure-boundaries.md): a person with access may
// share in front of people without it. The CEO asks in the developers' room;
// what the agent fetched as the CEO, in the CEO's own turn, is the room's.

const ROOM = 'dev-room'
const FINANCE = { scopeId: 'finance-project', scopeType: 'project' }
const CEO = 'user-ceo'

const roomRun = (sink: ConsumedSourceSink): RunContext => ({
  boundAgentIds: [],
  channel: { id: ROOM, organizationId: 'org-1', projectId: 'project-dev', teamId: 'team-1' },
  consumedSources: sink,
  run: { id: 'run-1' },
}) as unknown as RunContext

const ceoTurn = (scopes = [FINANCE]) => ({
  messageId: 'ask-1',
  scopeKeys: new Set(scopes.map((scope) => `${scope.scopeType}:${scope.scopeId}`)),
  userId: CEO,
})

test('what the asker fetched in their own turn is the room\'s, and streams', () => {
  const sink = createConsumedSourceSink()
  sink.openRequestedReads(ceoTurn())
  sink.add(FINANCE)
  assert.deepEqual(roomShareOf(roomRun(sink)), { requestedBy: CEO, restriction: [], sharedBy: null })
  assert.equal(runReplyIsRestricted(roomRun(sink)), false)
})

test('assembled context is never a requested share, even when a read fetches it again', () => {
  // The window (or a checkpoint) brought finance in before the turn opened.
  const sink = createConsumedSourceSink()
  sink.add(FINANCE)
  sink.openRequestedReads(ceoTurn())
  sink.add(FINANCE)
  assert.equal(roomShareOf(roomRun(sink)).requestedBy, null)
  assert.equal(runReplyIsRestricted(roomRun(sink)), true)
})

test('a run nobody is live in never shares: its turn is never opened', () => {
  const sink = createConsumedSourceSink()
  sink.add(FINANCE)
  assert.deepEqual(roomShareOf(roomRun(sink)), { requestedBy: null, restriction: [FINANCE], sharedBy: null })
})

test('the asker must be able to open every scope the reply carries', () => {
  // Hosted mail stamps a scope no viewer holds.
  const mail = { scopeId: 'mailbox-1', scopeType: 'email' }
  const sink = createConsumedSourceSink()
  sink.openRequestedReads(ceoTurn())
  sink.add(FINANCE)
  sink.add(mail)
  assert.equal(roomShareOf(roomRun(sink)).requestedBy, null)
  assert.equal(runReplyIsRestricted(roomRun(sink)), true)
})

test('a private conversation the asker reads is theirs to share, whoever wrote there', () => {
  // Requester authority: the CEO is in the leadership room, so the CFO's
  // words there are the CEO's to repeat in front of the developers.
  const sink = createConsumedSourceSink()
  sink.openRequestedReads(ceoTurn([{ scopeId: 'leadership-room', scopeType: 'channel' }]))
  sink.addPrivateConversationSource({ sourceAuthorUserId: 'user-cfo', sourceChannelId: 'leadership-room' })
  sink.addPrivateConversationSource({ sourceAuthorUserId: CEO, sourceChannelId: 'leadership-room' })
  assert.equal(roomShareOf(roomRun(sink)).requestedBy, CEO)

  const unknown = createConsumedSourceSink()
  unknown.openRequestedReads(ceoTurn([{ scopeId: 'old-dm', scopeType: 'channel' }]))
  unknown.addPrivateConversationSource({ sourceAuthorUserId: null, sourceChannelId: 'old-dm' })
  assert.equal(roomShareOf(roomRun(unknown)).requestedBy, CEO, 'an unknown author in a room the CEO reads')

  // A conversation the CEO is not in is never theirs to share, even their own words in it.
  const outside = createConsumedSourceSink()
  outside.openRequestedReads(ceoTurn())
  outside.addPrivateConversationSource({ sourceAuthorUserId: CEO, sourceChannelId: 'cfo-dm' })
  assert.equal(roomShareOf(roomRun(outside)).requestedBy, null)
  assert.equal(runReplyIsRestricted(roomRun(outside)), true)
})

test('the asker\'s own estate is theirs to share; another person\'s never is', () => {
  // Their mail, calendar or personal memories, read as them in their own turn.
  const own = { scopeId: CEO, scopeType: 'user' }
  const sink = createConsumedSourceSink()
  sink.openRequestedReads(ceoTurn([own, FINANCE]))
  sink.add(own)
  assert.deepEqual(roomShareOf(roomRun(sink)), { requestedBy: CEO, restriction: [], sharedBy: null })
  assert.equal(runReplyIsRestricted(roomRun(sink)), false)

  // A developer's turn can never hold the CEO's scope.
  const developer = createConsumedSourceSink()
  developer.openRequestedReads({ ...ceoTurn([{ scopeId: 'user-dev', scopeType: 'user' }]), userId: 'user-dev' })
  developer.add(own)
  assert.equal(roomShareOf(roomRun(developer)).requestedBy, null)
  assert.equal(runReplyIsRestricted(roomRun(developer)), true)
})

type Written = { basis: unknown[]; grants: unknown[]; metadata: unknown; runBasis: unknown[]; sources: unknown[] }

const recordingTx = (written: Written) => ({
  channel: {
    findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id })),
  },
  disclosureGrant: { create: async ({ data }: { data: unknown }) => { written.grants.push(data) } },
  message: {
    create: async ({ data }: { data: { content: string; metadata?: unknown; role: string; threadId: string } }) => {
      written.metadata = data.metadata
      return { content: data.content, createdAt: new Date(), id: 'reply-1', role: data.role, threadId: data.threadId }
    },
  },
  messageBasisScope: { createMany: async ({ data }: { data: unknown[] }) => { written.basis.push(...data) } },
  messageDisclosureSource: { createMany: async ({ data }: { data: unknown[] }) => { written.sources.push(...data) } },
  runBasisScope: { createMany: async ({ data }: { data: unknown[] }) => { written.runBasis.push(...data) } },
})

test('a requested share is written as the room\'s own content, with no link back to its source', async () => {
  const sink = createConsumedSourceSink()
  // The room's own private history stays the room's lineage.
  sink.addPrivateConversationSource({ sourceAuthorUserId: 'user-dev', sourceChannelId: ROOM })
  sink.openRequestedReads(ceoTurn([FINANCE, { scopeId: 'ceo-dm', scopeType: 'channel' }]))
  sink.add(FINANCE)
  sink.addPrivateConversationSource({ sourceAuthorUserId: CEO, sourceChannelId: 'ceo-dm' })
  const written: Written = { basis: [], grants: [], metadata: undefined, runBasis: [], sources: [] }

  const message = await createAgentMessage(recordingTx(written) as never, roomRun(sink), {
    agentId: 'agent-docs', content: 'Q3 spend was 1.2M.', metadata: { todoRef: { todoId: 't' } }, role: 'assistant', threadId: 'thread-1',
  })

  assert.deepEqual(message.basis, [])
  assert.deepEqual(written.basis, [], 'no basis: every reader of the room reads it, with no placeholder')
  assert.deepEqual(written.grants, [], 'no grant to re-check: nothing follows it around')
  assert.deepEqual(
    written.sources.map((source) => (source as { sourceChannelId: string }).sourceChannelId),
    [ROOM],
    'only the room\'s own lineage, never the source it was fetched from',
  )
  // The run's own records keep everything it read.
  assert.deepEqual(
    written.runBasis.map((row) => (row as { scopeId: string }).scopeId).sort(),
    ['ceo-dm', FINANCE.scopeId],
  )
  assert.deepEqual(written.metadata, {
    requestedShare: { byUserId: CEO, messageId: 'ask-1' },
    todoRef: { todoId: 't' },
  })
})

test('anything else is stamped with its basis, as before', async () => {
  const sink = createConsumedSourceSink()
  sink.add(FINANCE)
  const written: Written = { basis: [], grants: [], metadata: undefined, runBasis: [], sources: [] }
  const message = await createAgentMessage(recordingTx(written) as never, roomRun(sink), {
    agentId: 'agent-docs', content: 'Q3 spend was 1.2M.', role: 'assistant', threadId: 'thread-1',
  })
  assert.deepEqual(message.basis, [FINANCE])
  assert.equal(written.basis.length, 1)
  assert.equal(written.metadata, undefined)
})

test('a requested read of a member-granted private space still requires membership to read the reply', () => {
  const space = { scopeType: 'space', scopeId: 'private-folder' }
  const sink = createConsumedSourceSink()
  sink.openRequestedReads(ceoTurn([space]))
  sink.add(space)
  assert.deepEqual(roomShareOf(roomRun(sink)), { requestedBy: null, restriction: [space], sharedBy: null })
  assert.equal(runReplyIsRestricted(roomRun(sink)), true)
})

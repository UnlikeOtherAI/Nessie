import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import Fastify from 'fastify'
import { z } from 'zod'

import { RunThinkingEntrySchema } from '../src/contracts/messaging.js'
import { registerThreadRoutes } from '../src/routes/threads.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const userId = '00000000-0000-4000-8000-000000000002'
const channelId = '00000000-0000-4000-8000-000000000003'
const threadId = '00000000-0000-4000-8000-000000000004'
const agentId = '00000000-0000-4000-8000-000000000005'
const runId = '00000000-0000-4000-8000-000000000006'
const rootMessageId = '00000000-0000-4000-8000-000000000007'

const actorContext: AuthorizedActionContext = {
  actionContext: { requestId: 'request-thread-thinking' },
  actor: { actorId: userId, actorType: 'user', roles: ['member'] },
  tenant: { organizationId },
} as unknown as AuthorizedActionContext

type ChunkKind = 'reasoning' | 'tool' | 'status' | 'message'
type ChunkRow = { id: bigint; kind: ChunkKind; content: string; createdAt: Date; messageId?: string | null }

const chunk = (id: number, kind: ChunkKind, content: string, messageId?: string): ChunkRow => ({
  content,
  createdAt: new Date('2026-08-05T10:00:00.000Z'),
  id: BigInt(id),
  kind,
  ...(messageId ? { messageId } : {}),
})

// Newest-first slice, mirroring the service's `orderBy: { id: 'desc' }` read.
const newestFirst = (rows: ChunkRow[], take: number): ChunkRow[] =>
  [...rows].sort((left, right) => Number(right.id - left.id)).slice(0, take)

const makeApp = (input: {
  previewRows?: Array<{ id: bigint; eventName: string; data: unknown }>
  postedCardIds?: string[]
  chunks?: ChunkRow[]
  runInThread?: boolean
  runningRuns?: Array<{
    id: string
    agentId: string
    replyRootMessageId: string | null
    startedAt: Date | null
    steeringRequesterUserId?: string | null
  }>
  threadVisible?: boolean
  // The run's disclosure basis. Empty (the default) means unrestricted, which
  // is the case every other test here is about; a non-empty basis exercises the
  // gate that withholds a restricted run's reasoning.
  runBasis?: Array<{ scopeType: string; scopeId: string }>
  viewerScopes?: Array<{ scopeType: string; scopeId: string }>
  // The viewer's thought steers, answered whatever the read asks.
  steeringInputs?: Array<Record<string, unknown>>
}) => {
  const prisma = {
    // These route fixtures model a private conversation. The public audience
    // lookup must explicitly decline it instead of a missing Prisma delegate
    // masking the disclosure decision.
    channel: { findFirst: async () => null, findMany: async () => [] },
    thread: {
      findFirst: async () =>
        input.threadVisible === false
          ? null
          : {
              id: threadId,
              channel: {
                id: channelId,
                organizationId,
                systemChannelType: null,
                type: 'standard',
                visibility: 'private',
              },
            },
    },
    run: {
      findFirst: async () =>
        input.runInThread === false
          ? null
          : {
              agentId,
              id: runId,
              replyRootMessageId: rootMessageId,
              status: 'running',
            },
      // The column is selected for every live run; most runs here take nothing.
      findMany: async () => (input.runningRuns ?? []).map((run) => ({ steeringRequesterUserId: null, ...run })),
      // The disclosure gate resolves the run's channel to evaluate scope grants.
      findUnique: async () => ({ agentId, thread: { channelId } }),
    },
    threadStreamEvent: { findMany: async () => input.previewRows ?? [] },
    agentCard: { findMany: async () => (input.postedCardIds ?? []).map((id) => ({ id })) },
    runThinkingChunk: {
      findMany: async (args: { take: number }) => newestFirst(input.chunks ?? [], args.take),
    },
    // Who wrote each `message` entry and the viewer's thought steers; the
    // Postgres suite `run-steering-routes.test.ts` pins both, these fixtures
    // only need the reads to answer.
    runSteeringInput: { findMany: async () => input.steeringInputs ?? [] },
    message: { findMany: async () => [] },
    runBasisScope: {
      findMany: async () => input.runBasis ?? [],
    },
    // Consulted only when a basis exists. An org member with no channel/team/
    // project/visible-agent rows satisfies nothing, so a restricted run is
    // withheld.
    organizationMember: { findFirst: async () => ({ id: 'member-row' }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    agent: { findMany: async () => [] },
    channelMember: { findMany: async () => [] },
    teamMember: { findMany: async () => [] },
    projectMember: { findMany: async () => [] },
    disclosureGrant: { findMany: async () => [] },
    scopeDisclosureGrant: { findMany: async () => [] },
  } as unknown as PrismaClient

  const app = Fastify({ logger: false })
  registerThreadRoutes(app, {
    allowedCorsOrigins: [],
    buildChannelRealtimeScopes: () => [],
    config: { mode: 'selfHosted' },
    prisma,
    realtimeHub: { publishWs: async () => undefined },
    requireActorContext: () => actorContext,
  } as unknown as Parameters<typeof registerThreadRoutes>[1])
  return app
}

test('a non-member gets 404 for both thinking routes (no run existence leak)', async () => {
  const app = makeApp({ threadVisible: false })
  try {
    const bootstrap = await app.inject({
      method: 'GET',
      url: `/api/v1/messaging/threads/${threadId}/thinking`,
    })
    assert.equal(bootstrap.statusCode, 404)
    assert.equal(bootstrap.json().error.code, 'THREAD_NOT_FOUND')

    const log = await app.inject({
      method: 'GET',
      url: `/api/v1/messaging/threads/${threadId}/runs/${runId}/thinking`,
    })
    assert.equal(log.statusCode, 404)
    assert.equal(log.json().error.code, 'THREAD_NOT_FOUND')
  } finally {
    await app.close()
  }
})

test('a run from another thread is indistinguishable from a missing one', async () => {
  const app = makeApp({ runInThread: false })
  try {
    const response = await app.inject({
      method: 'GET',
      url: `/api/v1/messaging/threads/${threadId}/runs/${runId}/thinking`,
    })
    assert.equal(response.statusCode, 404)
    assert.equal(response.json().error.code, 'RUN_NOT_FOUND')
  } finally {
    await app.close()
  }
})

test('the run log returns ordered entries with string ids and the resolved anchor', async () => {
  const app = makeApp({
    chunks: [
      chunk(1, 'reasoning', 'Looking at the channels first.'),
      chunk(2, 'tool', 'channel_list: limit=5'),
      chunk(3, 'reasoning', 'That is everything I need.'),
    ],
  })
  try {
    const response = await app.inject({
      method: 'GET',
      url: `/api/v1/messaging/threads/${threadId}/runs/${runId}/thinking`,
    })

    assert.equal(response.statusCode, 200)
    const { data } = response.json()
    assert.deepEqual(data.run, {
      agentId,
      id: runId,
      rootMessageId,
      status: 'running',
    })
    assert.equal(data.truncated, false)
    assert.deepEqual(data.entries.map((entry: { id: string }) => entry.id), ['1', '2', '3'])
    assert.deepEqual(
      data.entries.map((entry: { kind: string }) => entry.kind),
      ['reasoning', 'tool', 'reasoning'],
    )
    // BigInt ids must cross the wire as strings.
    for (const entry of data.entries) {
      assert.equal(typeof entry.id, 'string')
    }
  } finally {
    await app.close()
  }
})

test('a log longer than the cap returns the tail and flags truncation', async () => {
  const chunks = Array.from({ length: 520 }, (_, index) =>
    chunk(index + 1, 'reasoning', `thought ${index + 1}`))
  const app = makeApp({ chunks })
  try {
    const response = await app.inject({
      method: 'GET',
      url: `/api/v1/messaging/threads/${threadId}/runs/${runId}/thinking`,
    })

    assert.equal(response.statusCode, 200)
    const { data } = response.json()
    assert.equal(data.truncated, true)
    assert.equal(data.entries.length, 500)
    // The tail is kept: the newest entry is last, the elided prefix is oldest.
    assert.equal(data.entries[0].id, '21')
    assert.equal(data.entries.at(-1).id, '520')
  } finally {
    await app.close()
  }
})

test('the thread bootstrap reports live runs with their anchor and last chunk id', async () => {
  const app = makeApp({
    chunks: [
      chunk(7, 'reasoning', 'still working'),
      chunk(8, 'tool', 'channel_list: limit=5'),
    ],
    runningRuns: [{
      agentId,
      id: runId,
      replyRootMessageId: rootMessageId,
      startedAt: new Date('2026-08-05T10:00:00.000Z'),
    }],
  })
  try {
    const response = await app.inject({
      method: 'GET',
      url: `/api/v1/messaging/threads/${threadId}/thinking`,
    })

    assert.equal(response.statusCode, 200)
    const { data } = response.json()
    assert.equal(data.runs.length, 1)
    assert.equal(data.runs[0].runId, runId)
    assert.equal(data.runs[0].agentId, agentId)
    assert.equal(data.runs[0].rootMessageId, rootMessageId)
    assert.equal(data.runs[0].startedAt, '2026-08-05T10:00:00.000Z')
    assert.equal(data.runs[0].lastChunkId, '8')
    assert.deepEqual(data.runs[0].entries.map((entry: { id: string }) => entry.id), ['7', '8'])
  } finally {
    await app.close()
  }
})

test('reconnect recovers current copy, discards prior attempts, closes and already posted cards', async () => {
  const card = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`
  const frame = (id: number, n: number, phase: 'display' | 'closed' | 'preparing') => ({
    id: BigInt(id), eventName: 'stream.thinking.tool', data: { runId, cardId: card(n), content: '',
      preview: phase === 'display' ? { phase, title: 'Estimate' } : { phase } },
  })
  const app = makeApp({
    runningRuns: [{ id: runId, agentId, replyRootMessageId: null, startedAt: new Date() }],
    postedCardIds: [card(1)],
    previewRows: [frame(9, 3, 'display'), frame(8, 2, 'closed'), frame(7, 1, 'display'),
      frame(6, 2, 'preparing'), { eventName: 'stream.start', id: 5n, data: { runId } }, frame(4, 4, 'display')],
  })
  try {
    const response = await app.inject({ method: 'GET', url: `/api/v1/messaging/threads/${threadId}/thinking` })
    assert.equal(response.statusCode, 200)
    const run = response.json().data.runs[0]
    assert.deepEqual(run.cardPreviews, [frame(9, 3, 'display').data])
    assert.equal(run.cardPreviewWatermark, '9')
  } finally { await app.close() }
})

test('a thread with no live runs bootstraps to an empty list', async () => {
  const app = makeApp({ runningRuns: [] })
  try {
    const response = await app.inject({
      method: 'GET',
      url: `/api/v1/messaging/threads/${threadId}/thinking`,
    })

    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json().data, { runs: [] })
  } finally {
    await app.close()
  }
})

test('a top-level run reports a null anchor rather than omitting it', async () => {
  const app = makeApp({
    runningRuns: [{ agentId, id: runId, replyRootMessageId: null, startedAt: null }],
  })
  try {
    const response = await app.inject({
      method: 'GET',
      url: `/api/v1/messaging/threads/${threadId}/thinking`,
    })

    assert.equal(response.statusCode, 200)
    const run = response.json().data.runs[0]
    assert.equal(run.rootMessageId, null)
    assert.equal(run.startedAt, null)
    assert.equal(run.lastChunkId, null)
  } finally {
    await app.close()
  }
})

// The gate itself is unit-tested against real Postgres in
// `disclosure-read-paths.test.ts`; these two pin its wiring at the route.

test('a restricted run answers 404 on its own thought log, not 403', async () => {
  // 404 rather than 403 keeps this consistent with the route's existing "do not
  // confirm what you cannot see" behaviour for a thread the viewer cannot reach.
  const app = makeApp({
    chunks: [chunk(1, 'reasoning', 'Checking the private memo…')],
    runBasis: [{ scopeId: '00000000-0000-4000-8000-0000000000ff', scopeType: 'user' }],
  })
  try {
    const response = await app.inject({
      method: 'GET',
      url: `/api/v1/messaging/threads/${threadId}/runs/${runId}/thinking`,
    })

    assert.equal(response.statusCode, 404)
    assert.equal(response.json().error.code, 'RUN_NOT_FOUND')
    assert.ok(!response.body.includes('private memo'))
  } finally {
    await app.close()
  }
})

test('the bootstrap still lists a restricted run, but carries none of its thinking', async () => {
  // The bubble is the honest signal that something is happening — withholding
  // the run entirely would leave an unexplained gap in the feed.
  const app = makeApp({
    chunks: [chunk(1, 'reasoning', 'Checking the private memo…')],
    runBasis: [{ scopeId: '00000000-0000-4000-8000-0000000000ff', scopeType: 'user' }],
    runningRuns: [{ agentId, id: runId, replyRootMessageId: rootMessageId, startedAt: null }],
  })
  try {
    const response = await app.inject({
      method: 'GET',
      url: `/api/v1/messaging/threads/${threadId}/thinking`,
    })

    assert.equal(response.statusCode, 200)
    const run = response.json().data.runs[0]
    assert.equal(run.runId, runId)
    assert.deepEqual(run.entries, [])
    assert.equal(run.lastChunkId, null)
    assert.ok(!response.body.includes('private memo'))
  } finally {
    await app.close()
  }
})

test('a late joiner receives durable completion status as status, not model reasoning', async () => {
  const app = makeApp({
    runningRuns: [{ id: runId, agentId, replyRootMessageId: null, startedAt: null }],
    chunks: [chunk(1, 'reasoning', 'Choosing a joke.'), chunk(2, 'status', 'checking_completion')],
  })
  try {
    const result = await app.inject({ method: 'GET', url: `/api/v1/messaging/threads/${threadId}/thinking` })
    assert.equal(result.statusCode, 200)
    const entries = result.json().data.runs[0].entries
    assert.deepEqual(entries.map((entry: { kind: string }) => entry.kind), ['reasoning', 'status'])
    assert.equal(entries.at(-1).content, 'checking_completion')
  } finally {
    await app.close()
  }
})

// A `message` chunk is a message the run read mid-run. These readers ship one
// release before anything writes one, because both routes parse their output
// through `RunThinkingEntrySchema`: a replica whose enum lacks the kind answers
// 500 for every log that holds one, for as long as a blue-green swap overlaps.
const steerMessageId = '00000000-0000-4000-8000-000000000008'
const steerChunks = (): ChunkRow[] => [
  chunk(1, 'reasoning', 'Going through the receipts.'),
  chunk(2, 'message', 'Skip step four, the Makita receipt is personal.', steerMessageId),
  chunk(3, 'message', 'Leave the drill out too.'),
]

test('the run log reads a message chunk with the chat message it is a copy of', async () => {
  const app = makeApp({ chunks: steerChunks() })
  try {
    const response = await app.inject({ method: 'GET', url: `/api/v1/messaging/threads/${threadId}/runs/${runId}/thinking` })
    assert.equal(response.statusCode, 200)
    const entries = response.json().data.entries as Array<{ kind: string; messageId?: string }>
    assert.deepEqual(entries.map((entry) => entry.kind), ['reasoning', 'message', 'message'])
    assert.equal(entries[1]?.messageId, steerMessageId)
    assert.equal('messageId' in entries[2]!, false, 'a thought steer has no chat message to point at')
    assert.equal('messageId' in entries[0]!, false)
  } finally {
    await app.close()
  }
})

test('the bootstrap reads a message chunk and the run\'s stored steering requester', async () => {
  const app = makeApp({
    chunks: steerChunks(),
    runningRuns: [
      { agentId, id: runId, replyRootMessageId: null, startedAt: null, steeringRequesterUserId: userId },
    ],
  })
  try {
    const response = await app.inject({ method: 'GET', url: `/api/v1/messaging/threads/${threadId}/thinking` })
    assert.equal(response.statusCode, 200)
    const [run] = response.json().data.runs
    assert.equal(run.steeringRequesterUserId, userId)
    assert.deepEqual(run.entries.map((entry: { kind: string }) => entry.kind), ['reasoning', 'message', 'message'])
    assert.equal(run.entries[1].messageId, steerMessageId)
  } finally {
    await app.close()
  }
})

test('a run that takes nothing mid-run says so with null, never by omission', async () => {
  const app = makeApp({ runningRuns: [{ agentId, id: runId, replyRootMessageId: null, startedAt: null }] })
  try {
    const response = await app.inject({ method: 'GET', url: `/api/v1/messaging/threads/${threadId}/thinking` })
    assert.equal(response.statusCode, 200)
    assert.equal(response.json().data.runs[0].steeringRequesterUserId, null)
  } finally {
    await app.close()
  }
})

test('the entry schema before this release rejects a message row — why the readers ship first', () => {
  const entry = {
    content: 'Skip step four.',
    createdAt: '2026-08-05T10:00:00.000Z',
    id: '2',
    kind: 'message',
    messageId: steerMessageId,
  }
  // The reader as it stood on main before `message` existed: the same object
  // with the three-kind enum. Its parse is what an older replica runs.
  const olderReader = RunThinkingEntrySchema.extend({ kind: z.enum(['reasoning', 'tool', 'status']) })
  assert.equal(olderReader.safeParse(entry).success, false)
  assert.equal(RunThinkingEntrySchema.safeParse(entry).success, true)
})

test('a withheld run carries none of the viewer\'s thought steers either', async () => {
  const steeringInput = {
    chunkId: null, content: 'Nech vrtačku mimo.', createdAt: new Date('2026-08-05T10:00:00.000Z'),
    dropReason: null, droppedAt: null, id: '00000000-0000-4000-8000-000000000009', runId, takenAt: null, userId,
  }
  const withheld = makeApp({
    runBasis: [{ scopeId: '00000000-0000-4000-8000-0000000000ff', scopeType: 'user' }],
    runningRuns: [{ agentId, id: runId, replyRootMessageId: null, startedAt: null, steeringRequesterUserId: userId }],
    steeringInputs: [steeringInput],
  })
  const readable = makeApp({
    runningRuns: [{ agentId, id: runId, replyRootMessageId: null, startedAt: null, steeringRequesterUserId: userId }],
    steeringInputs: [steeringInput],
  })
  try {
    const hidden = await withheld.inject({ method: 'GET', url: `/api/v1/messaging/threads/${threadId}/thinking` })
    assert.equal(hidden.statusCode, 200)
    assert.deepEqual(hidden.json().data.runs[0].steeringInputs, [])
    assert.ok(!hidden.body.includes('vrtačku'))
    const shown = await readable.inject({ method: 'GET', url: `/api/v1/messaging/threads/${threadId}/thinking` })
    assert.equal(shown.statusCode, 200)
    assert.deepEqual(
      shown.json().data.runs[0].steeringInputs.map((input: { id: string; state: string }) => [input.id, input.state]),
      [[steeringInput.id, 'waiting']],
    )
  } finally {
    await withheld.close()
    await readable.close()
  }
})

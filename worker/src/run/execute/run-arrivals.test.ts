import assert from 'node:assert/strict'
import test from 'node:test'

import { WITHHELD_MESSAGE_PLACEHOLDER, type InferenceResult, type ProviderMessage } from '@nessie/runtime'

import { runAgenticLoop } from '../agentic-loop.js'
import type { LoopResumeState } from '../loop-resume.js'
import type { ConversationReader } from './conversation-arrivals.js'
import { watermarkAfter, type ConversationWatermark } from './conversation-watermark.js'
import { windowTurn, type WindowTurn } from './conversation-window.fixture.js'
import type { CrashCheckpointWriter } from './crash-checkpoint.js'
import { ACTING_AGENT_ID, makeContext } from './prompt.fixture.js'
import { providerInputAdapterOf } from './provenanced-provider-input.js'
import { CONVERSATION_UPDATE_INSTRUCTION, createRunArrivals } from './run-arrivals.js'
import { STEERING_INSTRUCTION } from './run-steering.js'
import { threadLabelOf } from './thread-token.js'
import type { ExecutionDependencies } from './types.js'

// While a run works, its conversation keeps arriving
// (docs/standards/tech-and-run-budgets.md → "A message reaches a working
// run"): at each iteration top the run reads every message that arrived in
// its container thread since it last read, admitted as its window was, and
// appends them to the transcript it is working from — extended, never
// replaced. The real run executor over Postgres is
// `worker/test/db/run-conversation-arrivals.test.ts`.

const ROOT_A = 'a3f9c1d2-0000-4000-8000-000000000001'
const ROOT_B = 'b7e2d4f6-0000-4000-8000-000000000002'
const BOB_REPLY = 'c0ffee11-0000-4000-8000-000000000003'
const OWN_POST = 'd00dfeed-0000-4000-8000-000000000004'
const SECRET = 'e1e1e1e1-0000-4000-8000-000000000005'
const PERSON = '00000000-0000-4000-8000-0000000000a1'
const INPUT = '00000000-0000-4000-8000-0000000000f1'

const BOB = 'Faktura za březen je 12 400 Kč, už jsem ji dohledal.'

/** One container thread's messages, read the way the arrivals read asks for them. */
const conversation = (initial: WindowTurn[]) => {
  const rows = [...initial]
  const reads: unknown[] = []
  const prisma = {
    agentCard: { findMany: async () => [] },
    attachment: { findMany: async () => [] },
    message: {
      findMany: async ({ where }: {
        where: { OR?: Array<{ id: string }>; createdAt?: { gte: Date }; id?: { notIn: string[] }; threadId: string }
      }) => {
        reads.push(where)
        return rows
          .filter((row) => !where.OR || where.OR.some(arm => arm.id === row.id))
          .filter((row) => !where.createdAt || row.createdAt >= where.createdAt.gte)
          .filter((row) => !where.id || !where.id.notIn.includes(row.id))
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1))
      },
    },
    // A thought steer typed a second after the newest message.
    runSteeringInput: {
      findMany: async () => thoughts.splice(0).map((content) => ({
        content, createdAt: new Date(rows.at(-1)!.createdAt.getTime() + 1_000), id: INPUT,
      })),
    },
    runThreadPendingMessage: { findMany: async () => [] },
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => work({
      $queryRaw: async () => [{ id: INPUT }],
      runBasisScope: { createMany: async () => ({ count: 0 }) },
      runSteeringInput: { update: async () => ({}) },
    }),
  }
  const thoughts: string[] = []
  return { prisma, reads, rows, thoughts }
}

const harness = (store: ReturnType<typeof conversation>, input: {
  requesterUserId?: string | null
  watermark: ConversationWatermark | null
}) => {
  const context = makeContext('Fin')
  const chunks: Array<{ content: string; messageId: string | null }> = []
  const published: Array<{ chunkId: bigint; messageId: string | null }> = []
  const written: LoopResumeState[] = []
  const realtime: string[] = []
  const deps = {
    prisma: store.prisma,
    realtimeTransport: {
      publishSse: async (_thread: string, event: string) => { realtime.push(event) },
      publishWs: async (_scopes: unknown, event: { event: string }) => { realtime.push(event.event) },
    },
  } as unknown as ExecutionDependencies
  const crashCheckpoint: CrashCheckpointWriter = {
    write: async () => true,
    writeWithin: async (_tx, state) => {
      written.push(state)
      return true
    },
  }
  const reader: ConversationReader = {
    agentId: ACTING_AGENT_ID,
    consumedSources: context.consumedSources,
    organizationId: 'o',
    runId: context.run.id,
    threadId: 't',
    viewer: { kind: 'autonomous' },
  }
  const arrivals = createRunArrivals(deps, context, {
    crashCheckpoint,
    reader,
    requesterUserId: input.requesterUserId ?? null,
    thoughtLog: {
      appendMessage: async (_tx, message) => {
        chunks.push(message)
        return BigInt(chunks.length)
      },
      publishMessage: async (chunk) => { published.push(chunk) },
    },
    watermark: input.watermark,
  })
  return { arrivals, chunks, context, published, realtime, written }
}

const result = (toolCalls: InferenceResult['toolCalls'], outputText: string): InferenceResult => ({
  correlationId: undefined, finishReason: undefined, invocations: [], model: 'test-model', outputText,
  provider: 'openai', requestId: 'req', toolCalls,
})

const loop = async (arrivals: ReturnType<typeof harness>['arrivals'], onTool: () => void, turns = 3) => {
  const seen: ProviderMessage[][] = []
  await runAgenticLoop({
    arrivals,
    budget: { maxCostCents: 1e6, maxIterations: 1e6, maxTokens: 1e6, maxToolCalls: 1e6, maxWallclockMs: 1e6,
      toolIdleLimitMs: 1e6 },
    callbacks: {
      onBudgetExhausted: async () => undefined, onIterationStart: async () => undefined,
      onTextDelta: async () => undefined, onToolCallEnd: async () => undefined, onToolCallStart: async () => undefined,
    },
    executeTool: async () => {
      onTool()
      return { inputSummary: 'licence', output: '14 seats', success: true }
    },
    initialMessages: [{ content: '[#a3f9c1] Kolik stojí licence pro celý tým?', role: 'user' }],
    runInference: async (messages) => {
      seen.push([...messages])
      return seen.length < turns
        ? result([{ arguments: { n: seen.length }, toolCallId: `kb-${seen.length}`, toolName: 'kb_search' }], 'looking')
        : result([], '14 seats.')
    },
    tools: [],
  })
  return seen
}

test('a reply in another thread is in the next inference, labelled, after the turns the run already had', async () => {
  const window = [windowTurn({ at: 0, content: 'Kolik stojí licence pro celý tým?', id: ROOT_A }),
    windowTurn({ at: 1, content: 'A co faktura za březen?', id: ROOT_B })]
  const store = conversation(window)
  const h = harness(store, { watermark: watermarkAfter(null, window) })
  const bobReply = windowTurn({ at: 5, content: BOB, id: BOB_REPLY, rootMessageId: ROOT_B })
  let tool = 0
  const seen = await loop(h.arrivals, () => {
    tool += 1
    if (tool !== 1) return
    // Bob answers four messages up, in the thread under the other question;
    // the run's own card lands too, and a post nobody here may read.
    store.rows.push(bobReply)
    store.rows.push(windowTurn({ agentId: ACTING_AGENT_ID, at: 6, content: 'Pracuju na tom…', id: OWN_POST,
      metadata: { postedByRunId: h.context.run.id } }))
    store.rows.push(windowTurn({
      at: 7, basisScopes: [{ scopeId: 'payroll', scopeType: 'channel' }], content: 'Mzdy za Q3.', id: SECRET,
    }))
  })

  assert.ok(!seen[0]!.some((message) => message.content?.includes(BOB)), 'nothing had arrived yet')
  const next = seen[1]!
  const at = next.findIndex((message) => message.content === CONVERSATION_UPDATE_INSTRUCTION)
  assert.ok(at > 0, 'framed once, after the turns the run already held')
  assert.equal(next[at - 1]?.role, 'tool', 'appended after the settled batch, nothing before it rewritten')
  const read = next.slice(at + 1)
  assert.deepEqual(read.map((message) => message.content), [
    `${threadLabelOf(bobReply)} ${BOB}`,
    WITHHELD_MESSAGE_PLACEHOLDER,
  ], 'in arrival order; the run\'s own post is not read back, a withheld one is the placeholder')
  assert.ok(read.every((message) => providerInputAdapterOf(message) === 'conversation_update'),
    'context, never the person\'s newest request')
  assert.equal(seen[2]!.filter((message) => message.content?.includes(BOB)).length, 1, 'appended once, never again')
  assert.equal(seen[2]!.filter((message) => message.content === CONVERSATION_UPDATE_INSTRUCTION).length, 1,
    'the instruction is pushed only when something arrived')

  // The thought log: one chunk for the message read, none for what it could
  // not read, each announced only after its claim.
  assert.deepEqual(h.chunks, [{ content: BOB, messageId: BOB_REPLY }])
  assert.deepEqual(h.published, [{ chunkId: 1n, messageId: BOB_REPLY }])
  assert.ok(!h.realtime.includes('message.reaction'), 'context gets no working marker')
  assert.equal(h.context.replyRootMessageId, undefined, 'where the run answers is untouched')
  // The checkpoint written with the turns carries the mark past all three.
  const mark = h.written.at(-1)!.conversationWatermark!
  assert.deepEqual(new Set(mark.read.map((entry) => entry.id)), new Set([ROOT_A, ROOT_B, BOB_REPLY, OWN_POST, SECRET]))
  assert.equal(h.written.at(-1)!.messages.at(-1)?.content, WITHHELD_MESSAGE_PLACEHOLDER)
})

test('a resumed run reads nothing its checkpoint already holds', async () => {
  const rows = [windowTurn({ at: 0, content: 'Kolik stojí licence?', id: ROOT_A }),
    windowTurn({ at: 5, content: BOB, id: BOB_REPLY, rootMessageId: ROOT_B })]
  const store = conversation(rows)
  // The crash checkpoint written when Bob's reply was taken holds its mark.
  const h = harness(store, { watermark: watermarkAfter(null, rows) })
  const seen = await loop(h.arrivals, () => undefined, 2)
  assert.ok(seen.every((request) => !request.some((message) => message.content?.includes(BOB))))
  assert.deepEqual(h.chunks, [])
  assert.deepEqual(h.written, [], 'nothing arrived, so nothing was claimed or framed')
  assert.ok(store.reads.length >= 2, 'yet every iteration top looked')
})

test('only this run\'s stamped posts are excluded, including a post as its delegating user', async () => {
  const store = conversation([])
  const h = harness(store, { watermark: null })
  store.rows.push(
    windowTurn({ at: 1, content: 'moje zprava jako clovek', id: OWN_POST,
      metadata: { postedByRunId: h.context.run.id } }),
    windowTurn({ agentId: ACTING_AGENT_ID, at: 2, content: 'another run in the same slot', id: ROOT_A,
      metadata: { postedByRunId: 'another-run' } }),
    windowTurn({ agentId: ACTING_AGENT_ID, at: 3, content: 'unstamped post by the same agent', id: ROOT_B }),
  )
  const seen = await loop(h.arrivals, () => undefined, 2)
  assert.ok(seen.every((request) => !request.some((turn) => turn.content?.includes('moje zprava jako clovek'))))
  assert.deepEqual(h.chunks.map((chunk) => chunk.messageId), [ROOT_A, ROOT_B])
  assert.ok(h.arrivals.watermark()?.read.some((entry) => entry.id === OWN_POST), 'even excluded posts move the mark')
})

test('a thought steer and a context message come in one arrival order under the update\'s framing', async () => {
  const window = [windowTurn({ at: 0, content: 'Kolik stojí licence?', id: ROOT_A })]
  const store = conversation(window)
  const h = harness(store, { requesterUserId: PERSON, watermark: watermarkAfter(null, window) })
  let tool = 0
  const seen = await loop(h.arrivals, () => {
    tool += 1
    if (tool !== 1) return
    store.rows.push(windowTurn({ at: 5, content: BOB, id: BOB_REPLY, rootMessageId: ROOT_B }))
    store.thoughts.push('jen pro tým v Brně pls')
  }, 2)
  const next = seen[1]!
  const contents = next.map((message) => message.content)
  assert.ok(!contents.includes(STEERING_INSTRUCTION), 'one instruction for the whole delivery')
  const at = contents.indexOf(CONVERSATION_UPDATE_INSTRUCTION)
  assert.ok(at > 0)
  assert.deepEqual(next.slice(at + 1).map((message) => providerInputAdapterOf(message)),
    ['conversation_update', 'steering_message'], 'the steer, written last, follows the reply')
  assert.deepEqual(h.chunks.map((chunk) => chunk.messageId), [BOB_REPLY, null])
})

test('a side reply brings its missing older question into the live session as context once', async () => {
  const older = windowTurn({ at: 0, content: 'Kolik stojí doprava?', id: ROOT_B })
  const recent = windowTurn({ at: 80, content: 'Objednej licence.', id: ROOT_A })
  const store = conversation([older, recent])
  const h = harness(store, { watermark: watermarkAfter(null, [recent]) })
  let count = 0
  const seen = await loop(h.arrivals, () => {
    count++
    store.rows.push(windowTurn({ at: 80 + count, content: 'Ještě Praha', id: 'reply-' + count, rootMessageId: ROOT_B }))
  })
  const old = seen[2]!.filter(turn => turn.content?.includes(older.content))
  assert.equal(old.length, 1)
  assert.equal(providerInputAdapterOf(old[0]!), 'conversation_update')
  assert.deepEqual(h.chunks.map(chunk => chunk.messageId), [ROOT_B, 'reply-1', 'reply-2'])
})

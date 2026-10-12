import { postSuspensionNotice } from './run-suspend.js'
import assert from 'node:assert/strict'
import test from 'node:test'

import type { RunExecuteJobPayload } from '@nessie/schemas'
import { terminalizeBudgetBlockedRun } from './budget-gate.js'
import { finalizeCancelledRun } from './cancel-stop.js'
import { completeRunExecution } from './completion.js'
import { handleRunExecutionFailure } from './failure.js'
import { loadConversation } from './prompt.js'
import {
  persistResolvedReplyAnchor,
  resolveConversationRootMessageId,
  resolveReplyRootMessageId,
} from './reply-placement.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { createConsumedSourceSink } from './disclosure-basis.js'
import { registerExecutorFence, withRunExecutorFence } from './lifecycle.js'

const AGENT_ID = '00000000-0000-0000-0000-0000000000a1'
const CHANNEL_ID = '00000000-0000-0000-0000-0000000000b1'
const ORGANIZATION_ID = '00000000-0000-0000-0000-0000000000c1'
const RUN_ID = '00000000-0000-0000-0000-0000000000d1'
const THREAD_ID = '00000000-0000-0000-0000-0000000000e1'
const TASK_ID = '00000000-0000-0000-0000-0000000000f1'
const TRIGGER_MESSAGE_ID = '00000000-0000-0000-0000-000000000011'
const ROOT_MESSAGE_ID = '00000000-0000-0000-0000-000000000022'
const REPLY_MESSAGE_ID = '00000000-0000-0000-0000-000000000033'
const USER_ID = '00000000-0000-0000-0000-000000000044'
const TEAM_ID = '00000000-0000-0000-0000-000000000055'
const PLAN_ID = '00000000-0000-0000-0000-000000000066'
const PLAN_STEP_ID = '00000000-0000-0000-0000-000000000077'

const REPLY_CREATED_AT = new Date('2026-07-24T10:00:00.000Z')
const LAST_REPLY_AT = new Date('2026-07-24T10:00:01.000Z')

const makeContext = (replyRootMessageId?: string): RunContext => ({
  agent: {
    agentKind: 'shared',
    effort: 'medium',
    executionMode: 'inference',
    id: AGENT_ID,
    model: null,
    name: 'Aria',
    parentAgentId: null,
    provider: null,
    systemPrompt: null,
  },
  boundAgentIds: [],
  channel: {
    id: CHANNEL_ID,
    organizationId: ORGANIZATION_ID,
    projectId: '00000000-0000-0000-0000-000000000066',
    teamId: TEAM_ID,
    systemChannelType: null,
    visibility: 'public',
  },
  consumedSources: createConsumedSourceSink(),
  run: {
    id: RUN_ID,
    threadId: THREAD_ID,
    createdAt: new Date('2026-07-24T09:00:00Z'),
    replyPlacement: null,
  },
  task: { id: TASK_ID },
  ...(replyRootMessageId ? { replyRootMessageId } : {}),
})

const makePayload = (): RunExecuteJobPayload =>
  ({
    actorContext: {
      actor: { actorId: USER_ID, actorType: 'user' },
      actionContext: { channelId: CHANNEL_ID, taskId: TASK_ID, teamId: TEAM_ID, threadId: THREAD_ID },
      tenant: { organizationId: ORGANIZATION_ID, teamId: TEAM_ID },
    },
    agentId: AGENT_ID,
    messageId: TRIGGER_MESSAGE_ID,
    runId: RUN_ID,
    taskId: TASK_ID,
    threadId: THREAD_ID,
  }) as unknown as RunExecuteJobPayload

type MessageCreateArgs = { data: Record<string, unknown> }
type WsCall = { data: Record<string, unknown>; event: string }
type SseCall = { data: Record<string, unknown>; event: string }

// Stubbed ExecutionDependencies for the run-message creation sites: records
// message.create args, raw bookkeeping calls, and realtime events.
const makeDeps = () => {
  const messageCreates: MessageCreateArgs[] = []
  const queryRawCalls: unknown[] = []
  const ws: WsCall[] = []
  const sse: SseCall[] = []
  const queuedPayloads: Record<string, unknown>[] = []
  const prisma = {
    $executeRaw: async (query?: { values?: unknown[] }) => {
      const values = Array.isArray(query?.values) ? query.values : []
      for (const value of values) {
        if (typeof value === 'string' && value.includes('"delivery"')) {
          queuedPayloads.push(JSON.parse(value) as Record<string, unknown>)
        }
      }
      return 1
    },
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => work(prisma),
    $queryRaw: async (...args: unknown[]) => {
      queryRawCalls.push(args)
      return [
        {
          reply_count: 3,
          last_reply_at: LAST_REPLY_AT,
          reply_participant_ids: [AGENT_ID],
        },
      ]
    },
    agent: { update: async () => ({}) },
    agentTodo: { findFirst: async () => null },
    message: {
      create: async (args: MessageCreateArgs) => {
        messageCreates.push(args)
        return {
          content: args.data.content,
          createdAt: REPLY_CREATED_AT,
          id: REPLY_MESSAGE_ID,
          role: args.data.role,
        }
      },
    },
    messageBasisScope: { createMany: async () => ({ count: 1 }) },
    messageDisclosureSource: { createMany: async () => ({ count: 0 }) },
    plan: { update: async () => ({}) },
    planStep: { count: async () => 0, update: async () => ({}) },
    run: {
      // The ledger writer reads the run's own subscription pin to decide which
      // purse an invocation spent, so the fake has to model that read.
      findUnique: async () => ({ modelSubscription: null }),
      update: async () => ({}),
      updateMany: async () => ({ count: 1 }),
    },
    runBasisScope: { createMany: async () => ({ count: 1 }) },
    runToolEffect: { deleteMany: async () => ({ count: 0 }) },
    task: { update: async () => ({}) },
    taskEvent: { create: async () => ({}) },
  }
  const realtimeTransport = {
    publishSse: async (_threadId: string, event: string, data: Record<string, unknown>) => {
      sse.push({ data, event })
    },
    publishWs: async (_scopes: unknown, input: WsCall) => {
      ws.push(input)
    },
  }
  const deps = { prisma, realtimeTransport } as unknown as ExecutionDependencies
  return { deps, messageCreates, queryRawCalls, queuedPayloads, sse, ws }
}

const complete = async (
  deps: ExecutionDependencies,
  context: RunContext,
  responseText: string,
  outcome: Partial<Parameters<typeof completeRunExecution>[4]> = {},
): Promise<void> => withRunExecutorFence(context.run.id, async () => {
  registerExecutorFence(context.run.id, RUN_ID)
  await completeRunExecution(deps, makePayload(), context, {
    planId: PLAN_ID,
    rootStepId: PLAN_STEP_ID,
  }, {
    invocations: [],
    iterations: 1,
    memories: [],
    responseText,
    toolCallsUsed: 0,
    ...outcome,
  })
})

const wsEvents = (ws: WsCall[], event: string): WsCall[] =>
  ws.filter((call) => call.event === event)

const HANDOFF_LOCATOR = {
  messageId: TRIGGER_MESSAGE_ID,
  organizationId: ORGANIZATION_ID,
  runId: RUN_ID,
  teamId: TEAM_ID,
  threadId: THREAD_ID,
}

// Full precedence matrix: handoff × in-thread trigger × placement judgement.
// Reading down the table, each row states which rule won and why.
const PRECEDENCE_MATRIX: Array<{
  expected: string | undefined
  handoff: boolean
  placement: 'thread' | 'channel' | null
  triggerRootMessageId: string | null
  why: string
}> = [
  // 1. Handoff carve-out wins over everything else, unconditionally.
  { expected: undefined, handoff: true, placement: null, triggerRootMessageId: null, why: 'handoff, top-level trigger' },
  { expected: undefined, handoff: true, placement: 'thread', triggerRootMessageId: null, why: 'handoff beats a thread judgement' },
  { expected: undefined, handoff: true, placement: 'channel', triggerRootMessageId: null, why: 'handoff, channel judgement' },
  { expected: undefined, handoff: true, placement: null, triggerRootMessageId: ROOT_MESSAGE_ID, why: 'handoff beats an in-thread trigger' },
  { expected: undefined, handoff: true, placement: 'thread', triggerRootMessageId: ROOT_MESSAGE_ID, why: 'handoff beats both' },
  { expected: undefined, handoff: true, placement: 'channel', triggerRootMessageId: ROOT_MESSAGE_ID, why: 'handoff beats both' },
  // 2. A trigger already inside a reply thread stays there — structural
  //    continuity outranks the model's placement judgement.
  { expected: ROOT_MESSAGE_ID, handoff: false, placement: null, triggerRootMessageId: ROOT_MESSAGE_ID, why: 'in-thread trigger, no judgement' },
  { expected: ROOT_MESSAGE_ID, handoff: false, placement: 'thread', triggerRootMessageId: ROOT_MESSAGE_ID, why: 'in-thread trigger, thread judgement' },
  { expected: ROOT_MESSAGE_ID, handoff: false, placement: 'channel', triggerRootMessageId: ROOT_MESSAGE_ID, why: 'in-thread trigger outranks a channel judgement' },
  // 3./4. Top-level trigger: the judgement decides, defaulting to a thread.
  { expected: undefined, handoff: false, placement: 'channel', triggerRootMessageId: null, why: 'standalone contribution to the room' },
  { expected: TRIGGER_MESSAGE_ID, handoff: false, placement: 'thread', triggerRootMessageId: null, why: 'answer belongs to the asker' },
  { expected: TRIGGER_MESSAGE_ID, handoff: false, placement: null, triggerRootMessageId: null, why: 'no judgement ≡ #233 default' },
]

for (const row of PRECEDENCE_MATRIX) {
  const label = `handoff=${row.handoff} root=${row.triggerRootMessageId ? 'set' : 'null'} placement=${row.placement}`
  test(`resolveReplyRootMessageId: ${label} → ${row.why}`, () => {
    assert.equal(
      resolveReplyRootMessageId(
        { id: TRIGGER_MESSAGE_ID, rootMessageId: row.triggerRootMessageId },
        row.handoff ? HANDOFF_LOCATOR : null,
        row.placement,
      ),
      row.expected,
    )
  })
}

const EARLIER_MESSAGE_ID = '00000000-0000-0000-0000-000000000088'

// One-on-one rooms: Jev can place the answer under the earlier message the
// trigger goes back to. It ranks after the two structural rules above it.
test('a one-on-one answer Jev placed under an earlier message attaches to that thread', () => {
  const topLevel = { id: TRIGGER_MESSAGE_ID, rootMessageId: null }
  assert.equal(resolveReplyRootMessageId(topLevel, null, 'thread', EARLIER_MESSAGE_ID), EARLIER_MESSAGE_ID)
  // A turn written inside a thread keeps its own thread...
  assert.equal(
    resolveReplyRootMessageId({ ...topLevel, rootMessageId: ROOT_MESSAGE_ID }, null, 'thread', EARLIER_MESSAGE_ID),
    ROOT_MESSAGE_ID,
  )
  // ...and a DeepWater handoff stays top-level whatever was judged.
  assert.equal(resolveReplyRootMessageId(topLevel, HANDOFF_LOCATOR, 'thread', EARLIER_MESSAGE_ID), undefined)
})

test('persistResolvedReplyAnchor writes the resolved anchor (null when top-level)', async () => {
  const updates: Array<Record<string, unknown>> = []
  const prisma = {
    run: {
      update: async (args: { data: Record<string, unknown> }) => {
        updates.push(args.data)
        return {}
      },
    },
  } as unknown as Parameters<typeof persistResolvedReplyAnchor>[0]

  await persistResolvedReplyAnchor(prisma, RUN_ID, ROOT_MESSAGE_ID)
  await persistResolvedReplyAnchor(prisma, RUN_ID, undefined)
  assert.deepEqual(updates, [
    { replyRootMessageId: ROOT_MESSAGE_ID },
    { replyRootMessageId: null },
  ])
})

test('persistResolvedReplyAnchor swallows write failures', async () => {
  const prisma = {
    run: {
      update: async () => {
        throw new Error('db down')
      },
    },
  } as unknown as Parameters<typeof persistResolvedReplyAnchor>[0]

  await persistResolvedReplyAnchor(prisma, RUN_ID, ROOT_MESSAGE_ID)
})

test('completeRunExecution atomically records reply placement and follow-up intent', async () => {
  const { deps, messageCreates, queryRawCalls, queuedPayloads, sse, ws } = makeDeps()
  const context = makeContext(ROOT_MESSAGE_ID)

  await complete(deps, context, 'Done — deployed the fix.')

  assert.equal(messageCreates.length, 1)
  assert.equal(messageCreates[0]!.data.rootMessageId, ROOT_MESSAGE_ID)
  assert.equal(messageCreates[0]!.data.role, 'assistant')

  // Bookkeeping ran against the root with the reply's creation timestamp.
  assert.equal(queryRawCalls.length, 1)

  const delivery = queuedPayloads[0]?.delivery as Record<string, unknown>
  assert.equal(delivery.kind, 'message')
  assert.equal(delivery.messageId, REPLY_MESSAGE_ID)
  assert.deepEqual(delivery.reply, {
    rootMessageId: ROOT_MESSAGE_ID,
    replyCount: 3,
    lastReplyAt: LAST_REPLY_AT.toISOString(),
    replyParticipantIds: [AGENT_ID],
  })
  assert.deepEqual(ws, [])
  assert.deepEqual(sse, [])
})

test('a restricted reply queues only a restricted immutable projection', async () => {
  const { deps, queuedPayloads, sse, ws } = makeDeps()
  const context = makeContext(ROOT_MESSAGE_ID)
  context.consumedSources.add({
    scopeId: '00000000-0000-0000-0000-0000000000aa',
    scopeType: 'user',
  })

  await complete(deps, context, 'private response')

  assert.equal((queuedPayloads[0]?.delivery as Record<string, unknown>).restricted, true)
  assert.deepEqual(ws, [])
  assert.deepEqual(sse, [])
})

test('completeRunExecution without a reply root queues a top-level delivery', async () => {
  const { deps, messageCreates, queryRawCalls, queuedPayloads, sse, ws } = makeDeps()
  const context = makeContext()

  await complete(deps, context, 'Done.')

  assert.equal(messageCreates.length, 1)
  assert.equal('rootMessageId' in messageCreates[0]!.data, false)
  assert.equal(queryRawCalls.length, 0)
  assert.equal('reply' in (queuedPayloads[0]?.delivery as Record<string, unknown>), false)
  assert.deepEqual(ws, [])
  assert.deepEqual(sse, [])
})

test('completeRunExecution stamps an id-only todoRef on its assistant reply', async () => {
  const { deps, messageCreates } = makeDeps()
  const todoId = '00000000-0000-0000-0000-000000000099'
  ;(deps.prisma as unknown as { agentTodo: { findFirst: () => Promise<{ id: string }> } })
    .agentTodo.findFirst = async () => ({ id: todoId })

  await complete(deps, makeContext(), 'Done.')

  assert.deepEqual(messageCreates[0]?.data.metadata, { todoRef: { todoId } })
  assert.equal(messageCreates[0]?.data.role, 'assistant')
})

/**
 * A run that already delivered its turn — a card it posted — has nothing left
 * to say, and the empty bubble that used to follow it was the second message
 * of the pair this removes. The test is emptiness and nothing else.
 */
test('a completed run with nothing to say writes no message at all', async () => {
  const { deps, messageCreates, queuedPayloads, sse, ws } = makeDeps()

  await complete(deps, makeContext(), '   ')

  assert.equal(messageCreates.length, 0)
  assert.deepEqual(queuedPayloads[0]?.delivery, { kind: 'silent' })
  assert.deepEqual(ws, [])
  assert.deepEqual(sse, [])
})

// The guard on the line above: silence is emptiness, not a judgement about
// whether the words were worth posting. A bare emoji is a real answer and is
// only ever withheld by the reaction branch, which knows the run reacted —
// or by configured policy work, which is told to answer with a bare mark when
// it has nothing to report (`concludesQuietly`).
test('a wordless but non-empty answer is still posted', async () => {
  const { deps, messageCreates, queuedPayloads } = makeDeps()

  await complete(deps, makeContext(), '👍')

  assert.equal(messageCreates.length, 1)
  assert.equal(messageCreates[0]!.data.content, '👍')
  assert.equal((queuedPayloads[0]?.delivery as Record<string, unknown>).kind, 'message')
})

test('policy work that concluded quietly writes no message at all', async () => {
  const { deps, messageCreates, queuedPayloads, sse, ws } = makeDeps()

  await complete(deps, makeContext(ROOT_MESSAGE_ID), '✅', { concludedQuietly: true })

  assert.equal(messageCreates.length, 0)
  assert.deepEqual(queuedPayloads[0]?.delivery, { kind: 'silent' })
  assert.deepEqual(ws, [])
  assert.deepEqual(sse, [])
})

test('a linked one-on-one answer carries the earlier message it points at', async () => {
  const { deps, messageCreates } = makeDeps()
  const context = makeContext()
  context.oneOnOnePlan = {
    acknowledgeWhenDone: false,
    earlier: { messageId: EARLIER_MESSAGE_ID, reference: 'link' },
  }

  await complete(deps, context, 'Twelfth of October, as you said.')

  assert.deepEqual(messageCreates[0]?.data.metadata, { messageRef: { messageId: EARLIER_MESSAGE_ID } })
})

test('one-on-one work with nothing to say marks the person’s message done instead', async () => {
  const { deps, messageCreates, queuedPayloads, sse } = makeDeps()
  const reactions: Array<Record<string, unknown>> = []
  ;(deps.prisma as unknown as Record<string, unknown>).messageReaction = {
    createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
      reactions.push(...data)
      return { count: data.length }
    },
    findFirstOrThrow: async ({ where }: { where: Record<string, unknown> }) => {
      const reaction = reactions.find((row) => Object.entries(where).every(([key, value]) => row[key] === value))
      assert.ok(reaction, 'the publication reads only the reaction the transaction inserted')
      return { ...reaction, id: REPLY_MESSAGE_ID, userId: null, createdAt: LAST_REPLY_AT }
    },
  }

  await complete(deps, makeContext(), '', { markedDone: true })

  assert.equal(messageCreates.length, 0)
  assert.deepEqual(reactions, [{
    agentId: AGENT_ID, emoji: '✅', messageId: TRIGGER_MESSAGE_ID, onBehalfOfUserId: null,
  }])
  // Written in the run's commit; announced by the follow-up once durable.
  assert.deepEqual(queuedPayloads[0]?.delivery, {
    emoji: '✅', kind: 'reaction', sourceMessageId: TRIGGER_MESSAGE_ID,
  })
  assert.deepEqual(sse, [])
})

// The delegated Personal Assistant branch writes its answer as the owner's own
// `user` turn. Silencing an empty run must not have moved that seam.
test('a delegated personal-assistant answer is still authored by its owner', async () => {
  const { deps, messageCreates, queuedPayloads } = makeDeps()
  const context = makeContext()
  context.agent.agentKind = 'personal_assistant'

  await complete(deps, context, 'Booked for Thursday.')

  assert.equal(messageCreates.length, 1)
  assert.equal(messageCreates[0]!.data.role, 'user')
  assert.equal(messageCreates[0]!.data.userId, USER_ID)
  assert.equal(
    (queuedPayloads[0]?.delivery as Record<string, unknown>).authoredByOwner,
    true,
  )
})

test('terminalizeBudgetBlockedRun attaches rootMessageId and emits reply events', async () => {
  const { deps, messageCreates, queryRawCalls, ws } = makeDeps()
  const context = makeContext(ROOT_MESSAGE_ID)

  await terminalizeBudgetBlockedRun(deps, makePayload(), context, 'budget exceeded', {})

  assert.equal(messageCreates.length, 1)
  assert.equal(messageCreates[0]!.data.rootMessageId, ROOT_MESSAGE_ID)
  assert.equal(queryRawCalls.length, 1)
  assert.equal(wsEvents(ws, 'message.reply').length, 1)
  assert.equal(wsEvents(ws, 'message.reply.meta').length, 1)
  assert.equal(wsEvents(ws, 'message.new').length, 0)
})

test('finalizeCancelledRun attaches rootMessageId and emits reply events', async () => {
  const { deps, messageCreates, queryRawCalls, ws } = makeDeps()
  const context = makeContext(ROOT_MESSAGE_ID)

  await finalizeCancelledRun(deps, makePayload(), context, null, {
    hadPartialText: false,
    invocations: [],
    notice: { version: 1, key: 'cancelled', partial: false },
    responseText: '',
  })

  assert.equal(messageCreates.length, 1)
  assert.equal(messageCreates[0]!.data.rootMessageId, ROOT_MESSAGE_ID)
  assert.equal(queryRawCalls.length, 1)
  assert.equal(wsEvents(ws, 'message.reply').length, 1)
  assert.equal(wsEvents(ws, 'message.reply.meta').length, 1)
})

test('handleRunExecutionFailure attaches rootMessageId and emits reply events', async () => {
  const { deps, messageCreates, queryRawCalls, ws } = makeDeps()
  const context = makeContext(ROOT_MESSAGE_ID)

  // Interactive: only a run somebody is waiting on posts its failure at all,
  // so only that case has a message to attach to the reply thread.
  await handleRunExecutionFailure(deps, { ...makePayload(), interactive: true }, context, {
    error: new Error('boom'),
    planContext: null,
    streamStarted: true,
  })

  assert.equal(messageCreates.length, 1)
  assert.equal(messageCreates[0]!.data.rootMessageId, ROOT_MESSAGE_ID)
  assert.equal(queryRawCalls.length, 1)
  assert.equal(wsEvents(ws, 'message.reply').length, 1)
  assert.equal(wsEvents(ws, 'message.reply.meta').length, 1)
})

test('loadConversation scopes to the reply thread when rootMessageId is set', async () => {
  const wheres: unknown[] = []
  const counted: unknown[] = []
  const takes: unknown[] = []
  const prisma = {
    message: {
      count: async (args: { where: unknown }) => {
        counted.push(args.where)
        return 47
      },
      findMany: async (args: { take: unknown; where: unknown }) => {
        wheres.push(args.where)
        takes.push(args.take)
        return []
      },
    },
  } as unknown as Parameters<typeof loadConversation>[0]

  const viewer = { kind: 'autonomous' } as const

  await loadConversation(prisma, {
    consumedSources: createConsumedSourceSink(),
    organizationId: ORGANIZATION_ID,
    rootMessageId: ROOT_MESSAGE_ID,
    threadId: THREAD_ID,
    viewer,
  })
  const replyThread = [{ id: ROOT_MESSAGE_ID }, { rootMessageId: ROOT_MESSAGE_ID }]
  assert.deepEqual(wheres[0], {
    threadId: THREAD_ID,
    deletedAt: null,
    role: { not: 'system' },
    // The thread itself, and a main-chat message that answered one of its cards.
    OR: [...replyThread, { agentCardResponses: { some: { message: { OR: replyThread } } } }],
  })

  await loadConversation(prisma, {
    consumedSources: createConsumedSourceSink(),
    organizationId: ORGANIZATION_ID,
    threadId: THREAD_ID,
    viewer,
  })
  assert.deepEqual(wheres[1], { threadId: THREAD_ID, deletedAt: null, role: { not: 'system' } })
  // The window is sized from a count of the same messages it then reads.
  assert.deepEqual(counted, wheres)
  assert.deepEqual(takes, [27, 27])
})

test('a run inside an existing reply thread reads that thread', () => {
  assert.equal(
    resolveConversationRootMessageId({ rootMessageId: ROOT_MESSAGE_ID }),
    ROOT_MESSAGE_ID,
  )
})

test('a run triggered by a top-level message reads the channel, not itself', () => {
  // It replies *under* the trigger, but scoping its reading there too would
  // leave it a one-message window — no history, and no earlier photo in sight.
  assert.equal(resolveConversationRootMessageId({ rootMessageId: null }), undefined)
  assert.equal(
    resolveReplyRootMessageId({ id: TRIGGER_MESSAGE_ID, rootMessageId: null }, null, null),
    TRIGGER_MESSAGE_ID,
  )
})

for (const restricted of [false, true]) {
  test(`mixed notices preserve authored partial text and disclose metadata only with readable content: ${restricted}`, async () => {
    const { deps, messageCreates, sse } = makeDeps()
    const context = makeContext(ROOT_MESSAGE_ID)
    if (restricted) context.consumedSources.add({ scopeType: 'user', scopeId: USER_ID })
    const notice = { version: 1 as const, key: 'cancelled' as const, partial: true }
    await finalizeCancelledRun(deps, makePayload(), context, null, {
      hadPartialText: true, invocations: [], notice, responseText: 'Původní výsledek. Slang stays put.',
    })
    assert.equal(messageCreates[0]?.data.content, 'Původní výsledek. Slang stays put.')
    assert.deepEqual(messageCreates[0]?.data.metadata, { runStop: { notice } })
    const done = sse.find(row => row.event === 'stream.done')!.data
    assert.equal(done.content, restricted ? '' : 'Původní výsledek. Slang stays put.')
    assert.deepEqual(done.metadata, restricted ? undefined : { runStop: { notice } })
  })
}

test('approval suspension transports the key and authored review reason without an English suffix', async () => {
  const { deps, messageCreates, sse } = makeDeps()
  const notice = { version: 1, key: 'approval_review', partial: false, toolName: 'mail_send', reason: 'Proč? přesný důvod.' }
  const metadata = { approvalGate: { notice } }
  await postSuspensionNotice(deps, makeContext(ROOT_MESSAGE_ID), { content: 'approval_review', metadata })
  assert.equal(messageCreates[0]?.data.content, 'approval_review')
  assert.deepEqual(messageCreates[0]?.data.metadata, metadata)
  assert.deepEqual(sse.find(row => row.event === 'stream.done')?.data.metadata, metadata)
})

test('a paused partial answer keeps its keyed notice in the durable completion delivery', async () => {
  const { deps, messageCreates, queuedPayloads } = makeDeps()
  const metadata = { runStop: { notice: { version: 1, key: 'paused', partial: true, continuable: true } } }
  await complete(deps, makeContext(ROOT_MESSAGE_ID), 'Model words remain verbatim.', { messageMetadata: metadata })
  assert.equal(messageCreates[0]?.data.content, 'Model words remain verbatim.')
  assert.deepEqual((queuedPayloads[0]?.delivery as Record<string, unknown>)?.metadata, metadata)
})

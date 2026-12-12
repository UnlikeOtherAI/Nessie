import assert from 'node:assert/strict'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { LoopResumeState } from '../loop-resume.js'
import type { ConversationReader } from './conversation-arrivals.js'
import { admitConversationTurns } from './prompt-conversation.js'
import { makeContext } from './prompt.fixture.js'
import { createRunLoopLifecycle } from './run-loop-lifecycle.js'
import type { RunInference } from './run-inference.js'
import type { ThinkingRecorder } from './thinking-recorder.js'
import type { ExecutionDependencies } from './types.js'

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const steer = id(8), sourceId = id(9)
export const snippet = 'Selected evidence visible only to the original reader'

export const investigationFixture = (ids?: {
  agentId: string; userId: string; organizationId: string; teamId: string; channelId: string;
  threadId: string; runId: string; messageId: string; projectId: string
}) => {
  const person = ids?.userId ?? id(1), org = ids?.organizationId ?? id(2), team = ids?.teamId ?? id(3)
  const room = ids?.channelId ?? id(4), thread = ids?.threadId ?? id(5), run = ids?.runId ?? id(6)
  const original = ids?.messageId ?? id(7)
  const context = makeContext('Fin', ids?.agentId)
  Object.assign(context.channel, { id: room, organizationId: org, teamId: team, projectId: ids?.projectId ?? 'p' })
  Object.assign(context.run, { id: run, threadId: thread })
  context.replyRootMessageId = sourceId
  const payload = { messageId: original, actorContext: {
    actor: { actorId: person, actorType: 'user' }, actionContext: { requestId: 'investigation' },
    tenant: { organizationId: org, teamId: team },
  } } as RunExecuteJobPayload
  const channel = { id: room, systemChannelType: null, type: 'standard' as const, visibility: 'public' as const }
  const result = { title: 'Registry', url: 'https://example.org/registry', position: 1, snippet }
  const source = { id: sourceId, content: 'Search results', metadata: { webSearch: {
    schemaVersion: 1, query: 'records', provider: 'fixture', count: 1, page: 1, hasMore: false, results: [result],
  } }, role: 'assistant', thread: { channel }, basisScopes: [], disclosureSources: [] }
  const question = (messageId: string) => ({ id: messageId, role: 'user' as const, content: 'Explain this entry',
    createdAt: new Date(), rootMessageId: sourceId, agentId: null, agent: null, userId: person, onBehalfOfUserId: null,
    threadId: thread,
    metadata: { authorship: 'person', investigation: { selection: {
      kind: 'search', messageId: sourceId, page: 1, query: 'records', url: result.url,
    } } }, thread: { channel }, basisScopes: [], disclosureSources: [] })
  const first = question(original), followup = question(steer)
  const deliveryId = id(12)
  const pending = [{ seq: 1n, creditBudgetIntent: null, actorContext: payload.actorContext,
    messageId: steer, message: followup, triggerDeliveryId: deliveryId }]
  const activity: unknown[] = [], writes: LoopResumeState[] = []
  const claims: { payload: unknown }[] = []
  const access = { readable: true }
  const prisma = {
    run: {
      findUnique: async () => null,
      update: async ({ data }: { data: unknown }) =>
        assert.deepEqual(data, { drainedTriggerDeliveryIds: { push: [deliveryId] } }),
    },
    message: {
      findFirst: async ({ where }: { where: { id: string } }) =>
        where.id === sourceId ? source : [first, followup].find(q => q.id === where.id) ?? null,
      findMany: async ({ where }: { where: { id?: { in?: string[] } } }) =>
        [first, followup].filter(q => where.id?.in?.includes(q.id)),
    },
    thread: { findFirst: async () => ({ channel, emailConversation: null }),
      count: async () => Number(access.readable) },
    agent: { update: async () => ({}) },
    agentCard: { findMany: async () => [] }, attachment: { findMany: async () => [] },
    runBasisScope: { createMany: async () => ({ count: 0 }) },
    runThreadPendingMessage: { findMany: async () => pending, deleteMany: async () => ({ count: 1 }) },
    runSteeringInput: { findMany: async () => [] },
    taskEvent: { create: async ({ data }: { data: { payload: unknown } }) => claims.push(data),
      findMany: async () => claims },
    toolCall: { create: async ({ data }: { data: unknown }) => { activity.push(data); return { id: id(10) } } },
    messageReaction: { createMany: async () => ({}), findFirstOrThrow: async () => ({
      id: id(11), agentId: context.agent.id, messageId: steer, emoji: '👀', createdAt: new Date() }) },
    $queryRaw: async ({ text, values }: { text: string; values: unknown[] }) => {
      assert.match(text, /SELECT p\.seq, delivery\.id AS "deliveryId"/)
      assert.ok(values.includes(person))
      return pending.map(({ seq, triggerDeliveryId }) => ({ seq, deliveryId: triggerDeliveryId }))
    },
    $executeRaw: async () => 1,
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  }
  const deps = { prisma, realtimeTransport: {
    publishSse: async (...args: unknown[]) => { activity.push(args) },
    publishWs: async (...args: unknown[]) => { activity.push(args) },
  } } as unknown as ExecutionDependencies
  const reader: ConversationReader = { organizationId: org, threadId: thread, agentId: context.agent.id, runId: run,
    triggerMessageId: original, sourceActor: payload.actorContext,
    viewer: { kind: 'autonomous' }, consumedSources: context.consumedSources }
  const record = async (state: LoopResumeState) => { writes.push(structuredClone(state)); return true }
  const { arrivals, callbacks } = createRunLoopLifecycle(deps, payload, context, {
    conversation: { reader, watermark: null },
    crashCheckpoint: { write: record, writeWithin: (_tx, state) => record(state) },
    describeTool: () => snippet, normalizeToolName: name => name, invocationSink: [], steeringRequesterUserId: person,
    inference: { consumeStreamedFlag: () => false } as RunInference,
    thinkingRecorder: { appendMessage: async () => 1n, publishMessage: async () => {}, linkToolCall: async () => {},
      appendToolLine: async (...args: unknown[]) => { activity.push(args) } } as unknown as ThinkingRecorder,
  })
  const admitTrigger = async () => {
    const [turn] = await admitConversationTurns(deps.prisma, reader, [first])
    assert.ok(turn?.investigationCitation)
    context.investigationCitations = [turn.investigationCitation]
  }
  return { access, activity, admitTrigger, arrivals: arrivals!, callbacks, context, deps, payload,
    result, writes, original, steer, first, followup, source }
}

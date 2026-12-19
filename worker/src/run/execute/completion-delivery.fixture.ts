import type { RunExecuteJobPayload } from '@nessie/schemas'
import { completeRunExecution } from './completion.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { createConsumedSourceSink } from './disclosure-basis.js'
import { registerExecutorFence, withRunExecutorFence } from './lifecycle.js'

export const AGENT_ID = '00000000-0000-0000-0000-0000000000a1'
export const CHANNEL_ID = '00000000-0000-0000-0000-0000000000b1'
export const ORGANIZATION_ID = '00000000-0000-0000-0000-0000000000c1'
export const RUN_ID = '00000000-0000-0000-0000-0000000000d1'
export const THREAD_ID = '00000000-0000-0000-0000-0000000000e1'
export const TASK_ID = '00000000-0000-0000-0000-0000000000f1'
export const TRIGGER_MESSAGE_ID = '00000000-0000-0000-0000-000000000011'
export const ROOT_MESSAGE_ID = '00000000-0000-0000-0000-000000000022'
export const REPLY_MESSAGE_ID = '00000000-0000-0000-0000-000000000033'
export const USER_ID = '00000000-0000-0000-0000-000000000044'
export const TEAM_ID = '00000000-0000-0000-0000-000000000055'
export const PLAN_ID = '00000000-0000-0000-0000-000000000066'
export const PLAN_STEP_ID = '00000000-0000-0000-0000-000000000077'

export const REPLY_CREATED_AT = new Date('2026-07-24T10:00:00.000Z')
export const LAST_REPLY_AT = new Date('2026-07-24T10:00:01.000Z')

export const makeContext = (replyRootMessageId?: string): RunContext => ({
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

export const makePayload = (): RunExecuteJobPayload =>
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
export type WsCall = { data: Record<string, unknown>; event: string }
type SseCall = { data: Record<string, unknown>; event: string }

// Stubbed ExecutionDependencies for the run-message creation sites: records
// message.create args, raw bookkeeping calls, and realtime events.
export const makeDeps = () => {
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
      const query = args[0]
      const sql = Array.isArray(query) ? query.join('?') : (query as { sql?: string }).sql ?? ''
      if (sql.includes('cancel_requested_at IS NOT NULL AS stopped')) return [{ stopped: false }]
      if (sql.includes('SELECT DISTINCT a.id::text AS id FROM messages')) return []
      if (sql.includes('SET embedding_source = CASE')) return [{ source: 'deployment' }]
      if (!sql.includes('SET "reply_count" = "reply_count" + 1')) throw new Error('Unexpected completion SQL')
      queryRawCalls.push(args)
      return [
        {
          reply_count: 3,
          last_reply_at: LAST_REPLY_AT,
          reply_participant_ids: [AGENT_ID],
        },
      ]
    },
    agent: { update: async () => ({}), updateMany: async () => ({ count: 1 }) },
    agentCard: { findFirst: async () => null },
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
    taskEvent: { create: async () => ({}), findMany: async () => [] },
    toolCall: { findFirst: async () => null },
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

export const complete = async (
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

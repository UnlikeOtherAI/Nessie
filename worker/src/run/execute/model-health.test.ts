import assert from 'node:assert/strict'
import test from 'node:test'

import { createConsumedSourceSink } from './disclosure-basis.js'
import { handleRunExecutionFailure } from './failure.js'
import { localCliFrameError } from './local-cli-engine.js'
import { LocalInferenceDispatchError } from './local-inference-dispatch-error.js'
import { noteModelFailure, noteModelWorks } from './model-health.js'
import type { ExecutionDependencies, RunContext } from './types.js'

const ID = {
  agent: '00000000-0000-4000-8000-000000000001',
  binding: '00000000-0000-4000-8000-000000000009',
  channel: '00000000-0000-4000-8000-000000000002',
  organization: '00000000-0000-4000-8000-000000000003',
  owner: '00000000-0000-4000-8000-00000000000a',
  project: '00000000-0000-4000-8000-00000000000b',
  run: '00000000-0000-4000-8000-000000000004',
  task: '00000000-0000-4000-8000-000000000005',
  team: '00000000-0000-4000-8000-00000000000c',
  thread: '00000000-0000-4000-8000-000000000006',
}

const makeHarness = () => {
  const alerts: Array<Record<string, unknown>> = []
  const taskEvents: Array<{ eventType: string; payload: Record<string, unknown>; taskId: string }> = []
  let agentHealthUpdates = 0
  const tx = {
    $executeRaw: async () => 1,
    $queryRaw: async (query: { strings?: readonly string[] }) => {
      const sql = query?.strings?.join(' ') ?? ''
      if (sql.includes('UPDATE agents')) {
        agentHealthUpdates += 1
        return [{ healthRevision: 1, organizationId: ID.organization, ownerUserId: ID.owner }]
      }
      return [{ stopped: false }]
    },
    message: { create: async () => ({ basis: [], content: '', createdAt: new Date(), id: 'm1', role: 'assistant' }) },
    messageBasisScope: { createMany: async () => undefined },
    run: { findFirst: async () => null, update: async () => undefined },
    runBasisScope: { createMany: async () => undefined },
    runThreadPendingMessage: { findMany: async () => [] },
    task: { update: async () => undefined },
    userAlert: {
      createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => { alerts.push(...data) },
      deleteMany: async () => undefined,
    },
  }
  const deps = {
    prisma: {
      $transaction: async (work: (client: typeof tx) => Promise<unknown>) => work(tx),
      agent: { count: async () => 1, updateMany: async () => ({ count: 1 }) },
      taskEvent: {
        create: async ({ data }: { data: { eventType: string; payload: Record<string, unknown>; taskId: string } }) => {
          taskEvents.push(data)
        },
      },
    },
    realtimeTransport: { publishSse: async () => undefined, publishWs: async () => undefined },
  } as unknown as ExecutionDependencies
  return { alerts, deps, getAgentHealthUpdates: () => agentHealthUpdates, taskEvents }
}

const makeContext = (over: {
  boardResearchWorkId?: string
  localInferenceBindingId?: string | null
  provider?: string | null
  systemManaged?: boolean
} = {}): RunContext => ({
  agent: {
    agentKind: 'shared',
    effort: 'high',
    executionMode: 'inference',
    id: ID.agent,
    localInferenceBindingId: over.localInferenceBindingId ?? ID.binding,
    model: 'cli:codex',
    name: 'CTO',
    ownerUserId: ID.owner,
    parentAgentId: null,
    provider: over.provider ?? 'local/ollama',
    systemManaged: over.systemManaged ?? false,
    systemPrompt: null,
  },
  ...(over.boardResearchWorkId ? { boardResearchWorkId: over.boardResearchWorkId } : {}),
  boundAgentIds: [],
  channel: {
    id: ID.channel, organizationId: ID.organization, projectId: ID.project,
    systemChannelType: null, teamId: ID.team, visibility: 'public',
  },
  consumedSources: createConsumedSourceSink(),
  run: { createdAt: new Date(), id: ID.run, replyPlacement: null, threadId: ID.thread },
  task: { id: ID.task },
})

const unattendedPayload = {
  actorContext: { actionContext: {} },
  agentId: ID.agent,
  interactive: false,
  messageId: '00000000-0000-4000-8000-000000000008',
  runId: ID.run,
  taskId: ID.task,
  threadId: ID.thread,
} as never

test('unattended local_cli_incomplete records its specific reason and rings agent_model_health', async () => {
  const harness = makeHarness()
  const codex = { engine: 'codex' as const, computerLabel: 'dictator.lan' }
  await handleRunExecutionFailure(harness.deps, unattendedPayload, makeContext(), {
    error: localCliFrameError('inference_incomplete', codex),
    planContext: null,
    streamStarted: false,
  })
  assert.equal(harness.alerts.length, 1)
  assert.equal(harness.alerts[0]?.kind, 'agent_model_health')
  assert.deepEqual(harness.alerts[0]?.metadata, { reason: 'local_cli_incomplete' })
  assert.deepEqual(harness.taskEvents, [{
    eventType: 'run.failed',
    payload: { message: 'inference_incomplete', reason: 'local_cli_incomplete' },
    taskId: ID.task,
  }])
})

test('stopped or oversized local turns record their specific notice without alerting model health', async () => {
  const codex = { engine: 'codex' as const, computerLabel: 'dictator.lan' }
  for (const [error, expected] of [
    [localCliFrameError('session_stopped', codex), 'local_cli_stopped'],
    [new LocalInferenceDispatchError('context_too_large'), 'local_context_overflow'],
  ] as const) {
    const harness = makeHarness()
    await handleRunExecutionFailure(harness.deps, unattendedPayload, makeContext(), {
      error, planContext: null, streamStarted: false,
    })
    assert.equal(harness.alerts.length, 0, expected)
    assert.equal(harness.getAgentHealthUpdates(), 0, expected)
    assert.equal(harness.taskEvents[0]?.payload.reason, expected)
  }
})

test('private built-in overrides and board-research runs never taint or clear shared agent health', async () => {
  const builtInPrivate = makeContext({ systemManaged: true, localInferenceBindingId: ID.binding })
  const boardResearch = makeContext({ boardResearchWorkId: '00000000-0000-4000-8000-00000000000d' })
  for (const context of [builtInPrivate, boardResearch]) {
    const harness = makeHarness()
    await noteModelFailure(harness.deps, unattendedPayload, context, 'local_cli_incomplete')
    await noteModelWorks(harness.deps, context)
    assert.equal(harness.getAgentHealthUpdates(), 0)
    assert.equal(harness.alerts.length, 0)
  }
})

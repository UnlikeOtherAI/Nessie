import assert from 'node:assert/strict'
import test from 'node:test'

import { createConsumedSourceSink } from './disclosure-basis.js'
import { handleRunExecutionFailure } from './failure.js'
import { localCliFrameError } from './local-cli-engine.js'
import { resolveRunLocalInferenceBinding } from './local-inference-binding.js'
import { LocalInferenceDispatchError } from './local-inference-dispatch-error.js'
import { noteModelFailure, noteModelWorks } from './model-health.js'
import { admitRunFunding } from './run-funding-admission.js'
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
  let agentHealthClears = 0
  const tx = {
    $executeRaw: async (query: { strings?: readonly string[] }) => {
      if ((query?.strings?.join(' ') ?? '').includes('model_health_reason = NULL')) agentHealthClears += 1
      return 1
    },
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
  return {
    alerts, deps, getAgentHealthClears: () => agentHealthClears,
    getAgentHealthUpdates: () => agentHealthUpdates, taskEvents,
  }
}

const makeContext = (over: {
  boardResearchWorkId?: string
  localInferenceBindingId?: string | null
  outcomeModelProvider?: string | null
  provider?: string | null
  systemManaged?: boolean
} = {}): RunContext => ({
  agent: {
    agentKind: 'shared',
    effort: 'high',
    executionMode: 'inference',
    id: ID.agent,
    localInferenceBindingId: over.localInferenceBindingId === undefined ? ID.binding : over.localInferenceBindingId,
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
  run: {
    createdAt: new Date(), id: ID.run, replyPlacement: null, threadId: ID.thread,
    ...(over.outcomeModelProvider !== undefined ? { outcomeModelProvider: over.outcomeModelProvider } : {}),
  },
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

test('private built-in overrides and pinned cloud runs never taint or clear agent health', async () => {
  const builtInPrivate = makeContext({ systemManaged: true, localInferenceBindingId: ID.binding })
  const pinnedCloud = makeContext({
    localInferenceBindingId: null, outcomeModelProvider: 'openai', provider: 'openai',
  })
  for (const context of [builtInPrivate, pinnedCloud]) {
    const harness = makeHarness()
    await noteModelFailure(harness.deps, unattendedPayload, context, 'billing')
    await noteModelWorks(harness.deps, context)
    assert.equal(harness.getAgentHealthUpdates(), 0)
    assert.equal(harness.getAgentHealthClears(), 0)
    assert.equal(harness.alerts.length, 0)
  }
})

test('board-research runs on the agent’s own local model both alert on failure and clear on recovery', async () => {
  const harness = makeHarness()
  const context = makeContext({ boardResearchWorkId: '00000000-0000-4000-8000-00000000000d' })
  await noteModelFailure(harness.deps, unattendedPayload, context, 'local_cli_incomplete')
  assert.equal(harness.getAgentHealthUpdates(), 1)
  assert.equal(harness.alerts.length, 1)
  await noteModelWorks(harness.deps, context)
  assert.equal(harness.getAgentHealthClears(), 1)
})

test('admitRunFunding classifies revoked hosts as local_configuration while leaving paused hosts silent', async () => {
  const runCase = async (hostState: { pausedAt: Date | null; revokedAt: Date | null }) => {
    const harness = makeHarness()
    const prisma = harness.deps.prisma as unknown as Record<string, unknown>
    prisma.agentLocalInferenceBinding = {
      findFirst: async () => ({
        capabilitySnapshot: {}, hostId: 'host-1', id: ID.binding, manifestDigest: 'a'.repeat(64),
        modelName: 'cli:codex', numCtx: 100_000, preparedEditorUoaSubject: null, revision: 1,
      }),
    }
    prisma.localInferenceHost = {
      findFirst: async () => ({
        cliEngine: 'codex', cliWithdrawnAt: null, cliWithdrawnReason: null, connectionEpoch: 1,
        custodianUserId: ID.owner, executorId: null, id: 'host-1', inventory: [], inventoryObservedAt: new Date(),
        lastSeenAt: new Date(), pausedAt: hostState.pausedAt, revokedAt: hostState.revokedAt, role: 'local_cli',
      }),
    }
    const resolution = await resolveRunLocalInferenceBinding(harness.deps, makeContext())
    const admitted = await admitRunFunding(harness.deps, unattendedPayload, makeContext(), null)
    return { admitted, harness, resolution }
  }

  const revoked = await runCase({ pausedAt: new Date(), revokedAt: new Date() })
  assert.equal(revoked.admitted, null)
  assert.equal(revoked.resolution.kind === 'unavailable' ? revoked.resolution.modelFailureReason : null,
    'local_configuration')
  assert.equal(revoked.harness.alerts.length, 1)
  assert.equal(revoked.harness.taskEvents[0]?.payload.reason, 'local_configuration')

  const paused = await runCase({ pausedAt: new Date(), revokedAt: null })
  assert.equal(paused.admitted, null)
  assert.equal(paused.resolution.kind === 'unavailable' ? paused.resolution.modelFailureReason : null, undefined)
  assert.equal(paused.harness.alerts.length, 0)
  assert.equal(paused.harness.taskEvents.length, 0)
})

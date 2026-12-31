import assert from 'node:assert/strict'
import test from 'node:test'

import { createConsumedSourceSink } from './disclosure-basis.js'
import { terminalizeUnstartedRun } from './unstarted-run.js'
import type { ExecutionDependencies, RunContext } from './types.js'

test('a run that cannot start runs the handoff failure guard before terminal writes', async () => {
  const calls: string[] = []
  const guardError = new Error('handoff failure could not be recorded')
  const deps = {
    prisma: {
      $transaction: async (work: (tx: unknown) => Promise<void>) =>
        work({ $queryRaw: async () => [{ stopped: false }] }),
      message: {
        create: async () => {
          calls.push('message.create')
          return { content: 'not started', id: 'message-1', role: 'assistant' }
        },
      },
    },
  } as unknown as ExecutionDependencies
  const context = {
    agent: { id: 'agent-1' },
    run: { id: 'run-1', threadId: 'thread-1' },
    task: { id: 'task-1' },
  } as unknown as RunContext

  await assert.rejects(
    terminalizeUnstartedRun(deps, {} as never, context, 'no model is available', {
      beforeTerminalization: async () => {
        calls.push('handoff.failure')
        throw guardError
      },
    }),
    (error) => error === guardError,
  )

  assert.deepEqual(calls, ['handoff.failure'])
})

test('an unstarted run with a permanent modelFailureReason alerts model health and records run.failed', async () => {
  const alerts: Array<Record<string, unknown>> = []
  const taskEvents: Array<{ eventType: string; payload: Record<string, unknown>; taskId: string }> = []
  const tx = {
    $executeRaw: async () => undefined,
    $queryRaw: async (query: { strings?: readonly string[] }) => {
      const sql = query?.strings?.join(' ') ?? ''
      if (sql.includes('UPDATE agents')) {
        return [{ healthRevision: 1, organizationId: 'org-1', ownerUserId: 'owner-1' }]
      }
      return [{ stopped: false }]
    },
    message: {
      create: async () => ({
        basis: [], content: 'notice', createdAt: new Date('2026-12-31T21:00:00.000Z'), id: 'msg-1', role: 'assistant',
      }),
    },
    messageBasisScope: { createMany: async () => undefined },
    run: { findFirst: async () => null, update: async () => undefined },
    runBasisScope: { createMany: async () => undefined },
    runThreadPendingMessage: { findMany: async () => [] },
    task: { update: async () => undefined },
    userAlert: {
      createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        alerts.push(...data)
      },
    },
  }
  const deps = {
    prisma: {
      $transaction: async (work: (client: typeof tx) => Promise<unknown>) => work(tx),
      agent: { updateMany: async () => ({ count: 1 }) },
      taskEvent: {
        create: async ({ data }: { data: { eventType: string; payload: Record<string, unknown>; taskId: string } }) => {
          taskEvents.push(data)
        },
      },
    },
    realtimeTransport: { publishSse: async () => undefined, publishWs: async () => undefined },
  } as unknown as ExecutionDependencies
  const context = {
    agent: {
      agentKind: 'shared', id: 'agent-1', name: 'CTO', localInferenceBindingId: 'binding-1',
      provider: 'local/ollama', model: 'cli:codex',
    },
    boundAgentIds: [],
    channel: {
      id: 'channel-1', organizationId: 'org-1', projectId: 'proj-1',
      systemChannelType: null, teamId: 'team-1', visibility: 'public',
    },
    consumedSources: createConsumedSourceSink(),
    run: { id: 'run-1', threadId: 'thread-1', createdAt: new Date('2026-12-31T21:00:00.000Z'), replyPlacement: null },
    task: { id: 'task-1' },
  } as unknown as RunContext

  await terminalizeUnstartedRun(deps, { actorContext: { actionContext: {} }, interactive: false } as never, context,
    'Codex on dictator.lan is signed out', { modelFailureReason: 'local_cli_signed_out' })

  assert.equal(alerts.length, 1)
  assert.equal(alerts[0]?.kind, 'agent_model_health')
  assert.deepEqual(alerts[0]?.metadata, { reason: 'local_cli_signed_out' })
  assert.deepEqual(taskEvents, [{
    eventType: 'run.failed',
    payload: { message: 'Codex on dictator.lan is signed out', reason: 'local_cli_signed_out' },
    taskId: 'task-1',
  }])

  // A conversationReturn run posts no notice and keeps host details out of run.failed.message.
  await terminalizeUnstartedRun(deps, { actorContext: { actionContext: {} }, interactive: false } as never,
    { ...context, conversationReturn: { returnTo: 'x' } } as unknown as RunContext,
    'Codex on dictator.lan is signed out', { modelFailureReason: 'local_cli_signed_out' })
  assert.deepEqual(taskEvents[1], {
    eventType: 'run.failed',
    payload: { message: 'local_cli_signed_out', reason: 'local_cli_signed_out' },
    taskId: 'task-1',
  })
})

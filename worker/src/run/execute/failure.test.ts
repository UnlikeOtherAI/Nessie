import assert from 'node:assert/strict'
import test from 'node:test'

import { ProviderHttpError } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { handleRunExecutionFailure } from './failure.js'
import { executeRunJob } from './run-job.js'
import { PrivateAgentPlacementError } from './private-agent-placement.js'
import { resolveReplyRootMessageId } from './reply-placement.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { createConsumedSourceSink } from './disclosure-basis.js'

const ID = {
  agent: '00000000-0000-4000-8000-000000000001',
  channel: '00000000-0000-4000-8000-000000000002',
  organization: '00000000-0000-4000-8000-000000000003',
  run: '00000000-0000-4000-8000-000000000004',
  task: '00000000-0000-4000-8000-000000000005',
  project: '00000000-0000-4000-8000-00000000000b',
  team: '00000000-0000-4000-8000-00000000000c',
  thread: '00000000-0000-4000-8000-000000000006',
}

for (const scenario of [
  { key: 'credits_exhausted', message: 'credits exhausted', code: 'budget_exceeded', status: 402 },
  { key: 'provider_connection_unavailable', message: 'no provider connection',
    code: 'ledger_upstream_key_unavailable', status: 503 },
  { key: 'billing_configuration', message: 'Ledger reservation runtime keys are misconfigured',
    code: 'unavailable', status: 503 },
  { key: 'billing', message: 'provider billing problem', code: 'quota_exceeded', status: 402 },
]) test(`an interactive ${scenario.key} failure persists its notice and recovery`, async () => {
  const messages: Array<{ content: string; role: string }> = []
  const streamEvents: string[] = []
  let streamDone: Record<string, unknown> | undefined
  // A real `$transaction` hands the callback a client carrying every model, so
  // the stub must too: the message chokepoint writes the row and its basis rows
  // inside one, and a transaction client missing `message` made the write throw
  // rather than fail an assertion.
  const transaction = {
    $executeRaw: async () => undefined,
    message: {
      create: async ({ data }: { data: { content: string; role: string } }) => {
        messages.push(data)
        return {
          content: data.content,
          createdAt: new Date('2026-08-04T20:00:00.000Z'),
          id: '00000000-0000-4000-8000-000000000007',
          role: 'assistant' as const,
        }
      },
    },
    messageBasisScope: { createMany: async () => undefined },
    $queryRaw: async () => [{ stopped: false }],
    run: { findFirst: async () => null, update: async () => undefined },
    task: { update: async () => undefined },
    runBasisScope: { createMany: async () => undefined },
    runThreadPendingMessage: { findMany: async () => [] },
  }
  const deps = {
    prisma: {
      $transaction: async (work: (tx: typeof transaction) => Promise<unknown>) => work(transaction),
      agent: { updateMany: async () => ({ count: 1 }) },
      message: {
        create: async ({ data }: { data: { content: string; role: string } }) => {
          messages.push(data)
          return {
            content: data.content,
            createdAt: new Date('2026-08-04T20:00:00.000Z'),
            id: '00000000-0000-4000-8000-000000000007',
            role: 'assistant' as const,
          }
        },
      },
      taskEvent: { create: async () => undefined },
    },
    realtimeTransport: {
      publishSse: async (_threadId: string, event: string, data: Record<string, unknown>) => {
        streamEvents.push(event)
        if (event === 'stream.done') streamDone = data
      },
      publishWs: async () => undefined,
    },
  } as unknown as ExecutionDependencies
  const context = {
    agent: {
      agentKind: 'personal_assistant',
      effort: 'medium',
      executionMode: 'inference',
      id: ID.agent,
      name: 'Personal Assistant',
      parentAgentId: null,
      model: null,
      provider: null,
      systemPrompt: null,
    },
    boundAgentIds: [],
    channel: {
      id: ID.channel,
      organizationId: ID.organization,
      projectId: '00000000-0000-0000-0000-0000000000d1',
      teamId: '00000000-0000-0000-0000-0000000000d2',
      systemChannelType: 'personal_assistant',
      visibility: 'public',
    },
    consumedSources: createConsumedSourceSink(),
    run: { createdAt: new Date(), id: ID.run, replyPlacement: null, threadId: ID.thread },
    task: { id: ID.task },
  } satisfies RunContext

  await handleRunExecutionFailure(
    deps,
    {
      actorContext: {} as never,
      agentId: ID.agent as never,
      // Somebody is waiting on this turn, so the failure has an audience.
      interactive: true,
      messageId: '00000000-0000-4000-8000-000000000008',
      runId: ID.run as never,
      taskId: ID.task as never,
      threadId: ID.thread as never,
    },
    context,
    {
      error: new ProviderHttpError(
        scenario.message,
        {
          ...(scenario.key === 'credits_exhausted' ? { creditRefusal: 'ledger' as const } : {}),
          providerCode: scenario.code,
          statusCode: scenario.status,
        },
      ),
      planContext: null,
      streamStarted: true,
    },
  )

  const recoveryMetadata = scenario.key === 'credits_exhausted'
    ? { orchestrationNotice: { kind: 'credits_exhausted',
      triggerMessageId: '00000000-0000-4000-8000-000000000008' } }
    : { runRestart: { restartable: true, runId: ID.run } }
  assert.deepEqual(messages, [
    {
      agentId: ID.agent,
      content:
        scenario.key,
      // The failure notice records its run, so the thought process reopens from it.
      metadata: { agentFailureNotice: { key: scenario.key }, ...recoveryMetadata, postedByRunId: ID.run },
      role: 'assistant',
      threadId: ID.thread,
    },
  ])
  assert.deepEqual(streamEvents, ['stream.done'])
  assert.equal(streamDone?.content, scenario.key)
  assert.deepEqual(streamDone?.metadata, {
    ...recoveryMetadata,
    agentFailureNotice: { key: scenario.key },
  })
})

test('a direct peer failure posts one top-level result and redelivery leaves it alone', async () => {
  const messages: Array<{ content: string; role: string; rootMessageId: string | null }> = []
  const replyRootMessageId = resolveReplyRootMessageId(
    { id: '00000000-0000-4000-8000-00000000000a', rootMessageId: null },
    null,
    'channel',
  )
  // A real `$transaction` hands the callback a client carrying every model, so
  // the stub must too: the message chokepoint writes the row and its basis rows
  // inside one, and a transaction client missing `message` made the write throw
  // rather than fail an assertion.
  const transaction = {
    $executeRaw: async () => undefined,
    message: {
      create: async ({ data }: { data: { content: string; role: string; rootMessageId?: string } }) => {
        messages.push({ ...data, rootMessageId: data.rootMessageId ?? null })
        return {
          content: data.content,
          createdAt: new Date('2026-08-04T20:00:00.000Z'),
          id: '00000000-0000-4000-8000-000000000007',
          role: 'assistant' as const,
        }
      },
    },
    messageBasisScope: { createMany: async () => undefined },
    $queryRaw: async () => [{ stopped: false }],
    run: { findFirst: async () => null, update: async () => undefined },
    task: { update: async () => undefined },
    runBasisScope: { createMany: async () => undefined },
    runThreadPendingMessage: { findMany: async () => [] },
  }
  const deps = {
    prisma: {
      $transaction: async (work: (tx: typeof transaction) => Promise<unknown>) => work(transaction),
      agent: { updateMany: async () => ({ count: 1 }) },
      message: {
        create: async ({ data }: { data: { content: string; role: string; rootMessageId?: string } }) => {
          messages.push({ ...data, rootMessageId: data.rootMessageId ?? null })
          return {
            content: data.content,
            createdAt: new Date('2026-08-11T20:00:00.000Z'),
            id: '00000000-0000-4000-8000-000000000009',
            role: 'assistant' as const,
          }
        },
      },
      taskEvent: { create: async () => undefined },
    },
    realtimeTransport: {
      publishSse: async () => undefined,
      publishWs: async () => undefined,
    },
  } as unknown as ExecutionDependencies
  const context = {
    agent: {
      agentKind: 'shared',
      effort: 'medium',
      executionMode: 'inference',
      id: ID.agent,
      name: 'Hardware Watch',
      parentAgentId: null,
      model: null,
      provider: null,
      systemPrompt: null,
    },
    boundAgentIds: [],
    channel: {
      id: ID.channel,
      organizationId: ID.organization,
      projectId: ID.project,
      systemChannelType: null,
      visibility: 'public',
      teamId: ID.team,
    },
    consumedSources: createConsumedSourceSink(),
    run: { createdAt: new Date(), id: ID.run, replyPlacement: 'channel', threadId: ID.thread },
    replyRootMessageId,
    task: { id: ID.task },
  } satisfies RunContext

  await handleRunExecutionFailure(
    deps,
    {
      actorContext: { actionContext: { purpose: 'agent.peer_delegation' } } as never,
      agentId: ID.agent as never,
      // A peer has explicitly delegated this work and is waiting in the same conversation.
      messageId: '00000000-0000-4000-8000-00000000000a',
      runId: ID.run as never,
      taskId: ID.task as never,
      threadId: ID.thread as never,
    },
    context,
    {
      error: new Error('Missing API key for provider kimi'),
      planContext: null,
      streamStarted: false,
    },
  )

  assert.deepEqual(messages, [{
    agentId: ID.agent,
    content: 'credentials_missing',
    metadata: { agentFailureNotice: { key: 'credentials_missing' }, postedByRunId: ID.run },
    role: 'assistant',
    rootMessageId: null,
    threadId: ID.thread,
  }])

  const terminalDeps = {
    prisma: {
      run: { findUnique: async () => ({ finishedAt: new Date(), status: 'failed' }) },
    },
  } as unknown as ExecutionDependencies
  const peerPayload = {
    actorContext: AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: '00000000-0000-4000-8000-000000000010', roles: ['member'] },
      tenant: { organizationId: ID.organization, teamId: ID.team },
      actionContext: { purpose: 'agent.peer_delegation', requestId: 'terminal-peer-original' },
    }),
    agentId: ID.agent,
    messageId: '00000000-0000-4000-8000-00000000000a',
    runId: ID.run,
    taskId: ID.task,
    threadId: ID.thread,
  } as never
  await executeRunJob(terminalDeps, peerPayload, {} as never)
  await executeRunJob(terminalDeps, peerPayload, {} as never)
  assert.equal(messages.length, 1, 'redelivery preserves the one visible terminal result')

  await handleRunExecutionFailure(
    deps,
    {
      actorContext: { actionContext: {} } as never,
      agentId: ID.agent as never,
      messageId: '00000000-0000-4000-8000-000000000012',
      runId: '00000000-0000-4000-8000-000000000013' as never,
      taskId: ID.task as never,
      threadId: ID.thread as never,
    },
    context,
    {
      error: new Error('ordinary scheduled provider failure'),
      planContext: null,
      streamStarted: false,
    },
  )
  assert.equal(messages.length, 1, 'an unattended retry does not post into the conversation')
})

test('an invalid private placement fails without speaking into the shared destination', async () => {
  const messages: unknown[] = []
  const transaction = {
    $executeRaw: async () => undefined,
    message: { create: async (input: unknown) => { messages.push(input); return {} } },
    messageBasisScope: { createMany: async () => undefined },
    $queryRaw: async () => [{ stopped: false }],
    run: { findFirst: async () => null, update: async () => undefined },
    task: { update: async () => undefined },
    runBasisScope: { createMany: async () => undefined },
    runThreadPendingMessage: { findMany: async () => [] },
  }
  const deps = {
    prisma: {
      $transaction: async (work: (tx: typeof transaction) => Promise<unknown>) => work(transaction),
      agent: { updateMany: async () => ({ count: 1 }) },
      taskEvent: { create: async () => undefined },
    },
    realtimeTransport: {
      publishSse: async () => undefined,
      publishWs: async () => undefined,
    },
  } as unknown as ExecutionDependencies
  const context = {
    agent: {
      agentKind: 'shared',
      effort: 'medium',
      executionMode: 'inference',
      id: ID.agent,
      name: 'Private agent',
      ownerUserId: '00000000-0000-4000-8000-000000000010',
      parentAgentId: null,
      model: null,
      provider: null,
      systemPrompt: null,
      visibility: 'private',
    },
    boundAgentIds: [],
    channel: {
      dmKey: null,
      id: ID.channel,
      organizationId: ID.organization,
      projectId: ID.project,
      systemChannelType: null,
      visibility: 'public',
      teamId: ID.team,
    },
    consumedSources: createConsumedSourceSink(),
    run: { createdAt: new Date(), id: ID.run, replyPlacement: null, threadId: ID.thread },
    task: { id: ID.task },
  } satisfies RunContext

  await handleRunExecutionFailure(
    deps,
    {
      actorContext: {} as never,
      agentId: ID.agent as never,
      interactive: true,
      messageId: '00000000-0000-4000-8000-000000000011',
      runId: ID.run as never,
      taskId: ID.task as never,
      threadId: ID.thread as never,
    },
    context,
    {
      error: new PrivateAgentPlacementError(),
      planContext: null,
      streamStarted: false,
    },
  )

  assert.deepEqual(messages, [])
})

test('an interactive failure is written to the worker log the message points at', async () => {
  // The reply tells a team owner to check the worker logs. Before this, the
  // only console line here was in the branch an interactive run never takes,
  // so the one person who could act on the failure was sent somewhere empty —
  // and `unknown`, the classifier's fallthrough, says nothing about the cause.
  const logged: unknown[][] = []
  const originalError = console.error
  console.error = (...args: unknown[]) => { logged.push(args) }

  const transaction = {
    $executeRaw: async () => undefined,
    message: {
      create: async ({ data }: { data: { content: string; role: string } }) => ({
        content: data.content,
        createdAt: new Date('2026-09-05T15:53:00.000Z'),
        id: '00000000-0000-4000-8000-000000000007',
        role: 'assistant' as const,
      }),
    },
    messageBasisScope: { createMany: async () => undefined },
    $queryRaw: async () => [{ stopped: false }],
    run: { findFirst: async () => null, update: async () => undefined },
    task: { update: async () => undefined },
    runBasisScope: { createMany: async () => undefined },
    runThreadPendingMessage: { findMany: async () => [] },
  }
  const deps = {
    prisma: {
      $transaction: async (work: (tx: typeof transaction) => Promise<unknown>) => work(transaction),
      agent: { updateMany: async () => ({ count: 1 }) },
      taskEvent: { create: async () => undefined },
    },
    realtimeTransport: {
      publishSse: async () => undefined,
      publishWs: async () => undefined,
    },
  } as unknown as ExecutionDependencies
  const context = {
    agent: {
      agentKind: 'shared',
      effort: 'medium',
      executionMode: 'inference',
      id: ID.agent,
      model: null,
      name: 'Dashboard Designer',
      parentAgentId: null,
      provider: null,
      systemPrompt: null,
      systemSlug: 'dashboard-designer',
    },
    boundAgentIds: [],
    channel: {
      id: ID.channel,
      organizationId: ID.organization,
      projectId: ID.project,
      systemChannelType: 'system_agent',
      visibility: 'public',
      teamId: ID.team,
    },
    consumedSources: createConsumedSourceSink(),
    run: { createdAt: new Date(), id: ID.run, replyPlacement: null, threadId: ID.thread },
    task: { id: ID.task },
  } satisfies RunContext

  try {
    await handleRunExecutionFailure(
      deps,
      {
        actorContext: {} as never,
        agentId: ID.agent as never,
        interactive: true,
        messageId: '00000000-0000-4000-8000-000000000008',
        runId: ID.run as never,
        taskId: ID.task as never,
        threadId: ID.thread as never,
      },
      context,
      {
        error: new Error('Cannot read properties of undefined (reading "id")'),
        planContext: null,
        streamStarted: false,
      },
    )
  } finally {
    console.error = originalError
  }

  const failureLine = logged.find((args) =>
    typeof args[0] === 'string' && args[0].includes(`run ${ID.run} failed`))
  assert.ok(failureLine, 'the failure never reached the worker log')
  // The classified bucket, so an operator can tell "no credits" from "no idea".
  assert.match(failureLine[0] as string, /\(unknown\)/)
  // Which agent, so a tier-wide fault is distinguishable from one specialist.
  assert.deepEqual(failureLine[1], {
    agentId: ID.agent,
    systemSlug: 'dashboard-designer',
    threadId: ID.thread,
  })
  // And the error itself — the only description of the cause that exists.
  assert.match((failureLine[2] as Error).message, /Cannot read properties of undefined/)
})

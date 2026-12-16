import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { ModelUsageTracker, type LedgerAttribution, type ModelClient } from '@nessie/runtime'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import type { Pool } from 'pg'

import {
  buildRunMemoryConsolidationJobPayload,
  enqueueRunMemoryConsolidation,
  executeRunMemoryConsolidationJob,
  MEMORY_CONSOLIDATION_TOPIC,
} from '../src/run/memory-consolidation.js'

type QueryResult = {
  rowCount?: number | null
  rows: Record<string, unknown>[]
}

const ORGANIZATION_ID = '00000000-0000-4000-8000-000000000001'
const PROJECT_ID = '00000000-0000-4000-8000-000000000002'
const LAUNCH_TEAM_ID = '00000000-0000-4000-8000-000000000003'
const CHANNEL_ID = '00000000-0000-4000-8000-000000000004'
const THREAD_ID = '00000000-0000-4000-8000-000000000005'
const TASK_ID = '00000000-0000-4000-8000-000000000006'
const SOURCE_RUN_ID = '00000000-0000-4000-8000-000000000007'
const PA_AGENT_ID = '00000000-0000-4000-8000-000000000008'
const USER_ID = '00000000-0000-4000-8000-000000000009'
const MESSAGE_ID = '00000000-0000-4000-8000-00000000000a'
const PA_SYSTEM_TEAM_ID = '00000000-0000-4000-8000-00000000000b'
const PA_SYSTEM_PROJECT_ID = '00000000-0000-4000-8000-00000000000c'
const SYSTEM_AGENT_ID = '09a86284-7325-5194-8163-0b5d813407f6'
const SYSTEM_RUN_ID = 'e59b3d88-7a3e-512a-a1a3-cc1680abe674'

const sourcePayload = RunExecuteJobPayloadSchema.parse({
  actorContext: {
    actor: {
      actorId: USER_ID,
      actorType: 'user',
    },
    tenant: {
      organizationId: ORGANIZATION_ID,
      projectId: PROJECT_ID,
      teamId: LAUNCH_TEAM_ID,
    },
    actionContext: {
      agentId: PA_AGENT_ID,
      channelId: CHANNEL_ID,
      correlationId: 'launch-correlation',
      effectiveUserId: USER_ID,
      requestId: 'launch-request',
      taskId: TASK_ID,
      teamId: LAUNCH_TEAM_ID,
      threadId: THREAD_ID,
    },
  },
  agentId: PA_AGENT_ID,
  messageId: MESSAGE_ID,
  runId: SOURCE_RUN_ID,
  taskId: TASK_ID,
  threadId: THREAD_ID,
})

const unexpected = (): never => { throw new Error('Unexpected generation during filing') }
const embeddingStub = (embed: ModelClient['embed']): ModelClient => ({
  embed, embedMany: (texts, options) => Promise.all(texts.map(text => embed(text, options))),
  chat: unexpected, chatJson: unexpected, chatResult: unexpected, getCapabilities: unexpected,
  stream: unexpected, fetchCompletion: unexpected, close: () => undefined, usage: new ModelUsageTracker(),
  embeddingModel: 'test', chatModel: 'test',
})

const checkpoint = {
  $queryRawUnsafe: async () => [],
  memoryConsolidationProgress: { updateMany: async () => ({ count: 1 }) },
  teamPracticeReview: { deleteMany: async () => ({ count: 0 }) },
  $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(checkpoint),
}

const createPoolStub = (
  handler: (
    sql: string,
    params: unknown[] | undefined,
  ) => QueryResult | Promise<QueryResult>,
): Pool => {
  let digest: unknown
  const query = async (sql: string, params?: unknown[]) => {
    if (sql.includes('pg_advisory') || sql.includes('team_practice_reviews')) return { rows: [] }
    if (sql.includes('INSERT INTO memory_consolidation_progress')) digest = params?.[3]
    if (sql.includes('RETURNING stage, candidates')) return { rowCount: 1,
      rows: [{ stage: 'reserved', candidates: JSON.parse(String(params?.[1])) as unknown }] }
    if (sql.includes('memory_consolidation_progress')) return { rowCount: 1,
      rows: [{ stage: 'reserved', candidates: null, source_digest: digest }] }
    if (sql.includes('memory_source_forgotten') || sql.includes('FROM tool_calls')
      || sql.includes('FROM thought_recalls r JOIN thoughts t')) return { rows: [] }
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [] }
    }
    return handler(sql, params)
  }
  return {
    query,
    connect: async () => ({ query, release: () => undefined }),
  } as unknown as Pool
}

test('builds a deterministic system origin from the authenticated launch', () => {
  const first = buildRunMemoryConsolidationJobPayload(sourcePayload)
  const second = buildRunMemoryConsolidationJobPayload(sourcePayload)

  assert.deepEqual(first, second)
  assert.deepEqual(first.origin, {
    actorId: SYSTEM_AGENT_ID,
    actorType: 'system',
    agentId: SYSTEM_AGENT_ID,
    agentKind: 'system',
    organizationId: ORGANIZATION_ID,
    userId: USER_ID,
    teamId: LAUNCH_TEAM_ID,
    projectId: PROJECT_ID,
    channelId: CHANNEL_ID,
    threadId: THREAD_ID,
    taskId: TASK_ID,
    runId: SYSTEM_RUN_ID,
    requestId: `memory-consolidation:${SOURCE_RUN_ID}`,
    systemComponent: 'memory-consolidation',
    toolCallId: `memory-consolidation:${SOURCE_RUN_ID}:capture`,
  })
  assert.deepEqual(first.source, {
    agentId: PA_AGENT_ID,
    organizationId: ORGANIZATION_ID,
    userId: USER_ID,
    teamId: LAUNCH_TEAM_ID,
    projectId: PROJECT_ID,
    channelId: CHANNEL_ID,
    threadId: THREAD_ID,
    taskId: TASK_ID,
  })
  assert.notEqual(first.origin.agentId, PA_AGENT_ID)
  assert.notEqual(first.origin.runId, SOURCE_RUN_ID)
})

test('scheduled PA work preserves effectiveUserId without a user kickoff', () => {
  const scheduledPayload = RunExecuteJobPayloadSchema.parse({
    ...sourcePayload,
    actorContext: {
      ...sourcePayload.actorContext,
      actor: {
        actorId: PA_AGENT_ID,
        actorType: 'agent',
        roles: ['system'],
      },
    },
  })

  const result = buildRunMemoryConsolidationJobPayload(scheduledPayload)

  assert.equal(result.origin.userId, USER_ID)
  assert.equal(result.origin.teamId, LAUNCH_TEAM_ID)
  assert.equal(result.origin.actorType, 'system')
  assert.equal(result.origin.agentId, SYSTEM_AGENT_ID)
  assert.equal(result.origin.runId, SYSTEM_RUN_ID)
})

test('enqueue persists the origin with a per-source-run idempotency key', async () => {
  const calls: unknown[] = []
  const prisma = {
    $executeRaw: async (query: unknown) => {
      calls.push(query)
      return 1
    },
  } as Pick<PrismaClient, '$executeRaw'>

  const inserted = await enqueueRunMemoryConsolidation(prisma, sourcePayload)

  assert.equal(inserted, true)
  assert.equal(calls.length, 1)
  const sqlCall = calls[0] as { values?: unknown[] }
  assert.ok(sqlCall.values?.includes(MEMORY_CONSOLIDATION_TOPIC))
  assert.ok(
    sqlCall.values?.includes(`memory-run-consolidate:${SOURCE_RUN_ID}`),
  )
  const encodedPayload = sqlCall.values?.find(
    (value): value is string =>
      typeof value === 'string' && value.includes('"origin"'),
  )
  assert.ok(encodedPayload)
  assert.deepEqual(
    JSON.parse(encodedPayload),
    buildRunMemoryConsolidationJobPayload(sourcePayload),
  )
})

test('enqueue fails closed without a durable launch user or team', async () => {
  for (const actorContext of [
    {
      ...sourcePayload.actorContext,
      tenant: {
        organizationId: ORGANIZATION_ID,
        projectId: PROJECT_ID,
      },
      actionContext: {
        ...sourcePayload.actorContext.actionContext,
        teamId: undefined,
      },
    },
    {
      ...sourcePayload.actorContext,
      actor: {
        actorId: PA_AGENT_ID,
        actorType: 'agent' as const,
      },
      actionContext: {
        ...sourcePayload.actorContext.actionContext,
        effectiveUserId: undefined,
      },
    },
  ]) {
    let insertCount = 0
    const prisma = {
      $executeRaw: async () => {
        insertCount += 1
        return 1
      },
    } as unknown as Pick<PrismaClient, '$executeRaw'>
    const incomplete = RunExecuteJobPayloadSchema.parse({
      ...sourcePayload,
      actorContext,
    })

    await assert.rejects(
      enqueueRunMemoryConsolidation(prisma, incomplete),
      /Ledger-routed requests require non-empty/,
    )
    assert.equal(insertCount, 0)
  }
})

test('consumer rejects a legacy payload before database or model access', async () => {
  let databaseCalls = 0
  let modelCalls = 0
  const pool = createPoolStub(() => {
    databaseCalls += 1
    return { rows: [] }
  })

  await assert.rejects(
    executeRunMemoryConsolidationJob(
      {
        captureConfig: {
          modelClient: embeddingStub(async () => { modelCalls++; return [] }),
          pool,
        },
        prisma: { run: { findFirst: async ({ where }: { where: { id?: string } }) =>
      where.id ? { personalInferenceSnapshot: null } : null },
        safeguardingCase: { count: async () => 0 } } as unknown as PrismaClient,
      },
      {
        runId: SOURCE_RUN_ID,
        taskId: TASK_ID,
      },
    ),
    /origin/,
  )

  assert.equal(databaseCalls, 0)
  assert.equal(modelCalls, 0)
})

test('consumer rejects forged system UUIDs before database or model access', async () => {
  const valid = buildRunMemoryConsolidationJobPayload(sourcePayload)
  const replacementId = '00000000-0000-4000-8000-00000000000f'
  let databaseCalls = 0
  let modelCalls = 0
  const pool = createPoolStub(() => {
    databaseCalls += 1
    return { rows: [] }
  })

  const forgedOrigins = [
    { ...valid.origin, actorId: replacementId },
    { ...valid.origin, agentId: replacementId },
    {
      ...valid.origin,
      actorId: replacementId,
      agentId: replacementId,
    },
    { ...valid.origin, runId: replacementId },
  ]
  for (const origin of forgedOrigins) {
    const forged = { ...valid, origin }
    await assert.rejects(
      executeRunMemoryConsolidationJob(
        {
          captureConfig: {
            modelClient: embeddingStub(async () => { modelCalls++; return [] }),
            pool,
          },
          prisma: { run: { findFirst: async ({ where }: { where: { id?: string } }) =>
      where.id ? { personalInferenceSnapshot: null } : null },
        safeguardingCase: { count: async () => 0 } } as unknown as PrismaClient,
        },
        forged,
      ),
      /system actorId|system identity/,
    )
  }

  assert.equal(databaseCalls, 0)
  assert.equal(modelCalls, 0)
})

test('consumer bills the launch team under the named system identities', async () => {
  let insertCount = 0
  const modelUsage: LedgerAttribution[] = []
  const pool = createPoolStub((sql) => {
    if (sql.includes('FROM runs AS r')) {
      return {
        rows: [
          {
            agent_id: PA_AGENT_ID,
            agent_kind: 'personal_assistant',
            channel_id: CHANNEL_ID,
            finished_at: '2026-05-31T10:00:00.000Z',
            organization_id: ORGANIZATION_ID,
            project_id: PA_SYSTEM_PROJECT_ID,
            run_status: 'completed',
            task_purpose: 'Capture durable rollout facts.',
            task_status: 'done',
            task_title: 'Rollout',
            task_project_id: null,
            team_id: PA_SYSTEM_TEAM_ID,
            thread_id: THREAD_ID,
          },
        ],
      }
    }

    if (sql.includes('FROM messages')) {
      return {
        rows: [
          {
            agent_id: PA_AGENT_ID,
            content: 'The rollout must remain invite-only because capacity is limited.',
            created_at: '2026-05-31T10:00:00.000Z',
            id: '00000000-0000-4000-8000-00000000000d',
            role: 'assistant',
            user_id: null,
          },
          {
            agent_id: null,
            content: 'This unrelated participant must not become the billed user.',
            created_at: '2026-05-31T09:59:00.000Z',
            id: '00000000-0000-4000-8000-00000000000e',
            role: 'user',
            user_id: '00000000-0000-4000-8000-00000000000f',
          },
        ],
      }
    }

    if (sql.includes('FROM message_disclosure_sources')) {
      return { rows: [] }
    }

    if (sql.includes('FROM channels') && sql.includes('visibility')) {
      return { rows: [{ visibility: 'private' }] }
    }

    if (sql.includes('SELECT id, metadata FROM thoughts')) {
      return { rows: [] }
    }

    // The repeat check: nothing held yet.
    if (sql.includes('embedding <=>')) {
      return { rows: [] }
    }

    if (sql.includes('INSERT INTO thoughts')) {
      insertCount += 1
      return {
        rows: [
          {
            created_at: '2026-05-31T10:01:00.000Z',
            id: `11111111-1111-4111-8111-11111111111${insertCount}`,
          },
        ],
      }
    }

    if (sql.includes('INSERT INTO thought_audit_logs')) {
      return { rowCount: 1, rows: [] }
    }

    if (sql.includes('INSERT INTO thought_disclosure_sources')) {
      return { rowCount: 1, rows: [] }
    }

    throw new Error(`Unexpected query: ${sql}`)
  })
  const payload = buildRunMemoryConsolidationJobPayload(sourcePayload)

  await executeRunMemoryConsolidationJob(
    {
      candidateExtractor: async () => ({
        candidates: [{
          content: 'The rollout remains invite-only.',
          importance: 0.8,
          memoryCategory: 'constraint',
          sourceMessageIds: ['00000000-0000-4000-8000-00000000000d'],
        }],
      }),
      captureConfig: {
        modelClient: embeddingStub(async (_text, options) => {
          assert.ok(options?.usage)
          modelUsage.push(options.usage)
          return [0.1, 0.2, 0.3]
        }),
        pool,
      },
      prisma: {
        ...checkpoint, agent: { findUnique: async () => ({ memoryEnabled: true }) },
        run: { updateMany: async () => ({ count: 1 }), findFirst: async ({ where }: { where: { id?: string } }) =>
          where.id ? { personalInferenceSnapshot: null } : null },
        safeguardingCase: { count: async () => 0 },
      } as unknown as PrismaClient,
    },
    payload,
  )

  assert.ok(insertCount > 0)
  assert.ok(insertCount <= 5)
  assert.ok(modelUsage.length > 0)
  for (const usage of modelUsage) {
    assert.deepEqual(usage, payload.origin)
  }
  assert.ok(modelUsage.every((usage) => usage.teamId === LAUNCH_TEAM_ID))
  assert.ok(modelUsage.every((usage) => usage.teamId !== PA_SYSTEM_TEAM_ID))
  assert.ok(modelUsage.every((usage) => usage.userId === USER_ID))
  assert.ok(modelUsage.every((usage) => usage.agentKind === 'system'))
  assert.ok(modelUsage.every((usage) => usage.toolCallId === payload.origin.toolCallId))
})


test('personal consolidation omits deployment consumers before transcript loading', async () => {
  await executeRunMemoryConsolidationJob({
    prisma: { ...checkpoint, run: { findFirst: async () => ({ personalInferenceSnapshot: { version: 1 } }) }
    } as unknown as PrismaClient,
    captureConfig: { pool: { query: async () => { throw new Error('Private transcript must remain unread') } },
      decisionClient: { judge: async () => { throw new Error('Deployment judge must remain unused') } },
      modelClient: { embed: async () => { throw new Error('Deployment embeddings must remain unused') } } } as never,
    candidateExtractor: async () => { throw new Error('Deployment extraction must remain unused') },
  }, buildRunMemoryConsolidationJobPayload(sourcePayload))
})


test('paid current run omits consolidation before reading earlier personal thread history', async () => {
  const payload = buildRunMemoryConsolidationJobPayload(sourcePayload)
  const queried: unknown[] = []
  const prisma = { ...checkpoint, run: { findFirst: async (query: { where: { id?: string; threadId?: string } }) => {
    queried.push(query)
    return query.where.id ? { personalInferenceSnapshot: null } : { personalInferenceSnapshot: { version: 1 } }
  } } } as unknown as PrismaClient
  await executeRunMemoryConsolidationJob({ prisma,
    captureConfig: { pool: { query: async () => { throw new Error('Prior personal transcript must remain unread') } },
      decisionClient: { judge: async () => { throw new Error('Paid judge must remain unused') } },
      modelClient: { embed: async () => { throw new Error('Paid embeddings must remain unused') } } } as never,
    candidateExtractor: async () => { throw new Error('Paid extraction must remain unused') },
  }, payload)
  assert.equal(queried.length, 1)
  assert.equal((queried[0] as { where: { threadId: string } }).where.threadId, payload.source.threadId)
})

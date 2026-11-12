import assert from 'node:assert/strict'
import test from 'node:test'

import type { LedgerAttribution } from '@nessie/runtime'
import {
  MemoryConsolidationInferenceOriginSchema,
  MemoryConsolidationSourceSchema,
} from '@nessie/schemas'
import { Pool } from 'pg'

import {
  consolidateRunMemories,
  loadThreadTail,
  selectConsolidationCandidates,
  type ConsolidationRunContext,
  type ConsolidationThreadMessage,
} from '../src/consolidate.js'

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
const PA_SYSTEM_PROJECT_ID = '00000000-0000-4000-8000-00000000000a'
const PA_SYSTEM_TEAM_ID = '00000000-0000-4000-8000-00000000000b'
const OTHER_MESSAGE_ID = '00000000-0000-4000-8000-000000000015'
const DELETED_MESSAGE_ID = '00000000-0000-4000-8000-000000000016'
const OTHER_THREAD_ID = '00000000-0000-4000-8000-000000000017'
const OTHER_THREAD_REPLY_ID = '00000000-0000-4000-8000-000000000018'
/** The team whose channel root holds the assistant's home (`Project.teamId`). */
const HOME_TEAM_ID = '00000000-0000-4000-8000-00000000000f'
const SYSTEM_AGENT_ID = '09a86284-7325-5194-8163-0b5d813407f6'
const SYSTEM_RUN_ID = 'e59b3d88-7a3e-512a-a1a3-cc1680abe674'

const createPoolStub = (
  handler: (
    sql: string,
    params: unknown[] | undefined,
  ) => QueryResult | Promise<QueryResult>,
): Pool => {
  const query = async (sql: string, params?: unknown[]) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [] }
    }
    if (sql.includes('pg_advisory_xact_lock') || sql.includes('consolidation_write_keys')) return { rows: [] }
    if (sql.includes("metadata->>'memory_source_forgotten'")) return { rows: [] }
    if (sql.includes('FROM tool_calls') || sql.includes('FROM thought_recalls r JOIN thoughts')) return { rows: [] }
    return handler(sql, params)
  }
  return {
    query,
    connect: async () => ({ query, release: () => undefined }),
  } as unknown as Pool
}

const origin = MemoryConsolidationInferenceOriginSchema.parse({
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
  correlationId: 'launch-correlation',
  systemComponent: 'memory-consolidation',
  toolCallId: `memory-consolidation:${SOURCE_RUN_ID}:capture`,
})

const source = MemoryConsolidationSourceSchema.parse({
  agentId: PA_AGENT_ID,
  organizationId: ORGANIZATION_ID,
  userId: USER_ID,
  teamId: LAUNCH_TEAM_ID,
  projectId: PROJECT_ID,
  channelId: CHANNEL_ID,
  threadId: THREAD_ID,
  taskId: TASK_ID,
})

const runContext: ConsolidationRunContext = {
  run_id: SOURCE_RUN_ID,
  agent_id: PA_AGENT_ID,
  agent_kind: 'personal_assistant',
  channel_id: CHANNEL_ID,
  channel_visibility: 'public',
  finished_at: '2026-05-31T10:00:00.000Z',
  organization_id: ORGANIZATION_ID,
  owning_team_id: HOME_TEAM_ID,
  project_id: PA_SYSTEM_PROJECT_ID,
  run_status: 'completed',
  task_purpose: 'Plan the beta rollout constraints.',
  task_status: 'done',
  task_title: 'Beta rollout',
  task_project_id: null,
  team_id: PA_SYSTEM_TEAM_ID,
  thread_id: THREAD_ID,
  trigger_message_id: '00000000-0000-4000-8000-00000000000c',
}

const messages: ConsolidationThreadMessage[] = [
  {
    agent_id: null,
    content: 'We must keep the beta invite-only because support capacity is limited.',
    created_at: '2026-05-31T09:58:00.000Z',
    id: '00000000-0000-4000-8000-00000000000c',
    role: 'user',
    user_id: '00000000-0000-4000-8000-00000000000d',
  },
  {
    agent_id: runContext.agent_id,
    client_message_id: `run-reply:${SOURCE_RUN_ID}`,
    content: 'Plan agreed. The beta will ship Friday and remain invite-only.',
    created_at: '2026-05-31T10:00:00.000Z',
    id: '00000000-0000-4000-8000-00000000000e',
    role: 'assistant',
    user_id: null,
  },
]

test('selectConsolidationCandidates emits bounded typed episodic and semantic memories', () => {
  const candidates = selectConsolidationCandidates(runContext, messages, [{
    about: 'support capacity',
    agentDocument: null,
    cardSlot: null,
    classification: null,
    content: 'Support capacity is limited.',
    importance: 0.78,
    kind: 'decision',
    memoryCategory: 'reason',
    privateConversationSources: [],
    sourceMessageIds: [messages[0]!.id],
    subject: null,
  }])

  assert.equal(candidates[0]?.memoryType, 'episodic')
  assert.ok(candidates.some((candidate) => candidate.memoryType === 'semantic'))
  assert.ok(candidates.length <= 5)
  assert.ok(
    candidates.some((candidate) => candidate.memoryCategory === 'reason'),
  )
})

test('a quiet run does not claim an earlier thread answer as its own outcome', () => {
  const priorRunMessages = messages.map((message) => ({
    ...message,
    client_message_id: message.role === 'assistant' ? 'run-reply:prior-run' : null,
  }))
  const candidates = selectConsolidationCandidates({
    ...runContext,
    trigger_message_id: null,
  }, priorRunMessages, [])

  assert.equal(candidates.length, 0)
})

test('an episode cites this run’s trigger and committed reply, not adjacent turns', () => {
  const nextTrigger = {
    ...messages[0]!,
    content: 'Actually, launch the beta next Monday.',
    id: '00000000-0000-4000-8000-000000000010',
  }
  const otherAgentReply = {
    ...messages[1]!,
    agent_id: '00000000-0000-4000-8000-000000000011',
    client_message_id: null,
    content: 'Friday is still the plan.',
    id: '00000000-0000-4000-8000-000000000012',
  }
  const ownReply = {
    ...messages[1]!,
    content: 'Updated plan: launch Monday.',
    id: '00000000-0000-4000-8000-000000000013',
  }
  const candidates = selectConsolidationCandidates(
    { ...runContext, trigger_message_id: nextTrigger.id },
    [messages[0]!, { ...messages[1]!, client_message_id: 'run-reply:prior-run' },
      nextTrigger, otherAgentReply, ownReply],
    [],
  )

  assert.equal(candidates.length, 1)
  assert.deepEqual(candidates[0]?.sourceMessageIds, [nextTrigger.id, ownReply.id])
  assert.match(candidates[0]?.content ?? '', /^Agent reply \(unverified\): Updated plan: launch Monday/)
  assert.match(candidates[0]?.content ?? '', /User requested: Actually, launch the beta next Monday/)
  assert.doesNotMatch(candidates[0]?.content ?? '', /Friday/)
})

test('a completed lookup keeps its qualified miss ahead of a long request in bounded recall', () => {
  const trigger = { ...messages[0]!, content: 'Find the Plover Glen readiness document. '.repeat(30) }
  const reply = { ...messages[1]!, content: 'I could not find it in the sources searched; please provide a link.' }
  const episode = selectConsolidationCandidates(
    { ...runContext, trigger_message_id: trigger.id }, [trigger, reply], [],
  )[0]!
  assert.match(episode.content.slice(0, 220), /^Agent reply \(unverified\): I could not find/)
  assert.deepEqual(episode.sourceMessageIds, [trigger.id, reply.id])
})

test('a reply key alone cannot attribute another agent’s message to this run', () => {
  const forged = { ...messages[1]!, agent_id: '00000000-0000-4000-8000-000000000011' }
  assert.deepEqual(selectConsolidationCandidates(runContext, [messages[0]!, forged], []), [])
})

test('a PA presence episode accepts its run-bound owner-authored reply', () => {
  const ownerReply = {
    ...messages[1]!,
    agent_id: null,
    metadata: { delegatedFromRunId: SOURCE_RUN_ID },
    role: 'user',
    user_id: USER_ID,
  }
  const candidates = selectConsolidationCandidates(runContext, [messages[0]!, ownerReply], [])
  assert.deepEqual(candidates[0]?.sourceMessageIds, [messages[0]!.id, ownerReply.id])
})

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('consolidation reads the exact committed reply after the run cutoff, excluding later and deleted turns', async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
  try {
    await pool.query(`CREATE TEMP TABLE messages (
      id uuid PRIMARY KEY, thread_id uuid NOT NULL, role text NOT NULL,
      content text NOT NULL, user_id uuid, agent_id uuid, on_behalf_of_user_id uuid,
      client_message_id text, metadata jsonb, created_at timestamptz NOT NULL,
      deleted_at timestamptz)`)
    await pool.query('CREATE TEMP TABLE message_basis_scopes (message_id uuid NOT NULL)')
    const fillerRows = Array.from({ length: 14 }, (_, index) => ({
      id: `00000000-0000-4000-8000-0000000000${String(index + 20).padStart(2, '0')}`,
      key: null,
      content: `Earlier context ${index + 1}`,
      at: `2026-05-31T09:59:${String(index + 1).padStart(2, '0')}.000Z`,
      deleted: null,
    }))
    const rows: Array<{
      id: string; key: string | null; content: string; at: string
      deleted: string | null; threadId?: string
    }> = [
      { id: messages[0]!.id, key: null, content: 'Earlier request', at: '2026-05-31T09:58:00.000Z', deleted: null },
      { id: messages[1]!.id, key: 'run-reply:prior-run', content: 'Earlier answer', at: '2026-05-31T09:59:00.000Z', deleted: null },
      ...fillerRows,
      { id: '00000000-0000-4000-8000-000000000014', key: `run-reply:${SOURCE_RUN_ID}`,
        content: 'This run’s answer', at: '2026-05-31T10:00:01.000Z', deleted: null },
      { id: OTHER_MESSAGE_ID, key: null, content: 'Later unrelated answer',
        at: '2026-05-31T10:00:02.000Z', deleted: null },
      { id: OTHER_THREAD_REPLY_ID, key: `run-reply:${SOURCE_RUN_ID}`,
        content: 'Another thread’s answer', at: '2026-05-31T10:00:04.000Z',
        deleted: null, threadId: OTHER_THREAD_ID },
      { id: DELETED_MESSAGE_ID, key: null, content: 'Deleted correction',
        at: '2026-05-31T09:59:30.000Z', deleted: '2026-05-31T10:00:03.000Z' },
    ]
    for (const row of rows) {
      await pool.query(`INSERT INTO messages
        (id, thread_id, role, content, agent_id, user_id, client_message_id, created_at, deleted_at)
        VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid, $6::uuid, $7, $8::timestamptz, $9::timestamptz)`,
      [row.id, row.threadId ?? THREAD_ID, row.id === messages[0]!.id ? 'user' : 'assistant', row.content,
        row.id === messages[0]!.id ? null : PA_AGENT_ID,
        row.id === messages[0]!.id ? USER_ID : null, row.key, row.at, row.deleted])
    }
    const tail = await loadThreadTail(runContext, 12, { pool })
    assert.equal(tail.length, 12)
    assert.ok(tail.some((message) => message.id === messages[0]!.id))
    assert.ok(tail.some((message) => message.content === 'This run’s answer'))
    assert.ok(!tail.some((message) => [OTHER_MESSAGE_ID, DELETED_MESSAGE_ID, OTHER_THREAD_REPLY_ID]
      .includes(message.id)))
    assert.deepEqual(selectConsolidationCandidates(runContext, tail, [])[0]?.sourceMessageIds,
      [messages[0]!.id, '00000000-0000-4000-8000-000000000014'])

    await pool.query('INSERT INTO message_basis_scopes (message_id) VALUES ($1::uuid)',
      ['00000000-0000-4000-8000-000000000014'])
    const restrictedTail = await loadThreadTail(runContext, 12, { pool })
    assert.ok(!restrictedTail.some((message) => message.content === 'This run’s answer'))
    assert.deepEqual(selectConsolidationCandidates(runContext, restrictedTail, []), [])
  } finally {
    await pool.end()
  }
})

test('captures in the PA channel, stamped with the home’s team, while billing the immutable launch origin', async () => {
  const insertedParams: unknown[][] = []
  const modelUsage: LedgerAttribution[] = []
  let inserted = 0
  const pool = createPoolStub((sql, params) => {
    if (sql.includes('FROM runs AS r')) {
      return { rows: [runContext as unknown as Record<string, unknown>] }
    }

    if (sql.includes('FROM messages')) {
      return {
        rows: [...messages] as unknown as Record<string, unknown>[],
      }
    }

    if (sql.includes('SELECT id, metadata FROM thoughts')) {
      return { rows: [] }
    }

    // The repeat check: nothing held yet.
    if (sql.includes('embedding <=>')) {
      return { rows: [] }
    }

    if (sql.includes('INSERT INTO thoughts')) {
      inserted += 1
      insertedParams.push(params ?? [])
      return {
        rows: [
          {
            created_at: '2026-05-31T10:01:00.000Z',
            id: `99999999-9999-4999-8999-99999999999${inserted}`,
          },
        ],
      }
    }

    if (sql.includes('INSERT INTO thought_audit_logs')) {
      return { rowCount: 1, rows: [] }
    }

    throw new Error(`Unexpected query: ${sql}`)
  })

  const result = await consolidateRunMemories(
    {
      origin,
      runId: SOURCE_RUN_ID,
      source,
      taskId: TASK_ID,
      threadTailLimit: 8,
    },
    {
      extractCandidates: async () => ({
        candidates: [{
          content: 'The beta remains invite-only.',
          importance: 0.8,
          memoryCategory: 'constraint',
          sourceMessageIds: [messages[1]!.id],
        }],
      }),
      modelClient: {
        chatJson: async (_messages, options) => {
          assert.ok(options?.usage)
          modelUsage.push(options.usage)
          return { hasReasoning: false, type: 'decision' }
        },
        embed: async (_text, options) => {
          assert.ok(options?.usage)
          modelUsage.push(options.usage)
          return [0.1, 0.2, 0.3]
        },
      },
      pool,
    },
  )

  assert.equal(result.skippedReason, undefined)
  assert.equal(result.captured.length, result.candidateCount)
  assert.ok(insertedParams.some((params) => params[20] === 'episodic'))
  assert.ok(insertedParams.some((params) => params[20] === 'semantic'))
  assert.ok(insertedParams.every((params) => params[6] === runContext.channel_id))
  assert.ok(insertedParams.every((params) => params[8] === PA_SYSTEM_PROJECT_ID))
  // The memory is the team's whose channel root holds the home — never the
  // home's hidden system team, which no real team recalls from.
  assert.ok(insertedParams.every((params) => params[9] === HOME_TEAM_ID))
  assert.ok(
    insertedParams.every((params) =>
      String(params[16]).includes('post_run_consolidation'),
    ),
  )
  assert.ok(modelUsage.length > 0)
  for (const usage of modelUsage) {
    assert.deepEqual(usage, origin)
  }
  assert.ok(modelUsage.every((usage) => usage.organizationId === ORGANIZATION_ID))
  assert.ok(modelUsage.every((usage) => usage.teamId === LAUNCH_TEAM_ID))
  assert.ok(modelUsage.every((usage) => usage.teamId !== PA_SYSTEM_TEAM_ID))
  assert.ok(modelUsage.every((usage) => usage.userId === USER_ID))
  assert.ok(modelUsage.every((usage) => usage.agentId === SYSTEM_AGENT_ID))
  assert.ok(modelUsage.every((usage) => usage.runId === SYSTEM_RUN_ID))
  assert.ok(modelUsage.every((usage) => usage.agentKind === 'system'))
  assert.ok(modelUsage.every((usage) => usage.toolCallId === origin.toolCallId))
})

test('organization mismatch skips before message or model access', async () => {
  let messageQueries = 0
  let modelCalls = 0
  const pool = createPoolStub((sql) => {
    if (sql.includes('FROM runs AS r')) {
      return {
        rows: [{
          ...runContext,
          organization_id: '00000000-0000-4000-8000-00000000000f',
        }],
      }
    }
    messageQueries += 1
    return { rows: [] }
  })

  const result = await consolidateRunMemories(
    {
      origin,
      runId: SOURCE_RUN_ID,
      source,
      taskId: TASK_ID,
    },
    {
      extractCandidates: async () => {
        modelCalls += 1
        return { candidates: [] }
      },
      modelClient: {
        chatJson: async () => {
          modelCalls += 1
          return {}
        },
        embed: async () => {
          modelCalls += 1
          return []
        },
      },
      pool,
    },
  )

  assert.equal(result.skippedReason, 'source_organization_mismatch')
  assert.equal(messageQueries, 0)
  assert.equal(modelCalls, 0)
})

test('source locator mismatches skip before message or model access', async () => {
  const cases: Array<{
    expected: string
    run: ConsolidationRunContext
  }> = [
    {
      expected: 'source_agent_mismatch',
      run: {
        ...runContext,
        agent_id: '00000000-0000-4000-8000-00000000000f',
      },
    },
    {
      expected: 'source_thread_mismatch',
      run: {
        ...runContext,
        thread_id: '00000000-0000-4000-8000-00000000000f',
      },
    },
    {
      expected: 'source_channel_mismatch',
      run: {
        ...runContext,
        channel_id: '00000000-0000-4000-8000-00000000000f',
      },
    },
    {
      expected: 'source_project_mismatch',
      run: {
        ...runContext,
        task_project_id: '00000000-0000-4000-8000-00000000000f',
      },
    },
  ]

  for (const mismatch of cases) {
    let laterQueries = 0
    let modelCalls = 0
    const pool = createPoolStub((sql) => {
      if (sql.includes('FROM runs AS r')) {
        return {
          rows: [mismatch.run as unknown as Record<string, unknown>],
        }
      }
      laterQueries += 1
      return { rows: [] }
    })

    const result = await consolidateRunMemories(
      {
        origin,
        runId: SOURCE_RUN_ID,
        source,
        taskId: TASK_ID,
      },
      {
        extractCandidates: async () => {
          modelCalls += 1
          return { candidates: [] }
        },
        modelClient: {
          chatJson: async () => {
            modelCalls += 1
            return {}
          },
          embed: async () => {
            modelCalls += 1
            return []
          },
        },
        pool,
      },
    )

    assert.equal(result.skippedReason, mismatch.expected)
    assert.equal(laterQueries, 0)
    assert.equal(modelCalls, 0)
  }
})

test('extraction failure propagates without changing the completed source run', async () => {
  let runWrites = 0
  const pool = createPoolStub((sql) => {
    if (sql.includes('FROM runs AS r')) {
      return { rows: [runContext as unknown as Record<string, unknown>] }
    }
    if (sql.includes('FROM messages')) {
      return { rows: [...messages].reverse() as unknown as Record<string, unknown>[] }
    }
    if (sql.includes('FROM message_disclosure_sources')) return { rows: [] }
    if (sql.includes('UPDATE runs')) {
      runWrites += 1
      return { rows: [] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })

  await assert.rejects(
    consolidateRunMemories(
      { origin, runId: SOURCE_RUN_ID, source, taskId: TASK_ID },
      {
        extractCandidates: async () => { throw new Error('provider unavailable') },
        modelClient: {
          chatJson: async () => ({}),
          embed: async () => [],
        },
        pool,
      },
    ),
    /provider unavailable/,
  )
  assert.equal(runWrites, 0)
})

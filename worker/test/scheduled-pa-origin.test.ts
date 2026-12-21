import assert from 'node:assert/strict'
import test from 'node:test'

import type { Prisma, PrismaClient } from '@prisma/client'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'

import { queueTriggerRun } from '../src/control/trigger-run.js'
import { buildRunMemoryConsolidationJobPayload } from '../src/run/memory-consolidation.js'
import { runScheduleTaskTool } from '../src/run/schedule-tools.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'

const ORGANIZATION_ID = '10000000-0000-4000-8000-000000000001'
const PROJECT_ID = '10000000-0000-4000-8000-000000000002'
const TEAM_ID = '10000000-0000-4000-8000-000000000003'
const CHANNEL_ID = '10000000-0000-4000-8000-000000000004'
const THREAD_ID = '10000000-0000-4000-8000-000000000005'
const USER_ID = '10000000-0000-4000-8000-000000000006'
const PA_AGENT_ID = '10000000-0000-4000-8000-000000000007'
const TRIGGER_ID = '10000000-0000-4000-8000-000000000008'
const DELIVERY_ID = '10000000-0000-4000-8000-000000000009'
const MESSAGE_ID = '10000000-0000-4000-8000-00000000000a'
const RUN_ID = '10000000-0000-4000-8000-00000000000b'
const TASK_ID = '10000000-0000-4000-8000-00000000000c'
const LAUNCH_REVISION = '00000000000000000000'

const createSchedule = async (): Promise<Record<string, unknown>> => {
  let saved: { config: Record<string, unknown> } | null = null
  const tx = {
    agentTrigger: {
      count: async () => 0,
      create: async (args: { data: { config: Record<string, unknown> } }) => {
        saved = args.data
        return { id: TRIGGER_ID }
      },
      // The row just written, read back to place its conversation.
      findUnique: async () => ({ ...saved, id: TRIGGER_ID, reportThreadId: null }),
    },
    // An ordinary room, not the agent's DM: the schedule reports at its target.
    channel: { findFirst: async () => ({ id: CHANNEL_ID, organizationId: ORGANIZATION_ID, projectId: PROJECT_ID,
      dmKey: null, systemChannelType: null, members: [], agentBindings: [] }) },
    thread: { findUnique: async () => ({ channelId: CHANNEL_ID }) },
    // The trigger row's lock while its conversation is placed.
    $queryRaw: async () => [],
  }
  const prisma = { ...tx, $transaction: async <T>(work: (client: typeof tx) => Promise<T>) => work(tx) }
  const context = {
    agentId: PA_AGENT_ID,
    agentKind: 'personal_assistant',
    actorContext: {
      actor: { actorId: PA_AGENT_ID, actorType: 'agent', roles: ['system'] },
      actionContext: {
        agentId: PA_AGENT_ID,
        channelId: CHANNEL_ID,
        effectiveUserId: USER_ID,
        requestId: 'interactive-request',
        taskId: TASK_ID,
        threadId: THREAD_ID,
      },
      tenant: {
        organizationId: ORGANIZATION_ID,
        projectId: PROJECT_ID,
        teamId: TEAM_ID,
      },
    },
    channel: { id: CHANNEL_ID, organizationId: ORGANIZATION_ID },
    prisma,
    realtimeTransport: {},
    run: { id: RUN_ID, messageId: MESSAGE_ID, threadId: THREAD_ID },
  } as unknown as BuiltinToolRuntimeContext

  await runScheduleTaskTool(context, {
    instructions: 'Prepare the recurring research brief',
    schedule: { every_minutes: 60, kind: 'interval' },
  })
  const written = saved as { config: Record<string, unknown> } | null
  assert.ok(written)
  return written.config
}

type TriggerPrismaHarness = {
  failedDeliveries: Array<Record<string, unknown>>
  organizationMemberQueries: Array<Record<string, unknown>>
  queuePayloads: unknown[]
  teamQueries: Array<Record<string, unknown>>
  transactionCount: number
  triggerUpdates: Array<Record<string, unknown>>
  saveConfig: (config: Record<string, unknown>) => void
  prisma: PrismaClient
}

const createTriggerHarness = (
  teamScopeValid = true,
  organizationMemberActive = true,
  // Users explicitly present in the target channel roster at fire time.
  channelMembers: string[] = [USER_ID],
  channelVisibility: 'private' | 'public' = 'private',
  agentBound = true,
): TriggerPrismaHarness => {
  const failedDeliveries: Array<Record<string, unknown>> = []
  const organizationMemberQueries: Array<Record<string, unknown>> = []
  const queuePayloads: unknown[] = []
  const triggerUpdates: Array<Record<string, unknown>> = []
  const teamQueries: Array<Record<string, unknown>> = []
  let transactionCount = 0
  let authorizationOrigin: unknown = null
  let savedConfig: Record<string, unknown> | undefined
  let deliveredTriggerId: string | undefined
  let createdRun: Prisma.RunUncheckedCreateInput | undefined
  let admittedRunId: string | undefined

  const recordFailedDelivery = async ({ data }: { data: Record<string, unknown> }) => {
    assert.equal(data.status, 'failed')
    failedDeliveries.push(data)
    return {}
  }
  const tx = {
    channel: { findFirst: async () => ({ projectId: PROJECT_ID, teamId: TEAM_ID, systemChannelType: null }) },
    project: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        teamScopeValid && where.id === PROJECT_ID ? { teamId: TEAM_ID, teams: [] } : null,
    },
    agentTicketWork: { findMany: async () => [] },
    executorStandingPolicy: { findMany: async () => [] },
    agentTriggerDelivery: {
      create: async (args: { data: { triggerId: string; status?: string } }) => {
        if (args.data.status === 'failed') return recordFailedDelivery(args)
        deliveredTriggerId = args.data.triggerId
        return { id: DELIVERY_ID }
      },
      update: async () => ({}),
    },
    message: {
      create: async () => ({ id: MESSAGE_ID }),
    },
    run: {
      create: async ({ data }: { data: Prisma.RunUncheckedCreateInput }) => {
        createdRun = data
        return { id: RUN_ID }
      },
      // The per-(agent, thread) slot claim: no active run, so the fire claims.
      findFirst: async () => null,
    },
    runThreadPendingMessage: {
      // Redelivery dedupe: no pending marker for this message.
      findFirst: async () => null,
      create: async () => ({}),
    },
    task: {
      create: async () => ({ id: TASK_ID }),
    },
    agentTrigger: {
      update: async () => ({}),
    },
    // The classified health write is ONE conditional statement — its WHERE
    // clause decides whether this failure is new — so it cannot go through the
    // Prisma model API. Capture its bound values in the order the SQL binds
    // them: detail, reason, status.
    $queryRaw: async (
      query: { strings?: string[]; values?: unknown[] } | TemplateStringsArray, ...parameters: unknown[]
    ) => {
      if ('raw' in query) {
        if (query.join('').includes('FROM agent_triggers')) {
          assert.match(query.join(''), /SELECT id FROM agent_triggers WHERE id = ::uuid FOR NO KEY UPDATE/)
          assert.deepEqual(parameters, [TRIGGER_ID])
          return [{ id: TRIGGER_ID }]
        }
        assert.match(query.join(''), /SELECT id FROM agents WHERE id = ::uuid AND deleted_at IS NULL FOR SHARE/)
        assert.deepEqual(parameters, [PA_AGENT_ID])
        return [{ id: PA_AGENT_ID }]
      }
      const sql = query.strings?.join('') ?? ''
      const values = query.values ?? []
      if (sql.includes('AS "taskSetParentCurrent"')) {
        const [runId, agentId, threadId] = values.slice(-3)
        const allowed = runId === RUN_ID && createdRun?.agentId === agentId && createdRun?.threadId === threadId
          && deliveredTriggerId === TRIGGER_ID && createdRun?.triggerId === deliveredTriggerId
          && createdRun?.triggerDeliveryId === DELIVERY_ID
        admittedRunId = allowed ? RUN_ID : undefined
        return [{ allowed, taskSetParentCurrent: true }]
      }
      if (sql.includes('INSERT INTO independent_run_admission_receipts')) {
        return admittedRunId && values.includes(admittedRunId) ? [{ run_id: admittedRunId }] : []
      }
      if (sql.includes('FROM agent_triggers') && sql.includes('launch_revision') && !sql.includes('config IS NOT DISTINCT')) {
        return values[0] === TRIGGER_ID && values[1] === LAUNCH_REVISION ? [{ id: TRIGGER_ID }] : []
      }
      if (sql.includes('SELECT id FROM agent_triggers')) {
        const [id, revision, type, agentId, channelId, threadId, config] = values
        return id === TRIGGER_ID && revision === LAUNCH_REVISION && type === 'interval' && agentId === PA_AGENT_ID
          && channelId === CHANNEL_ID && threadId === THREAD_ID && config === JSON.stringify(savedConfig)
          ? [{ id: TRIGGER_ID }] : []
      }
      if (sql.includes('FROM threads t')) {
        const [agentId, threadId, channelId, organizationId] = values
        return agentId === PA_AGENT_ID && threadId === THREAD_ID
          && channelId === CHANNEL_ID && organizationId === ORGANIZATION_ID
          ? [{ id: CHANNEL_ID, hosted: false }] : []
      }
      if (sql.includes('FROM agent_bindings')) {
        return agentBound && values[0] === PA_AGENT_ID && values[1] === CHANNEL_ID ? [{ id: 'binding' }] : []
      }
      if (sql.includes('FROM channel_members')) {
        return values[1] === CHANNEL_ID && channelMembers.includes(String(values[0])) ? [{ id: 'channel-member' }] : []
      }
      if (sql.includes('FROM organization_members')) {
        return organizationMemberActive && teamScopeValid && values[0] === ORGANIZATION_ID
          && values[1] === USER_ID && values[2] === TEAM_ID ? [{ id: 'organization-member' }] : []
      }
      if (sql.includes('SELECT r.authorization_origin')) {
        return [{ authorization_origin: authorizationOrigin, external_org_id: null,
          organization_id: ORGANIZATION_ID, team_id: TEAM_ID, project_id: PROJECT_ID,
          agent_id: PA_AGENT_ID, thread_id: THREAD_ID }]
      }
      if (sql.includes('default_run_credit_cap')) return [{ default_run_credit_cap: null }]
      assert.match(sql, /UPDATE "agent_triggers"/)
      const [healthDetail, healthReason, status] = values
      triggerUpdates.push({ healthDetail, healthReason, status })
      return [{ healthRevision: 1 }]
    },
    $executeRaw: async (query: { strings?: string[]; values?: unknown[] }) => {
      if (query.strings?.join('').includes('SET authorization_origin')) {
        const encoded = query.values?.find((value): value is string =>
          typeof value === 'string' && value.includes('"captured-authority"'))
        authorizationOrigin = encoded ? JSON.parse(encoded) : null
        return 1
      }
      // The thread-run claim's advisory lock is not a queue enqueue.
      if (query.strings?.some((sql) => sql.includes('pg_advisory_xact_lock'))) {
        return 0
      }
      const encoded = query.values?.find(
        (value): value is string =>
          typeof value === 'string' && value.includes('"actorContext"'),
      )
      if (encoded) {
        const payload = JSON.parse(encoded)
        assert.equal(payload.runId, admittedRunId)
        queuePayloads.push(payload)
      }
      return 1
    },
  }
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    agentBinding: {
      findFirst: async () => agentBound ? { id: 'binding' } : null,
    },
    agentTriggerDelivery: {
      findFirst: async () => null,
      create: recordFailedDelivery,
      updateMany: async () => ({ count: 1 }),
    },
    agentTrigger: {
      update: async (args: { data: Record<string, unknown> }) => {
        triggerUpdates.push(args.data)
        return {}
      },
    },
    organizationMember: {
      findFirst: async (args: { where: Record<string, unknown> }) => {
        organizationMemberQueries.push(args.where)
        return organizationMemberActive ? { id: 'organization-member' } : null
      },
    },
    team: {
      findFirst: async (args: { where: Record<string, unknown> }) => {
        teamQueries.push(args.where)
        return teamScopeValid ? { id: TEAM_ID } : null
      },
    },
    project: { findFirst: async () => teamScopeValid ? { id: PROJECT_ID } : null },
    thread: {
      findUnique: async () => ({
        channelId: CHANNEL_ID,
        channel: {
          deletedAt: null,
          organizationId: ORGANIZATION_ID,
          systemChannelType: null,
          type: 'standard',
          visibility: channelVisibility,
        },
      }),
    },
    // Unattended scheduled authority requires explicit roster membership even
    // in a public channel. Manual public-channel access remains unchanged.
    channelMember: {
      findFirst: async (args: { where: { userId: string } }) =>
        channelMembers.includes(args.where.userId) ? { userId: args.where.userId } : null,
    },
    $transaction: async (callback: (client: typeof tx) => Promise<void>) => {
      transactionCount += 1
      return callback(tx)
    },
  }

  return {
    failedDeliveries,
    get transactionCount() {
      return transactionCount
    },
    organizationMemberQueries,
    queuePayloads,
    teamQueries,
    triggerUpdates,
    saveConfig: (config) => { savedConfig = config },
    prisma: prisma as unknown as PrismaClient,
  }
}

const fireSchedule = async (
  harness: TriggerPrismaHarness,
  config: Record<string, unknown>,
  agent: {
    agentKind: 'personal_assistant' | 'shared'
    organizationId: string | null
    projectId: string | null
    teamId: string | null
  } = {
    agentKind: 'personal_assistant',
    organizationId: null,
    projectId: null,
    teamId: null,
  },
): Promise<void> => {
  harness.saveConfig(config)
  await queueTriggerRun(harness.prisma, {
    admissionPolicy: 'scheduled_fail_closed',
    dedupeKey: 'scheduled:one',
    payload: { scheduledFor: '2026-07-19T10:00:00.000Z' },
    source: 'scheduler',
    trigger: {
      agent,
      agentId: PA_AGENT_ID,
      config,
      id: TRIGGER_ID,
      launchRevision: LAUNCH_REVISION,
      reportThreadId: null,
      targetChannelId: CHANNEL_ID,
      targetThreadId: THREAD_ID,
      type: 'interval',
    },
  })
}

test('schedule_task to PA firing preserves exact launch scope through memory', async () => {
  const config = await createSchedule()
  assert.deepEqual(config['launchOrigin'], {
    organizationId: ORGANIZATION_ID,
    projectId: PROJECT_ID,
    teamId: TEAM_ID,
    userId: USER_ID,
  })

  const harness = createTriggerHarness()
  await fireSchedule(harness, config)

  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 1)
  const runPayload = RunExecuteJobPayloadSchema.parse(harness.queuePayloads[0])
  assert.equal(runPayload.actorContext.actionContext.effectiveUserId, USER_ID)
  assert.deepEqual(runPayload.actorContext.tenant, {
    organizationId: ORGANIZATION_ID,
    projectId: PROJECT_ID,
    teamId: TEAM_ID,
  })
  const memoryPayload = buildRunMemoryConsolidationJobPayload(runPayload)
  assert.equal(memoryPayload.origin.organizationId, ORGANIZATION_ID)
  assert.equal(memoryPayload.origin.projectId, PROJECT_ID)
  assert.equal(memoryPayload.origin.teamId, TEAM_ID)
  assert.equal(memoryPayload.origin.userId, USER_ID)
  assert.deepEqual(harness.teamQueries[0]?.['members'], {
    some: { userId: USER_ID },
  })
})

test('legacy user-owned PA schedule fails closed before run enqueue', async () => {
  const config = await createSchedule()
  delete config['launchOrigin']
  const harness = createTriggerHarness()

  await assert.rejects(
    fireSchedule(harness, config),
    /Repair the saved launch configuration before resuming this schedule/,
  )
  // One transaction, and it is the health transition — which commits its own
  // alert enqueue atomically, so a crash cannot leave a dead schedule with no
  // alert. `queuePayloads` below is what proves no RUN was dispatched.
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 0)
  assert.equal(harness.failedDeliveries.length, 1)
  assert.match(
    String(harness.failedDeliveries[0]?.['errorMessage']),
    /Repair the saved launch configuration before resuming this schedule/,
  )
  assert.equal(harness.triggerUpdates.length, 1)
  assert.equal(harness.triggerUpdates[0]?.['status'], 'error')
  assert.equal(harness.triggerUpdates[0]?.['healthReason'], 'launch_origin_invalid')
})

test('saved team outside the organization fails before run enqueue', async () => {
  const config = await createSchedule()
  const harness = createTriggerHarness(false)

  await assert.rejects(fireSchedule(harness, config), /does not belong/)
  // One transaction, and it is the health transition — which commits its own
  // alert enqueue atomically, so a crash cannot leave a dead schedule with no
  // alert. `queuePayloads` below is what proves no RUN was dispatched.
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 0)
  assert.equal(harness.triggerUpdates.length, 1)
  assert.equal(harness.triggerUpdates[0]?.['status'], 'error')
  assert.equal(harness.triggerUpdates[0]?.['healthReason'], 'team_unreachable')
})

test('revoked team member fails before a scheduled PA run is enqueued', async () => {
  const config = await createSchedule()
  const harness = createTriggerHarness(false)

  await assert.rejects(fireSchedule(harness, config), /no longer a member/)
  assert.deepEqual(harness.teamQueries[0]?.['members'], { some: { userId: USER_ID } })
  // One transaction, and it is the health transition — which commits its own
  // alert enqueue atomically, so a crash cannot leave a dead schedule with no
  // alert. `queuePayloads` below is what proves no RUN was dispatched.
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 0)
  assert.equal(harness.triggerUpdates.length, 1)
  assert.equal(harness.triggerUpdates[0]?.['status'], 'error')
  assert.equal(harness.triggerUpdates[0]?.['healthReason'], 'team_unreachable')
})

test('a PA schedule stops firing once its owner loses the private channel', async () => {
  // The PA reaches exactly what its owner reaches. A schedule created while the
  // owner was a member must not keep firing — and loading that channel's
  // conversation — after the owner is removed from it.
  const config = await createSchedule()
  const harness = createTriggerHarness(true, true, [])

  await assert.rejects(fireSchedule(harness, config), /no longer a member/)
  // One transaction, and it is the health transition — which commits its own
  // alert enqueue atomically, so a crash cannot leave a dead schedule with no
  // alert. `queuePayloads` below is what proves no RUN was dispatched.
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 0)
  assert.equal(harness.triggerUpdates.length, 1)
  assert.equal(harness.triggerUpdates[0]?.['status'], 'error')
  assert.equal(harness.triggerUpdates[0]?.['healthReason'], 'channel_access_lost')
})

test('a user-owned schedule stops once its user leaves a public channel', async () => {
  // Public visibility remains sufficient for an interactive visit, but it is
  // not durable authority for an unattended schedule. Removing the saved human
  // from the roster is the explicit stop signal the product promises.
  const config = await createSchedule()
  const harness = createTriggerHarness(true, true, [], 'public')

  await assert.rejects(fireSchedule(harness, config), /no longer a member/)
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 0)
  assert.equal(harness.failedDeliveries[0]?.['nextRetryAt'], null)
  assert.equal(harness.triggerUpdates[0]?.['status'], 'error')
  assert.equal(harness.triggerUpdates[0]?.['healthReason'], 'channel_access_lost')
})

test('a scheduled shared agent fails closed after it is removed from the channel', async () => {
  const harness = createTriggerHarness(true, true, [USER_ID], 'public', false)

  await assert.rejects(
    fireSchedule(
      harness,
      { createdViaTool: true, interval_minutes: 60 },
      {
        agentKind: 'shared',
        organizationId: ORGANIZATION_ID,
        projectId: PROJECT_ID,
        teamId: TEAM_ID,
      },
    ),
    /agent is no longer in the target channel/,
  )
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 0)
  assert.equal(harness.failedDeliveries[0]?.['nextRetryAt'], null)
  assert.equal(harness.triggerUpdates[0]?.['status'], 'error')
  assert.equal(harness.triggerUpdates[0]?.['healthReason'], 'agent_channel_access_lost')
})

test('deactivated organization member fails before run enqueue', async () => {
  const config = await createSchedule()
  const harness = createTriggerHarness(true, false)

  await assert.rejects(
    fireSchedule(harness, config),
    /no longer an active member of its saved organization/,
  )
  assert.deepEqual(harness.organizationMemberQueries, [{
    deactivatedAt: null,
    organizationId: ORGANIZATION_ID,
    userId: USER_ID,
  }])
  assert.deepEqual(harness.teamQueries[0]?.['members'], { some: { userId: USER_ID } })
  // One transaction, and it is the health transition — which commits its own
  // alert enqueue atomically, so a crash cannot leave a dead schedule with no
  // alert. `queuePayloads` below is what proves no RUN was dispatched.
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 0)
  assert.equal(harness.failedDeliveries.length, 1)
  assert.equal(harness.failedDeliveries[0]?.['status'], 'failed')
  assert.match(
    String(harness.failedDeliveries[0]?.['errorMessage']),
    /no longer an active member of its saved organization/,
  )
  assert.equal(harness.triggerUpdates.length, 1)
  // `error`, not `needs_reauthorization`: a deactivated member cannot repair
  // this by proving who they are, so offering Reauthorize would be a dead end.
  assert.equal(harness.triggerUpdates[0]?.['status'], 'error')
  assert.equal(harness.triggerUpdates[0]?.['healthReason'], 'member_inactive')
})

test('legacy REST schedule without an origin fails before run enqueue', async () => {
  const harness = createTriggerHarness()
  await assert.rejects(
    fireSchedule(
      harness,
      { interval_minutes: 60 },
      {
        agentKind: 'shared',
        organizationId: ORGANIZATION_ID,
        projectId: PROJECT_ID,
        teamId: TEAM_ID,
      },
    ),
    /legacy user-facing schedule[\s\S]*Repair the saved launch configuration/,
  )
  // One transaction, and it is the health transition — which commits its own
  // alert enqueue atomically, so a crash cannot leave a dead schedule with no
  // alert. `queuePayloads` below is what proves no RUN was dispatched.
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 0)
  // A legacy schedule carries no identity to refresh, so it is `error` (fix the
  // configuration) rather than `needs_reauthorization` (prove who you are).
  assert.equal(harness.triggerUpdates.length, 1)
  assert.equal(harness.triggerUpdates[0]?.['status'], 'error')
  assert.equal(harness.triggerUpdates[0]?.['healthReason'], 'launch_origin_invalid')
})

test('trusted autonomous schedule_task marker retains agent scope', async () => {
  const harness = createTriggerHarness()
  await fireSchedule(
    harness,
    { createdViaTool: true, interval_minutes: 60 },
    {
      agentKind: 'shared',
      organizationId: ORGANIZATION_ID,
      projectId: PROJECT_ID,
      teamId: TEAM_ID,
    },
  )

  const payload = RunExecuteJobPayloadSchema.parse(harness.queuePayloads[0])
  assert.equal(payload.actorContext.actionContext.effectiveUserId, undefined)
  assert.equal(harness.organizationMemberQueries.length, 0)
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 1)
  assert.deepEqual(payload.actorContext.tenant, {
    organizationId: ORGANIZATION_ID,
    projectId: PROJECT_ID,
    teamId: TEAM_ID,
  })
})

test('malformed launch identity cannot fall back to autonomous scope', async () => {
  const harness = createTriggerHarness()
  await assert.rejects(
    fireSchedule(
      harness,
      {
        createdViaTool: true,
        interval_minutes: 60,
        launchOrigin: { teamId: TEAM_ID },
      },
      {
        agentKind: 'shared',
        organizationId: ORGANIZATION_ID,
        projectId: PROJECT_ID,
        teamId: TEAM_ID,
      },
    ),
    /launch origin is missing or malformed/,
  )
  // One transaction, and it is the health transition — which commits its own
  // alert enqueue atomically, so a crash cannot leave a dead schedule with no
  // alert. `queuePayloads` below is what proves no RUN was dispatched.
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 0)
})

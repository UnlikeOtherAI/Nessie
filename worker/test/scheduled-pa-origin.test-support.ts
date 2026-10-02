import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'

import { queueTriggerRun } from '../src/control/trigger-run.js'
import { runScheduleTaskTool } from '../src/run/schedule-tools.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'
import {
  createOriginalAuthorityFixture,
  installOriginalAuthorityEnvironment,
} from '../src/run/original-authority.test-support.js'

installOriginalAuthorityEnvironment()

export const ORGANIZATION_ID = '10000000-0000-4000-8000-000000000001'
export const PROJECT_ID = '10000000-0000-4000-8000-000000000002'
export const TEAM_ID = '10000000-0000-4000-8000-000000000003'
export const CHANNEL_ID = '10000000-0000-4000-8000-000000000004'
export const THREAD_ID = '10000000-0000-4000-8000-000000000005'
export const USER_ID = '10000000-0000-4000-8000-000000000006'
export const PA_AGENT_ID = '10000000-0000-4000-8000-000000000007'
export const TRIGGER_ID = '10000000-0000-4000-8000-000000000008'
export const DELIVERY_ID = '10000000-0000-4000-8000-000000000009'
export const MESSAGE_ID = '10000000-0000-4000-8000-00000000000a'
export const RUN_ID = '10000000-0000-4000-8000-00000000000b'
export const TASK_ID = '10000000-0000-4000-8000-00000000000c'

export const createSchedule = async (): Promise<Record<string, unknown>> => {
  let savedConfig: Record<string, unknown> | null = null
  const prisma = {
    agentTrigger: {
      count: async () => 0,
      create: async (args: { data: { config: Record<string, unknown> } }) => {
        savedConfig = args.data.config
        return { id: TRIGGER_ID }
      },
    },
  }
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
  assert.ok(savedConfig)
  return savedConfig
}

type TriggerPrismaHarness = {
  failedDeliveries: Array<Record<string, unknown>>
  channelMemberQueries: Array<Record<string, unknown>>
  queuePayloads: unknown[]
  teamQueries: Array<Record<string, unknown>>
  transactionCount: number
  triggerUpdates: Array<Record<string, unknown>>
  prisma: PrismaClient
}

type TriggerHarnessOptions = {
  teamScopeValid?: boolean
  projectScopeValid?: boolean
  channelMembers?: string[]
  channelVisibility?: 'private' | 'public'
  agentBound?: boolean
}

export const createTriggerHarness = (
  options: TriggerHarnessOptions = {},
): TriggerPrismaHarness => {
  const teamScopeValid = options.teamScopeValid ?? true
  const projectScopeValid = options.projectScopeValid ?? true
  // Users explicitly present in the target channel roster at fire time.
  const channelMembers = options.channelMembers ?? [USER_ID]
  const channelVisibility = options.channelVisibility ?? 'private'
  const agentBound = options.agentBound ?? true
  const failedDeliveries: Array<Record<string, unknown>> = []
  const channelMemberQueries: Array<Record<string, unknown>> = []
  const queuePayloads: unknown[] = []
  const triggerUpdates: Array<Record<string, unknown>> = []
  const teamQueries: Array<Record<string, unknown>> = []
  let transactionCount = 0

  const tx = {
    agentTriggerDelivery: {
      create: async () => ({ id: DELIVERY_ID }),
      update: async () => ({}),
    },
    message: {
      create: async () => ({ id: MESSAGE_ID }),
    },
    run: {
      create: async () => ({ id: RUN_ID }),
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
    $queryRaw: async (query: { values?: unknown[] }) => {
      const [healthDetail, healthReason, status] = query.values ?? []
      triggerUpdates.push({ healthDetail, healthReason, status })
      return [{ healthRevision: 1 }]
    },
    $executeRaw: async (query: { strings?: string[]; values?: unknown[] }) => {
      // The thread-run claim's advisory lock is not a queue enqueue.
      if (query.strings?.some((sql) => sql.includes('pg_advisory_xact_lock'))) {
        return 0
      }
      const encoded = query.values?.find(
        (value): value is string =>
          typeof value === 'string' && value.includes('"actorContext"'),
      )
      if (encoded) queuePayloads.push(JSON.parse(encoded))
      return 1
    },
  }
  const prisma = {
    agentBinding: {
      findFirst: async () => agentBound ? { id: 'binding' } : null,
    },
    agentTriggerDelivery: {
      findFirst: async () => null,
      create: async (args: { data: Record<string, unknown> }) => {
        failedDeliveries.push(args.data)
        return {}
      },
      updateMany: async () => ({ count: 1 }),
    },
    agentTrigger: {
      update: async (args: { data: Record<string, unknown> }) => {
        triggerUpdates.push(args.data)
        return {}
      },
    },
    project: {
      findFirst: async (args: { where: Record<string, unknown> }) => {
        const where = args.where
        return projectScopeValid && where['id'] === PROJECT_ID
          && where['organizationId'] === ORGANIZATION_ID
          && where['teamId'] === TEAM_ID
          ? { id: PROJECT_ID }
          : null
      },
    },
    team: {
      findFirst: async (args: { where: Record<string, unknown> }) => {
        teamQueries.push(args.where)
        return teamScopeValid ? { id: TEAM_ID } : null
      },
    },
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
      findFirst: async (args: { where: Record<string, unknown> }) => {
        channelMemberQueries.push(args.where)
        const userId = args.where['userId']
        return typeof userId === 'string' && channelMembers.includes(userId) ? { userId } : null
      },
    },
    $transaction: async (callback: (client: typeof tx) => Promise<void>) => {
      transactionCount += 1
      return callback(tx)
    },
  }

  return {
    failedDeliveries,
    channelMemberQueries,
    get transactionCount() {
      return transactionCount
    },
    queuePayloads,
    teamQueries,
    triggerUpdates,
    prisma: prisma as unknown as PrismaClient,
  }
}

export const fireSchedule = async (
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
  sourceRevocation?: 'issuer' | 'uoa-team',
): Promise<void> => {
  const launchOrigin = config['launchOrigin'] as Record<string, unknown> | undefined
  const userId = typeof launchOrigin?.['userId'] === 'string' ? launchOrigin['userId'] : undefined
  const organizationId = typeof launchOrigin?.['organizationId'] === 'string'
    ? launchOrigin['organizationId']
    : agent.organizationId ?? ORGANIZATION_ID
  const teamId = typeof launchOrigin?.['teamId'] === 'string'
    ? launchOrigin['teamId']
    : agent.teamId ?? TEAM_ID
  const authority = await createOriginalAuthorityFixture({
    localOrganizationRole: 'member',
    localTeamRole: 'member',
    organizationId,
    principalId: userId ?? PA_AGENT_ID,
    principalKind: userId ? 'user' : 'agent',
    teamId,
  }, sourceRevocation === 'uoa-team' ? {
    organizationId: 'uoa-org-1',
    subject: 'uoa-subject-1',
    teamId: 'uoa-team-1',
    tokenVersion: 3,
  } : undefined)
  if (sourceRevocation === 'issuer') authority.revokeAuthority()
  if (sourceRevocation === 'uoa-team') authority.revokeUoaMembership()
  return authority.run(() => queueTriggerRun(harness.prisma, {
    admissionPolicy: 'scheduled_fail_closed',
    dedupeKey: 'scheduled:one',
    payload: { scheduledFor: '2026-07-19T10:00:00.000Z' },
    source: 'scheduler',
    trigger: {
      agent,
      agentId: PA_AGENT_ID,
      config,
      id: TRIGGER_ID,
      targetChannelId: CHANNEL_ID,
      targetThreadId: THREAD_ID,
      type: 'interval',
    },
  }))
}

import { AsyncLocalStorage } from 'node:async_hooks'
import { mock } from 'node:test'

import { PrismaClient } from '@prisma/client'
import { requireAdmittedTeamScope, type AdmittedTeamScope } from '@nessie/db'
import { assertCurrentTeamNotificationRecipient, currentTeamAuthority } from '@nessie/runtime'
import { PushDispatchJobPayloadSchema, RunExecuteJobPayloadSchema,
  WorkflowRunFailureDispatchJobPayloadSchema, type AuthorizedActionContext,
  type PushDispatchJobPayload, type RunExecuteJobPayload,
  type WorkflowRunFailureDispatchJobPayload } from '@nessie/schemas'
import { z } from 'zod'

import { captureWorkerClaimGuard } from '../../src/authority/claim-context.js'
import { hasOriginalBudgetAlertDispatchFixture,
  readBudgetAlertDispatchUnitSql } from '../../test/helpers/budget-alert-dispatch-fixture.js'

type ParentFixture = Readonly<{
  payload: RunExecuteJobPayload
  authorizerUserId: string | null
  executorToken: string
  principalUserId: string | null
  triggerId: string | null
  agent: Readonly<Record<string, unknown>>
  channel: Readonly<Record<string, unknown>>
  project: Readonly<Record<string, unknown>>
  taskProjectId: string | null
  channelMemberUserIds: readonly string[]
  projectMemberUserIds: readonly string[]
  boundAgentIds: readonly string[]
  ancestors: readonly Readonly<Record<string, unknown>>[]
}>

const activeFixture = new AsyncLocalStorage<ParentFixture>()
export type PushNotificationFixture = Readonly<{
  payload: PushDispatchJobPayload
  organizationId: string
  teamId: string
  authorUserId: string
  recipientUserIds: readonly string[]
  unreadMessageCount: number
  unreadAttentionCount: number
}>
const activePushNotification = new AsyncLocalStorage<PushNotificationFixture>()
export type WorkflowFailureNotificationFixture = Readonly<{
  authorUserId: string
  claimId: string
  claimFence: string
  organizationId: string
  payload: WorkflowRunFailureDispatchJobPayload
  topic: 'workflow.run.failure-dispatch'
  teamId: string
}>
const activeWorkflowFailureNotification = new AsyncLocalStorage<WorkflowFailureNotificationFixture>()

export const originalWorkflowFailureNotificationFixture = (
  input: WorkflowFailureNotificationFixture,
): WorkflowFailureNotificationFixture => Object.freeze({
  ...input,
  payload: WorkflowRunFailureDispatchJobPayloadSchema.strict().parse(input.payload),
})

export const withOriginalWorkflowFailureNotificationFixture = <T>(
  fixture: WorkflowFailureNotificationFixture,
  body: () => Promise<T>,
): Promise<T> => activeWorkflowFailureNotification.run(fixture, body)

const requirePushNotification = (recipient = false): { fixture: PushNotificationFixture; scope: AdmittedTeamScope } => {
  const fixture = activePushNotification.getStore()
  if (!fixture) throw new Error('An explicit original push-dispatch source fixture is required.')
  captureWorkerClaimGuard()()
  const scope = requireAdmittedTeamScope()
  const authority = currentTeamAuthority()
  if (!authority || authority.scope !== scope || scope.organizationId !== fixture.organizationId
    || scope.teamId !== fixture.teamId) {
    throw new Error('The push source does not match the current admitted worker claim.')
  }
  if (recipient) {
    assertCurrentTeamNotificationRecipient()
    if (scope.principalKind !== 'user' || !fixture.recipientUserIds.includes(scope.principalId)) {
      throw new Error('The badge read has no declared registered recipient.')
    }
  } else if (scope.principalKind !== 'user' || scope.principalId !== fixture.authorUserId
    || scope.authorityKind !== 'job_claim') {
    throw new Error('Push source capture requires its original author job claim.')
  }
  return { fixture, scope }
}

const requirePushWorkerTransaction = (): { fixture: PushNotificationFixture; scope: AdmittedTeamScope } => {
  const fixture = activePushNotification.getStore()
  if (!fixture) throw new Error('An explicit original push-dispatch source fixture is required.')
  captureWorkerClaimGuard()()
  const scope = requireAdmittedTeamScope()
  if (scope.organizationId !== fixture.organizationId || scope.teamId !== fixture.teamId) {
    throw new Error('Push transaction framing requires the original admitted organization and team.')
  }
  return { fixture, scope }
}

const requireWorkflowFailureNotification = (): WorkflowFailureNotificationFixture => {
  const fixture = activeWorkflowFailureNotification.getStore()
  if (!fixture) throw new Error('An explicit original workflow-failure queue source is required.')
  captureWorkerClaimGuard()()
  const scope = requireAdmittedTeamScope()
  const authority = currentTeamAuthority()
  if (!authority || authority.scope !== scope || scope.authorityKind !== 'job_claim'
    || scope.principalKind !== 'user' || scope.principalId !== fixture.authorUserId
    || scope.authorityRef !== fixture.claimId || scope.authorityFence !== fixture.claimFence
    || scope.organizationId !== fixture.organizationId || scope.teamId !== fixture.teamId
    || fixture.topic !== 'workflow.run.failure-dispatch'
    || fixture.payload.organizationId !== fixture.organizationId) {
    throw new Error('The workflow-failure source does not match the original admitted job claim.')
  }
  return fixture
}

const requireFixture = (): { fixture: ParentFixture; scope: AdmittedTeamScope } => {
  const fixture = activeFixture.getStore()
  if (!fixture) throw new Error('An explicit original execution source fixture is required.')
  captureWorkerClaimGuard()()
  const scope = requireAdmittedTeamScope()
  const authority = currentTeamAuthority()
  let admittedOriginal = authority?.scope === scope
    && scope.organizationId === fixture.payload.actorContext.tenant.organizationId
    && scope.teamId === fixture.channel.teamId
    && ((scope.principalKind === 'user' && scope.principalId === fixture.authorizerUserId)
      || (scope.principalKind === 'agent' && scope.principalId === fixture.payload.agentId))
  if (!admittedOriginal) {
    try {
      assertCurrentTeamNotificationRecipient()
      admittedOriginal = Boolean(authority && authority.scope === scope
        && scope.organizationId === fixture.payload.actorContext.tenant.organizationId
        && scope.teamId === fixture.channel.teamId && scope.principalKind === 'user')
    } catch { admittedOriginal = false }
  }
  if (!authority || authority.scope !== scope || !admittedOriginal) {
    throw new Error('The simulated original execution does not match the live admitted worker claim.')
  }
  return { fixture, scope }
}

const matches = (actual: Record<string, unknown>, expected: Record<string, unknown>): boolean =>
  Object.entries(expected).every(([key, value]) => actual[key] === value)

const fakeDelegate = (fixture: ParentFixture, scope: AdmittedTeamScope) => {
  const inScope = (where: Record<string, unknown>): boolean =>
    where.organizationId === scope.organizationId && where.teamId === scope.teamId
  const agents = [fixture.agent, ...fixture.ancestors]
  return {
    queueJob: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        requireFixture()
        const lock = where.lockedUntil as { gt?: unknown } | undefined
        const receiptMatches = matches(where, {
          claimReceiptId: scope.authorityRef, claimFence: scope.authorityFence,
          status: 'processing', topic: 'run.execute',
        })
        if (!inScope(where) || !receiptMatches || !(lock?.gt instanceof Date)) {
          if (inScope(where)) throw new Error(`Undeclared queue receipt selector: receipt=${receiptMatches}, lockDate=${lock?.gt instanceof Date}`)
          return null
        }
        return { payload: fixture.payload, authorizerUserId: fixture.authorizerUserId }
      },
    },
    run: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        requireFixture()
        if (!inScope(where) || !matches(where, { id: fixture.payload.runId,
          agentId: fixture.payload.agentId, threadId: fixture.payload.threadId,
          status: 'running', cancelRequestedAt: null })) return null
        return { executorToken: fixture.executorToken, principalUserId: fixture.principalUserId,
          triggerId: fixture.triggerId, agent: fixture.agent,
          thread: { id: fixture.payload.threadId, channel: fixture.channel } }
      },
    },
    task: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        requireFixture()
        if (!inScope(where) || !matches(where, { id: fixture.payload.taskId, runId: fixture.payload.runId,
          agentId: fixture.payload.agentId })) return null
        return { id: fixture.payload.taskId, projectId: fixture.taskProjectId }
      },
    },
    agent: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        requireFixture()
        if (!inScope(where)) return null
        return agents.find((agent) => agent.id === where.id) ?? null
      },
    },
    agentBinding: {
      count: async ({ where }: { where: { agentId: string; channelId: string } }) => {
        requireFixture()
        return where.channelId === fixture.channel.id && fixture.boundAgentIds.includes(where.agentId) ? 1 : 0
      },
    },
    userAlert: {
      count: async ({ where }: { where: { organizationId: string; teamId?: string; userId?: string } }) => {
        requireFixture()
        if (where.organizationId !== scope.organizationId || where.teamId !== scope.teamId
          || where.userId !== scope.principalId) {
          throw new Error('Undeclared recipient alert selector.')
        }
        return 0
      },
    },
  }
}

/**
 * Replaces only Prisma's transaction transport for unit tests. Admission,
 * worker-claim, scope-refresh and original execution validation stay real;
 * fixed source rows are returned only for exact scoped selectors. Native RLS
 * and queue-lineage proof remains in the protected PostgreSQL suites.
 */
export const installOriginalMcpExecutionPrismaTransport = (): void => {
  const prototype = PrismaClient.prototype as unknown as Record<string, (...args: unknown[]) => unknown>
  mock.method(prototype, '$queryRawUnsafe', async function (sql: unknown) {
    if (typeof sql === 'string') {
      const budgetAlertResult = readBudgetAlertDispatchUnitSql(sql)
      if (budgetAlertResult) return budgetAlertResult
    }
    if (activeWorkflowFailureNotification.getStore() && typeof sql === 'string') {
      requireWorkflowFailureNotification()
      const scope = requireAdmittedTeamScope()
      if (sql.includes('capture_original_notification_execution_origin')) return [{ captured: true }]
      if (sql.includes('security.check_serving_role') || sql.includes('security.check_runtime_catalogue')) {
        return [{ safe: true }]
      }
      if (sql.includes('current_database()')) {
        return [{ database: 'unit-fixture', database_oid: '1', backend_pid: '2', full_xid: '3' }]
      }
      if (sql.includes('set_config(')) return []
      if (sql.includes('security.verified_scope()') || sql.includes('security.require_team_scope()')) {
        if (currentTeamAuthority()?.scope !== scope) {
          throw new Error('The simulated workflow-failure SQL scope differs from its original claim.')
        }
        return sql.includes('verified_scope') ? [{ valid: true }] : []
      }
      throw new Error(`Undeclared workflow-failure unit SQL: ${sql}`)
    }
    if (activePushNotification.getStore() && typeof sql === 'string') {
      if (sql.includes('capture_original_notification_execution_origin')) {
        requirePushNotification()
        return [{ captured: true }]
      }
      if (sql.includes('COUNT(m.id) AS unread_count')) {
        requirePushNotification(true)
        return [{ unread_count: BigInt(activePushNotification.getStore()?.unreadMessageCount ?? 0) }]
      }
      const { scope } = requirePushWorkerTransaction()
      if (sql.includes('security.check_serving_role') || sql.includes('security.check_runtime_catalogue')) {
        return [{ safe: true }]
      }
      if (sql.includes('current_database()')) {
        return [{ database: 'unit-fixture', database_oid: '1', backend_pid: '2', full_xid: '3' }]
      }
      if (sql.includes('set_config(')) return []
      if (sql.includes('security.verified_scope()') || sql.includes('security.require_team_scope()')) {
        const admitted = requireAdmittedTeamScope()
        if (admitted !== scope) {
          throw new Error('The simulated transaction scope differs from the original push claim.')
        }
        return sql.includes('verified_scope') ? [{ valid: true }] : []
      }
      throw new Error(`Undeclared push-dispatch unit SQL: ${sql}`)
    }
    const { scope } = requireFixture()
    if (typeof sql !== 'string') throw new Error('Unexpected unit SQL shape.')
    if (sql.includes('security.check_serving_role') || sql.includes('security.check_runtime_catalogue')) {
      return [{ safe: true }]
    }
    if (sql.includes('current_database()')) {
      return [{ database: 'unit-fixture', database_oid: '1', backend_pid: '2', full_xid: '3' }]
    }
    if (sql.includes('set_config(')) return []
    if (sql.includes('security.verified_scope()') || sql.includes('security.require_team_scope()')) {
      const admitted = requireAdmittedTeamScope()
      if (admitted !== scope || currentTeamAuthority()?.scope !== admitted) {
        throw new Error('The simulated transaction scope differs from the original admission.')
      }
      return sql.includes('verified_scope') ? [{ valid: true }] : []
    }
    throw new Error(`Undeclared original-execution unit SQL: ${sql}`)
  })
  mock.method(prototype, '$queryRaw', async function (query: unknown) {
    const sql = Array.isArray(query) ? query.join('?')
      : typeof query === 'object' && query !== null && 'sql' in query
        ? String((query as { sql: unknown }).sql) : ''
    const budgetAlertResult = readBudgetAlertDispatchUnitSql(sql)
    if (budgetAlertResult) return budgetAlertResult
    if (activeWorkflowFailureNotification.getStore()) {
      requireWorkflowFailureNotification()
      const scope = requireAdmittedTeamScope()
      if (sql.includes('capture_original_notification_execution_origin')) return [{ captured: true }]
      if (sql.includes('security.check_serving_role') || sql.includes('security.check_runtime_catalogue')) {
        return [{ safe: true }]
      }
      if (sql.includes('current_database()')) {
        return [{ database: 'unit-fixture', database_oid: '1', backend_pid: '2', full_xid: '3' }]
      }
      if (sql.includes('set_config(')) return []
      if (sql.includes('security.verified_scope()') || sql.includes('security.require_team_scope()')) {
        if (currentTeamAuthority()?.scope !== scope) {
          throw new Error('The simulated workflow-failure SQL scope differs from its original claim.')
        }
        return sql.includes('verified_scope') ? [{ valid: true }] : []
      }
      throw new Error(`Undeclared workflow-failure unit SQL: ${sql}`)
    }
    if (sql.includes('capture_original_notification_execution_origin')) {
      requirePushNotification()
      return [{ captured: true }]
    }
    if (activePushNotification.getStore() && sql.includes('COUNT(m.id) AS unread_count')) {
      requirePushNotification(true)
      return [{ unread_count: BigInt(activePushNotification.getStore()?.unreadMessageCount ?? 0) }]
    }
    if (activePushNotification.getStore()) {
      const { scope } = requirePushWorkerTransaction()
      if (sql.includes('security.check_serving_role') || sql.includes('security.check_runtime_catalogue')) {
        return [{ safe: true }]
      }
      if (sql.includes('current_database()')) {
        return [{ database: 'unit-fixture', database_oid: '1', backend_pid: '2', full_xid: '3' }]
      }
      if (sql.includes('set_config(')) return []
      if (sql.includes('security.verified_scope()') || sql.includes('security.require_team_scope()')) {
        const admitted = requireAdmittedTeamScope()
        if (admitted !== scope) {
          throw new Error('The simulated transaction scope differs from the original push claim.')
        }
        return sql.includes('verified_scope') ? [{ valid: true }] : []
      }
      throw new Error(`Undeclared push-dispatch unit SQL: ${sql}`)
    }
    requireFixture()
    if (sql.includes('capture_original_notification_execution_origin')) return [{ captured: true }]
    if (sql.includes('COUNT(m.id) AS unread_count')) return [{ unread_count: 0n }]
    throw new Error(`Undeclared original-execution unit SQL: ${sql}`)
  })
  mock.method(prototype, '$transaction', async function (callback: unknown) {
    if (hasOriginalBudgetAlertDispatchFixture()) {
      if (typeof callback !== 'function') throw new Error('Unexpected budget-alert transaction mode.')
      const tx = Object.create(PrismaClient.prototype) as object
      return (callback as (tx: unknown) => Promise<unknown>)(tx)
    }
    if (activeWorkflowFailureNotification.getStore()) {
      requireWorkflowFailureNotification()
      if (typeof callback !== 'function') throw new Error('Unexpected workflow-failure unit transaction mode.')
      const tx = Object.create(PrismaClient.prototype) as object
      return (callback as (tx: unknown) => Promise<unknown>)(tx)
    }
    if (activePushNotification.getStore()) {
      if (typeof callback !== 'function') throw new Error('Unexpected push badge transaction mode.')
      const tx = Object.assign(Object.create(PrismaClient.prototype) as object, {
        userAlert: { count: async ({ where }: {
          where: { organizationId?: string; teamId?: string; userId?: string }
        }) => {
          const { scope } = requirePushNotification(true)
          if (where.organizationId !== scope.organizationId || where.teamId !== scope.teamId
            || where.userId !== scope.principalId) throw new Error('Undeclared push badge alert selector.')
          const pushFixture = activePushNotification.getStore()
          return pushFixture?.unreadAttentionCount ?? 0
        } },
      })
      return (callback as (tx: unknown) => Promise<unknown>)(tx)
    }
    const { fixture, scope } = requireFixture()
    if (typeof callback !== 'function') throw new Error('Unexpected unit transaction mode.')
    const tx = Object.assign(Object.create(PrismaClient.prototype) as object, fakeDelegate(fixture, scope))
    return (callback as (tx: unknown) => Promise<unknown>)(tx)
  })
}

export const withOriginalMcpExecutionFixture = <T>(fixture: ParentFixture, body: () => Promise<T>): Promise<T> =>
  activeFixture.run(fixture, body)

export const originalPushNotificationFixture = (input: {
  payload: PushDispatchJobPayload
  teamId: string
  authorUserId: string
  recipientUserIds: readonly string[]
  unreadMessageCount?: number
  unreadAttentionCount?: number
}): PushNotificationFixture => {
  const payload = PushDispatchJobPayloadSchema.parse(input.payload)
  if (payload.authorUserId && payload.authorUserId !== input.authorUserId) {
    throw new Error('Push source author differs from the queued author.')
  }
  if (!payload.authorUserId && !payload.recipientUserIds?.includes(input.authorUserId)) {
    throw new Error('Push source author must match the explicitly addressed requester.')
  }
  if (!z.string().uuid().safeParse(input.teamId).success) throw new Error('Push source requires its original Team.')
  return Object.freeze({ payload, organizationId: payload.organizationId, teamId: input.teamId,
    authorUserId: input.authorUserId, recipientUserIds: Object.freeze([...input.recipientUserIds]),
    unreadMessageCount: input.unreadMessageCount ?? 0, unreadAttentionCount: input.unreadAttentionCount ?? 0 })
}

export const withOriginalPushNotificationFixture = <T>(
  fixture: PushNotificationFixture,
  body: () => Promise<T>,
): Promise<T> => {
  return activePushNotification.run(fixture, body)
}

export type OriginalMcpExecutionFixture = ParentFixture

export const originalMcpExecutionFixture = (input: {
  actorContext: AuthorizedActionContext
  agentId: string
  channelId: string
  runId: string
  taskId: string
  threadId: string
  projectId: string
  channelType?: string
  systemChannelType?: string | null
  channelVisibility?: string
  projectVisibility?: string
  channelMemberUserIds?: readonly string[]
  projectMemberUserIds?: readonly string[]
  agentVisibility?: string
  agentParentAgentId?: string | null
  ancestors?: readonly Readonly<Record<string, unknown>>[]
}): OriginalMcpExecutionFixture => {
  const { organizationId, teamId } = input.actorContext.tenant
  if (!teamId) throw new Error('The original execution fixture requires its source Team.')
  const actor = input.actorContext.actor
  const userId = input.actorContext.actionContext?.effectiveUserId
    ?? (actor.actorType === 'user' ? actor.actorId : null)
  const project = Object.freeze({ id: input.projectId, organizationId, teamId, deletedAt: null,
    visibility: input.projectVisibility ?? 'public', members: (input.projectMemberUserIds ?? []).map((userId) => ({ id: userId })) })
  const channel = Object.freeze({ id: input.channelId, organizationId, teamId, deletedAt: null, archivedAt: null,
    type: input.channelType ?? 'standard', systemChannelType: input.systemChannelType ?? null,
    visibility: input.channelVisibility ?? 'public', projectId: input.projectId,
    members: (input.channelMemberUserIds ?? []).map((userId) => ({ id: userId })), project })
  const agent = Object.freeze({ id: input.agentId, organizationId, teamId,
    parentAgentId: input.agentParentAgentId ?? null, visibility: input.agentVisibility ?? 'team',
    ownerUserId: userId, deletedAt: null })
  const payload = RunExecuteJobPayloadSchema.strict().parse({ actorContext: input.actorContext,
    agentId: input.agentId, messageId: input.runId, runId: input.runId, taskId: input.taskId,
    threadId: input.threadId })
  return Object.freeze({
    payload,
    authorizerUserId: userId,
    executorToken: `fixture-token:${input.runId}`,
    principalUserId: userId,
    triggerId: null,
    agent,
    channel,
    project,
    taskProjectId: input.projectId,
    channelMemberUserIds: Object.freeze([...(input.channelMemberUserIds ?? [])]),
    projectMemberUserIds: Object.freeze([...(input.projectMemberUserIds ?? [])]),
    boundAgentIds: Object.freeze([input.agentId]),
    ancestors: Object.freeze([...(input.ancestors ?? [])]),
  })
}


import { recordFromRow, type ExecutorRecord } from './executor-inventory-record.js'
export type { ExecutorRecord } from './executor-inventory-record.js'

import type { PrismaClient } from '@prisma/client'
import {
  IMPLEMENTED_EXECUTOR_OPERATION_KEYS,
} from '@nessie/schemas'
import { type ExecutorLocalMcpReport } from '@nessie/schemas'
import { descriptorRevisionViews } from './executor-view-projections.js'
import { readExecutorSessionMetadata } from './executor-session-metadata.js'
import type {
  AuthorizedActionContext,
  ExecutorCodingSessionsFacts,
  ExecutorProfile,
} from '@nessie/schemas'

import {
  canManageExecutor,
  canViewExecutor,
  requireHumanActor,
  resolveExecutorHumanAccess,
  type ExecutorHumanAccess,
} from './executor-access.js'

import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import { currentExecutorAssignmentPeople } from './executor-private-assignment-authority.js'
import type { PreparedExecutorSharingPeople } from './executor-sharing-people.js'


export type ExecutorAccessView = {
  canManage: boolean
  executorId: string
  effectiveAccess: {
    organizationRole: ExecutorHumanAccess['organizationRole']
    privateAssignment: ExecutorHumanAccess['privateAssignment']
    projectRole: ExecutorHumanAccess['projectRole']
  }
  descriptorRevisions?: Array<{
    /**
     * The programs this proposal permits `command.run` to start. Absent when
     * the signed descriptor named none, which is a different fact from a list
     * of none: it permits nothing, and no reader may flatten the two.
     */
    commandAllowlist?: string[]
    localPolicyDigest: string
    /**
     * The local MCP servers this proposal fronts, by name. Absent under the
     * same rule as the programs: naming none fronts none, and the two are not
     * the same fact as a list of none.
     */
    mcpServers?: string[]
    operationKeys: string[]
    profiles: ExecutorProfile[]
    reviewStatus: 'pending_review' | 'active' | 'disabled'
    revision: number
    /** The coding bridge's signed facts, when this proposal offers the bridge. */
    codingSessions?: ExecutorCodingSessionsFacts
  }>
  /**
   * The daemon's last observation of its named MCP servers. Absent means this
   * executor has never reported; an empty array means it reports and names no
   * server.
   */
  localMcp?: ExecutorLocalMcpReport
  localMcpObservedAt?: string
  operationGrants?: Array<{
    agentId: string
    operationKey: string
    state: 'allowed' | 'denied'
    updatedAt: string
  }>
  privateAssignments?: Array<
    | { principalKind: 'user'; role: 'use' | 'admin'; userId: string }
    | { agentId: string; principalKind: 'agent'; role: 'use'; manageDevWork: boolean }
  >
  sessions?: Array<{
    createdAt: string
    id: string
    originChannelId?: string
    profile: ExecutorProfile
    runId?: string
    status: 'pending' | 'active' | 'attention' | 'detached' | 'stopped' | 'failed'
    updatedAt: string
  }>
}

export { createExecutor } from './executor-create.js'
export type { CreateExecutorInput, ExecutorPairingInvitation } from './executor-create.js'

export { listVisibleExecutors } from './executor-index.js'

export const getExecutorForUser = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  executorId: string,
  // Only a pairing attempt's own outcome read looks past removal; every people-facing read hides it.
  options: { includeRemoved?: boolean } = {},
): Promise<{ executor: ExecutorRecord; access: ExecutorHumanAccess } | null> => {
  const userId = requireHumanActor(actorContext)
  if (!userId) return null
  const executor = await prisma.executor.findFirst({
    where: { id: executorId, organizationId: actorContext.tenant.organizationId,
      ...(options.includeRemoved ? {} : { removedAt: null }),
      AND: [await executorInSelectedTeamWhere(prisma, actorContext.tenant)] },
    include: { teamAccess: { select: { everyone: true } }, _count: { select: { projectAccess: true } } },
  })
  if (!executor) return null
  const access = await resolveExecutorHumanAccess(
    prisma,
    actorContext.tenant.organizationId,
    userId,
    executor,
    actorContext,
  )
  if (!canViewExecutor(executor, access)) return null
  return { executor: recordFromRow(executor, userId), access }
}

export const getExecutorForManagement = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  executorId: string,
): Promise<{ executor: ExecutorRecord; access: ExecutorHumanAccess } | null> => {
  const found = await getExecutorForUser(prisma, actorContext, executorId)
  return found && canManageExecutor(
    {
      id: found.executor.id,
      projectId: found.executor.scope.kind === 'project' ? found.executor.scope.projectId : null,
      scopeKind: found.executor.scope.kind,
    },
    found.access,
  )
    ? found
    : null
}

export const getExecutorAccessView = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  executorId: string,
  preparedPeople?: PreparedExecutorSharingPeople,
): Promise<ExecutorAccessView | null> => {
  const found = await getExecutorForUser(prisma, actorContext, executorId)
  if (!found) return null
  const canManage = canManageExecutor(
    {
      id: found.executor.id,
      projectId: found.executor.scope.kind === 'project'
        ? found.executor.scope.projectId
        : null,
      scopeKind: found.executor.scope.kind,
    },
    found.access,
  )
  if (!canManage) {
    return {
      canManage: false,
      executorId: found.executor.id,
      effectiveAccess: found.access,
    }
  }
  const [
    privateAssignments,
    operationGrants,
    descriptorRevisions,
    sessions,
    // Read straight off the row: the projected record deliberately does not
    // carry the heartbeat report, because most readers of an executor have no
    // business with what is installed on somebody's machine.
    localMcpRow,
  ] = await Promise.all([
    found.executor.scope.kind === 'private'
      ? prisma.executorPrivateAssignment.findMany({
          where: { executorId: found.executor.id, principalKind: 'agent' },
          orderBy: [{ principalKind: 'asc' }, { createdAt: 'asc' }],
          select: { agentId: true, principalKind: true, role: true, userId: true },
        })
      : [],
    prisma.executorAgentOperationGrant.findMany({
      where: { executorId: found.executor.id, operationKey: {
        in: [...IMPLEMENTED_EXECUTOR_OPERATION_KEYS, 'dev.manage'] } },
      orderBy: [{ agentId: 'asc' }, { operationKey: 'asc' }],
      select: { agentId: true, operationKey: true, state: true, updatedAt: true },
    }),
    prisma.executorCapabilityRevision.findMany({
      where: { executorId: found.executor.id },
      orderBy: { revision: 'desc' },
      take: 20,
      select: { descriptor: true, localPolicyDigest: true, reviewStatus: true, revision: true },
    }),
    prisma.executorSession.findMany({
      where: { executorId: found.executor.id },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: {
        createdAt: true,
        id: true,
        profile: true,
        runId: true,
        run: {
          select: {
            thread: {
              select: {
                channel: {
                  select: {
                    id: true,
                    members: {
                      where: { userId: actorContext.actor.actorId },
                      select: { id: true },
                      take: 1,
                    },
                    visibility: true,
                  },
                },
              },
            },
          },
        },
        status: true,
        updatedAt: true,
      },
    }),
    prisma.executor.findUnique({
      where: { id: found.executor.id },
      select: { localMcp: true, localMcpObservedAt: true },
    }),
  ])
  const localMcp = await readExecutorSessionMetadata(prisma, actorContext, found.executor.id,
    localMcpRow?.localMcp, localMcpRow?.localMcpObservedAt ?? null)
  const management = new Set(operationGrants.filter(g => g.operationKey === 'dev.manage' && g.state === 'allowed')
    .map(g => g.agentId))
  const humanAssignments = found.executor.scope.kind === 'private'
    && (!actorContext.actionContext.uoaIdentity || preparedPeople)
    ? await currentExecutorAssignmentPeople(prisma, actorContext, found.executor.id, preparedPeople) : []
  return {
    canManage: true,
    executorId: found.executor.id,
    effectiveAccess: found.access,
    ...(found.executor.scope.kind === 'private'
      ? {
          privateAssignments: [...privateAssignments, ...humanAssignments.map(assignment => ({ ...assignment,
            principalKind: 'user' as const, agentId: null }))].map((assignment) => (
            assignment.principalKind === 'user'
              ? {
                  principalKind: 'user' as const,
                  role: assignment.role as 'use' | 'admin',
                  userId: assignment.userId!,
                }
              : {
                  agentId: assignment.agentId!,
                  manageDevWork: management.has(assignment.agentId!),
                  principalKind: 'agent' as const,
                  role: 'use' as const,
                }
          )),
        }
      : {}),
    descriptorRevisions: descriptorRevisionViews(descriptorRevisions),
    // Preserve MCP facts, disclosing session summaries only through their own grants.
    ...localMcp,
    operationGrants: operationGrants.filter(g => g.operationKey !== 'dev.manage').map((grant) => ({
      agentId: grant.agentId,
      operationKey: grant.operationKey,
      state: grant.state,
      updatedAt: grant.updatedAt.toISOString(),
    })),
    sessions: sessions.map((session) => {
      const channel = session.run?.thread.channel
      const canOpenOriginChannel = channel
        && (channel.visibility === 'public' || channel.members.length > 0)
      return {
        createdAt: session.createdAt.toISOString(),
        id: session.id,
        ...(canOpenOriginChannel ? { originChannelId: channel.id } : {}),
        profile: session.profile,
        ...(session.runId ? { runId: session.runId } : {}),
        status: session.status,
        updatedAt: session.updatedAt.toISOString(),
      }
    }),
  }
}

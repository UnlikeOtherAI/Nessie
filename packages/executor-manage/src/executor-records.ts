import { executorHumanOrganizationRole } from './executor-human-authority.js'
import { recordFromRow, type ExecutorRecord } from './executor-inventory-record.js'
export type { ExecutorRecord } from './executor-inventory-record.js'
import { createHash, randomBytes } from 'node:crypto'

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
  isOrganizationManager,
  requireHumanActor,
  resolveExecutorHumanAccess,
  type ExecutorHumanAccess,
} from './executor-access.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'

const PAIRING_TTL_MS = 10 * 60 * 1_000

export type ExecutorPairingInvitation = {
  enrollmentId: string
  challenge: string
  expiresAt: string
}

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
    | { agentId: string; principalKind: 'agent'; role: 'use' }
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

export type CreateExecutorInput = {
  label: string
  scope:
    | { kind: 'private'; organizationId: string }
    | { kind: 'project'; organizationId: string; projectId: string }
    | { kind: 'organization'; organizationId: string }
  privateAssignments?: Array<
    | { principalKind: 'user'; userId: string; role: 'use' | 'admin' }
    | { principalKind: 'agent'; agentId: string; role: 'use' }
  >
}

const challengeVerifier = (challenge: string): string =>
  `sha256:${createHash('sha256').update(challenge).digest('hex')}`

const assertAssignmentShape = (
  actorUserId: string,
  assignments: NonNullable<CreateExecutorInput['privateAssignments']>,
): void => {
  const users = new Set<string>()
  const agents = new Set<string>()
  let actorIsAdmin = false
  for (const assignment of assignments) {
    if (assignment.principalKind === 'user') {
      if (users.has(assignment.userId)) {
        throw new ExecutorError(
          EXECUTOR_ERROR_CODES.SCOPE_INVALID,
          'A user may appear only once in a private executor roster.',
        )
      }
      users.add(assignment.userId)
      actorIsAdmin ||= assignment.userId === actorUserId && assignment.role === 'admin'
    } else {
      if (agents.has(assignment.agentId)) {
        throw new ExecutorError(
          EXECUTOR_ERROR_CODES.SCOPE_INVALID,
          'An agent may appear only once in a private executor roster.',
        )
      }
      agents.add(assignment.agentId)
    }
  }
  if (!actorIsAdmin) {
    throw new ExecutorError(
      EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED,
      'The pairing user must be an initial private executor administrator.',
    )
  }
}

const assertCreateScopeEntitlement = async (
  prisma: PrismaClient | import('@prisma/client').Prisma.TransactionClient,
  actorContext: AuthorizedActionContext,
  input: CreateExecutorInput,
): Promise<string> => {
  const actorUserId = requireHumanActor(actorContext)
  if (!actorUserId || input.scope.organizationId !== actorContext.tenant.organizationId) {
    throw new ExecutorError(
      EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED,
      'A human organization member must create an executor in the active organization.',
    )
  }
  const role = await executorHumanOrganizationRole(prisma, input.scope.organizationId, actorUserId, actorContext)
  if (!role) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED,
      'The pairing user is not an active organization member.')
  }
  if (input.scope.kind === 'private') {
    assertAssignmentShape(actorUserId, input.privateAssignments ?? [])
    return actorUserId
  }
  if (input.scope.kind === 'organization') {
    if (!isOrganizationManager(role)) {
      throw new ExecutorError(
        EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED,
        'Organization executors require organization owner or admin access.',
      )
    }
    return actorUserId
  }

  const [project, projectMembership] = await Promise.all([
    prisma.project.findFirst({
      where: { id: input.scope.projectId, organizationId: input.scope.organizationId },
      select: { id: true },
    }),
    prisma.projectMember.findUnique({
      where: {
        projectId_userId: { projectId: input.scope.projectId, userId: actorUserId },
      },
      select: { role: true },
    }),
  ])
  if (
    !project
    || !(
      isOrganizationManager(role)
      || projectMembership?.role === 'owner'
      || projectMembership?.role === 'admin'
    )
  ) {
    throw new ExecutorError(
      EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED,
      'Project executors require project owner or admin access.',
    )
  }
  return actorUserId
}

export const createExecutor = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: CreateExecutorInput,
  now = new Date(),
): Promise<{ executor: ExecutorRecord; invitation: ExecutorPairingInvitation }> => {
  const actorUserId = await assertCreateScopeEntitlement(prisma, actorContext, input)
  const pairingTeam = actorContext.tenant.teamId ? await prisma.team.findFirst({
    where: { id: actorContext.tenant.teamId, systemManaged: false,
      project: { organizationId: actorContext.tenant.organizationId } },
    select: { id: true, externalTeamId: true },
  }) : null
  const challenge = randomBytes(32).toString('base64url')
  const expiresAt = new Date(now.getTime() + PAIRING_TTL_MS)

  return prisma.$transaction(async (tx) => {
    await assertCreateScopeEntitlement(tx, actorContext, input)
    const executor = await tx.executor.create({
      data: {
        organizationId: input.scope.organizationId,
        projectId: input.scope.kind === 'project' ? input.scope.projectId : null,
        scopeKind: input.scope.kind,
        pairingOwnerUserId: actorUserId,
        ...(actorContext.actionContext.uoaIdentity
          ? { pairingUoaIdentity: actorContext.actionContext.uoaIdentity } : {}),
        pairingTeamId: pairingTeam?.externalTeamId ?? pairingTeam?.id ?? null,
        label: input.label,
      },
    })
    if (input.scope.kind === 'private') {
      await tx.executorPrivateAssignment.createMany({
        data: (input.privateAssignments ?? []).map((assignment) => (
          assignment.principalKind === 'user'
            ? {
                executorId: executor.id,
                principalKind: 'user',
                userId: assignment.userId,
                role: assignment.role,
              }
            : {
                executorId: executor.id,
                principalKind: 'agent',
                agentId: assignment.agentId,
                role: 'use',
              }
        )),
      })
    }
    const enrollment = await tx.executorEnrollment.create({
      data: {
        executorId: executor.id,
        challengeVerifier: challengeVerifier(challenge),
        expiresAt,
      },
    })
    return {
      executor: recordFromRow(executor),
      invitation: {
        enrollmentId: enrollment.id,
        challenge,
        expiresAt: expiresAt.toISOString(),
      },
    }
  })
}

export { listVisibleExecutors } from './executor-index.js'

export const getExecutorForUser = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  executorId: string,
): Promise<{ executor: ExecutorRecord; access: ExecutorHumanAccess } | null> => {
  const userId = requireHumanActor(actorContext)
  if (!userId) return null
  const executor = await prisma.executor.findFirst({
    where: { id: executorId, organizationId: actorContext.tenant.organizationId, removedAt: null,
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
          where: { executorId: found.executor.id },
          orderBy: [{ principalKind: 'asc' }, { createdAt: 'asc' }],
          select: { agentId: true, principalKind: true, role: true, userId: true },
        })
      : [],
    prisma.executorAgentOperationGrant.findMany({
      where: { executorId: found.executor.id, operationKey: { in: [...IMPLEMENTED_EXECUTOR_OPERATION_KEYS] } },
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
  return {
    canManage: true,
    executorId: found.executor.id,
    effectiveAccess: found.access,
    ...(found.executor.scope.kind === 'private'
      ? {
          privateAssignments: privateAssignments.map((assignment) => (
            assignment.principalKind === 'user'
              ? {
                  principalKind: 'user' as const,
                  role: assignment.role as 'use' | 'admin',
                  userId: assignment.userId!,
                }
              : {
                  agentId: assignment.agentId!,
                  principalKind: 'agent' as const,
                  role: 'use' as const,
                }
          )),
        }
      : {}),
    descriptorRevisions: descriptorRevisionViews(descriptorRevisions),
    // Preserve MCP facts, disclosing session summaries only through their own grants.
    ...localMcp,
    operationGrants: operationGrants.map((grant) => ({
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

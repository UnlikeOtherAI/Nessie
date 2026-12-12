import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { EPHEMERAL_TOKEN_KIND } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { executorHumanOrganizationRole } from './executor-human-authority.js'
import { isOrganizationManager, requireHumanActor } from './executor-access.js'
import { recordFromRow, type ExecutorRecord } from './executor-inventory-record.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { executorAssignmentTargetSubject, lockExecutorAssignmentAuthority,
  prepareExecutorAssignmentActor } from './executor-private-assignment-authority.js'
import type { PreparedExecutorSharingPeople } from './executor-sharing-people.js'
import { establishExecutorPrivateSessionOwner } from './executor-private-session-owner.js'

const PAIRING_TTL_MS = 10 * 60 * 1_000

export type ExecutorPairingInvitation = {
  enrollmentId: string
  challenge: string
  expiresAt: string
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
  source: AuthorizedActionContext,
  input: CreateExecutorInput,
  now = new Date(),
  preparedPeople?: PreparedExecutorSharingPeople,
): Promise<{ executor: ExecutorRecord; invitation: ExecutorPairingInvitation }> => {
  const actorContext = await prepareExecutorAssignmentActor(prisma, source)
  const actorUserId = await assertCreateScopeEntitlement(prisma, actorContext, input)
  const challenge = randomBytes(32).toString('base64url')
  const expiresAt = new Date(now.getTime() + PAIRING_TTL_MS)

  return prisma.$transaction(async (tx) => {
    await lockExecutorAssignmentAuthority(tx, actorContext, (input.privateAssignments ?? [])
      .flatMap(assignment => assignment.principalKind === 'user' ? [assignment.userId] : []))
    await assertCreateScopeEntitlement(tx, actorContext, input)
    const pairingTeam = actorContext.tenant.teamId ? await tx.team.findFirst({
      where: { id: actorContext.tenant.teamId, systemManaged: false,
        project: { organizationId: actorContext.tenant.organizationId } },
      select: { id: true, externalTeamId: true },
    }) : null
    const assignments = await Promise.all((input.privateAssignments ?? []).map(async assignment => (
      assignment.principalKind === 'user' ? { ...assignment, userUoaSubject:
        await executorAssignmentTargetSubject(tx, actorContext, assignment.userId, preparedPeople) } : assignment
    )))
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
      await establishExecutorPrivateSessionOwner(tx, actorContext, executor.id)
      await tx.executorPrivateAssignment.createMany({
        data: assignments.map((assignment) => (
          assignment.principalKind === 'user'
            ? {
                executorId: executor.id,
                principalKind: 'user',
                userId: assignment.userId,
                userUoaSubject: assignment.userUoaSubject,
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
    const enrollmentId = randomUUID()
    await tx.ephemeralAuthToken.create({
      data: {
        kind: EPHEMERAL_TOKEN_KIND.EXECUTOR_ENROLLMENT,
        lookupKey: enrollmentId,
        subjectId: executor.id,
        payload: {
          id: enrollmentId,
          executorId: executor.id,
          challengeVerifier: challengeVerifier(challenge),
          pendingPublicKey: null,
          pendingFingerprint: null,
          descriptorDigest: null,
        },
        expiresAt,
      },
    })
    return {
      executor: recordFromRow(executor),
      invitation: {
        enrollmentId,
        challenge,
        expiresAt: expiresAt.toISOString(),
      },
    }
  })
}

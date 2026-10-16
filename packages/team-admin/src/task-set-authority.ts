import type { PrismaClient } from '@prisma/client'
import { resolveDisclosureViewer, resolveLiveEntitlementDecision, viewerSatisfiesBasis,
  type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { TaskSetDisclosureSchema, type AuthorizedActionContext } from '@nessie/schemas'

export class TaskSetError extends Error {
  constructor(readonly code: string, message: string, readonly statusCode = 409,
    readonly retryable = false) {
    super(message)
    this.name = 'TaskSetError'
  }
}

export const taskSetUserId = (actor: AuthorizedActionContext): string => {
  const id = actor.actionContext.effectiveUserId
    ?? (actor.actor.actorType === 'user' ? actor.actor.actorId : null)
  if (!id) throw new TaskSetError('TASK_SET_USER_REQUIRED', 'A task set needs a responsible person.', 403)
  return id
}

export const taskSetIdentityOptions = (actor: AuthorizedActionContext, userId: string) => {
  if (actor.actor.actorType === 'agent') return { allowStoredIdentity: true as const }
  if (actor.actor.actorType === 'user' && actor.actor.actorId === userId
    && actor.actionContext.uoaIdentity) {
    return { uoaIdentity: actor.actionContext.uoaIdentity }
  }
  return {}
}

export const assertTaskSetActor = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, deps: ResolveLiveEntitlementsDeps = {},
) => {
  const userId = taskSetUserId(actor)
  const identityOptions = taskSetIdentityOptions(actor, userId)
  const decision = await resolveLiveEntitlementDecision(prisma, {
    organizationId: actor.tenant.organizationId, userId,
    ...identityOptions,
  }, deps)
  if (decision.status !== 'allowed') {
    if (decision.status === 'unavailable') {
      throw new TaskSetError('TASK_SET_AUTHORITY_UNAVAILABLE',
        'Current team access could not be verified. Try again shortly.', 503, true)
    }
    throw new TaskSetError('TASK_SET_AUTHORIZATION', 'Task-set access needs reauthorization.', 403)
  }
  const teamId = actor.tenant.teamId ?? null
  const organization = await prisma.organization.findUnique({
    where: { id: actor.tenant.organizationId }, select: { externalOrgId: true },
  })
  if (!organization) throw new TaskSetError('TASK_SET_AUTHORIZATION', 'Task-set access needs reauthorization.', 403)
  if (organization.externalOrgId) {
    const team = teamId ? await prisma.team.findFirst({
      where: { id: teamId, project: { organizationId: actor.tenant.organizationId } },
      select: { id: true, externalOrgId: true, externalTeamId: true },
    }) : null
    if (decision.entitlements.kind !== 'uoa' || !teamId || !team
      || team.externalOrgId !== organization.externalOrgId || !team.externalTeamId
      || !decision.entitlements.teamIds.includes(teamId)) {
      throw new TaskSetError('TASK_SET_AUTHORIZATION', 'Task-set access needs reauthorization.', 403)
    }
  } else if (teamId) {
    const [team, membership] = await Promise.all([
      prisma.team.findFirst({ where: { id: teamId, project: { organizationId: actor.tenant.organizationId } },
        select: { id: true, externalOrgId: true, externalTeamId: true } }),
      prisma.teamMember.findUnique({ where: { teamId_userId: { teamId, userId } }, select: { userId: true } }),
    ])
    if (!team || team.externalOrgId !== null || team.externalTeamId !== null || !membership) {
      throw new TaskSetError('TASK_SET_AUTHORIZATION', 'Task-set access needs reauthorization.', 403)
    }
  }
  return { userId, decision, identityOptions }
}

export const assertTaskSetDisclosure = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, value: unknown,
): Promise<void> => {
  const { userId, decision, identityOptions } = await assertTaskSetActor(prisma, actor)
  const disclosure = TaskSetDisclosureSchema.parse(value)
  const viewer = await resolveDisclosureViewer(prisma, actor.tenant.organizationId, userId, {
    allowStoredUoaIdentity: 'allowStoredIdentity' in identityOptions,
    liveEntitlements: decision.entitlements, teamId: actor.tenant.teamId ?? null,
  })
  if (!viewerSatisfiesBasis(disclosure.basisScopes, viewer)
    || disclosure.disclosureSources.some((source) => source.sourceAuthorUserId === null)) {
    throw new TaskSetError('TASK_SET_SOURCE_ACCESS', 'You can no longer read a source of this task set.', 403)
  }
}


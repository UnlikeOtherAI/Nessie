import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { consumeT3EnvironmentScope } from './admission.js'
import { lockT3HumanAuthorityRows } from './authority-locks.js'
import type { T3CredentialDb } from './credential-store.js'
import { T3EnvironmentError } from './errors.js'
import { listT3Environments, t3EnvironmentOwnerWhere } from '../environments/directory.js'
import { consumeT3LaunchSponsor, listT3LaunchSponsors } from './paired-launch-origin.js'

type Services = { prisma: PrismaClient; humanAuthority: HumanAuthorityAdmission; publicOrigin: string }
const denied = (): never => { throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED') }

const prepareReviewer = async (deps: Services, actor: AuthorizedActionContext) => {
  if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId || actor.actionContext.agentId
    || !actor.tenant.teamId) return denied()
  const current = await prepareActorHumanAuthority(deps.humanAuthority, actor, { fresh: true })
  if (current.decision.status === 'unavailable') throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_UNAVAILABLE')
  if (!current.actorContext || current.decision.status !== 'allowed') return denied()
  return current.actorContext
}

const activeCredentialForReviewer = async (
  tx: T3CredentialDb, human: AuthorizedActionContext, credentialId: string,
) => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM agent_access_credentials WHERE id = ${credentialId}::uuid FOR UPDATE`)
  const credential = await tx.agentAccessCredential.findUnique({ where: { id: credentialId },
    select: { userId: true, user: { select: { tokenVersion: true } }, organizationId: true, teamId: true,
      scopes: true, blockedOrgIds: true, tokenVersion: true, expiresAt: true, revokedAt: true, resourceTeamId: true,
      teams: { where: { teamId: human.tenant.teamId! }, select: { teamId: true } } } })
  if (!credential || credential.userId !== human.actor.actorId || credential.revokedAt
    || credential.expiresAt <= new Date() || credential.user.tokenVersion !== credential.tokenVersion
    || credential.organizationId !== human.tenant.organizationId
    || credential.blockedOrgIds.includes(human.tenant.organizationId)
    || !credential.scopes.includes('coding_sessions_execute')
    || credential.teamId !== human.tenant.teamId && credential.teams.length === 0
    || credential.resourceTeamId && credential.resourceTeamId !== human.tenant.teamId
      && credential.resourceTeamId !== human.actionContext.uoaIdentity?.teamId) return denied()
}

export const listT3PairedLaunchGrantChoices = async (
  deps: Services, actor: AuthorizedActionContext, credentialId: string,
) => {
  const human = await prepareReviewer(deps, actor)
  await deps.prisma.$transaction(tx => activeCredentialForReviewer(tx, human, credentialId))
  const [{ environments }, ownerWhere, sponsors, grants] = await Promise.all([
    listT3Environments(deps.prisma, human, deps.publicOrigin),
    t3EnvironmentOwnerWhere(deps.prisma, human),
    deps.prisma.$transaction(tx => listT3LaunchSponsors(tx, human)),
    deps.prisma.t3PairedLaunchGrant.findMany({
      where: { credentialId, teamId: human.tenant.teamId!, reviewerId: human.actor.actorId,
        reviewerSubject: human.actionContext.uoaIdentity?.subject ?? null, revokedAt: null },
      select: { id: true, environmentId: true, agentId: true }, take: 100, orderBy: { createdAt: 'desc' },
    }),
  ])
  const owned = await deps.prisma.executor.findMany({ where: {
    AND: [ownerWhere, { id: { in: environments.map(environment => environment.executorId) } }],
  }, select: { id: true } })
  const ids = new Set(owned.map(row => row.id))
  return { grants, sponsors, environments: environments.filter(row => ids.has(row.executorId))
    .map(({ label, routeKey, environmentId }) => ({ label, routeKey, environmentId })) }
}

export const approveT3PairedLaunchGrant = async (
  deps: Services, actor: AuthorizedActionContext, credentialId: string,
  input: { routeKey: string; environmentId: string; agentId: string; teamId: string },
) => {
  const human = await prepareReviewer(deps, actor)
  if (human.tenant.teamId !== input.teamId) return denied()
  return deps.prisma.$transaction(async tx => {
    await lockT3HumanAuthorityRows(tx, [human])
    await activeCredentialForReviewer(tx, human, credentialId)
    await consumeT3LaunchSponsor(tx, human, input.agentId)
    const scope = await consumeT3EnvironmentScope(tx, human, deps.publicOrigin, {
      routeKey: input.routeKey, expectedEnvironmentId: input.environmentId, purpose: 'command', scope: { kind: 'environment' },
    })
    const where = {
      credentialId, teamId: scope.teamId, executorId: scope.executorId, environmentId: scope.environmentId,
      revokedAt: null }
    const reviewerSubject = human.actionContext.uoaIdentity?.subject ?? null
    const existing = await tx.t3PairedLaunchGrant.findFirst({ where,
      select: { id: true, agentId: true, reviewerId: true, reviewerSubject: true } })
    if (existing?.agentId === input.agentId && existing.reviewerId === human.actor.actorId
      && existing.reviewerSubject === reviewerSubject) return { id: existing.id }
    if (existing) await tx.t3PairedLaunchGrant.update({ where: { id: existing.id }, data: { revokedAt: new Date() } })
    return tx.t3PairedLaunchGrant.create({ data: { ...where, agentId: input.agentId,
      reviewerId: human.actor.actorId, reviewerSubject }, select: { id: true } })
  })
}

export const revokeT3PairedLaunchGrant = async (
  deps: Services, actor: AuthorizedActionContext, credentialId: string, grantId: string,
) => {
  const human = await prepareReviewer(deps, actor)
  await deps.prisma.t3PairedLaunchGrant.updateMany({ where: { id: grantId, credentialId,
    teamId: human.tenant.teamId!, reviewerId: human.actor.actorId,
    reviewerSubject: human.actionContext.uoaIdentity?.subject ?? null, revokedAt: null,
  }, data: { revokedAt: new Date() } })
  return { revoked: true as const }
}

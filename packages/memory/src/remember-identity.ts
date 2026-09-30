import type { PrismaClient } from '@prisma/client'
import type { MemoryBinding } from '@remember-ninja/learning'
import {
  completeLedgerAttribution,
  resolveLiveEntitlementDecision,
  type LedgerAttribution,
  type ResolveLiveEntitlementsDeps,
} from '@nessie/runtime'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'

export class RememberAuthorityError extends Error {
  constructor(readonly code: string) {
    super(`Remember authority unavailable: ${code}`)
  }
}

/** Retain attribution, not bearer credentials, approval proofs or membership snapshots. */
export const freezeRememberActor = (input: unknown): AuthorizedActionContext => {
  const actor = AuthorizedActionContextSchema.parse(input)
  return AuthorizedActionContextSchema.parse({
    actor: { actorId: actor.actor.actorId, actorType: actor.actor.actorType },
    tenant: actor.tenant,
    actionContext: {
      requestId: actor.actionContext.requestId,
      agentId: actor.actionContext.agentId,
      threadId: actor.actionContext.threadId,
      teamId: actor.actionContext.teamId ?? actor.tenant.teamId,
      channelId: actor.actionContext.channelId ?? actor.tenant.channelId,
      effectiveUserId: actor.actionContext.effectiveUserId,
      uoaIdentity: actor.actionContext.uoaIdentity,
    },
  })
}

export const rememberActorIdentity = (input: AuthorizedActionContext) => {
  const actor = AuthorizedActionContextSchema.parse(input)
  const identity = actor.actionContext.uoaIdentity
  const userId = actor.actionContext.effectiveUserId
    ?? (actor.actor.actorType === 'user' ? actor.actor.actorId : null)
  const teamId = actor.actionContext.teamId ?? actor.tenant.teamId
  if (!identity || identity.tokenVersion === null || !userId || !teamId) {
    throw new RememberAuthorityError('captured_uoa_identity_required')
  }
  return { actor, identity: { ...identity, tokenVersion: identity.tokenVersion }, userId, teamId }
}

export const rememberAttribution = (
  actorContext: AuthorizedActionContext,
  agentId: string,
  runId: string | null,
): LedgerAttribution => {
  const { actor, identity, userId, teamId } = rememberActorIdentity(actorContext)
  return completeLedgerAttribution({
    actorId: actor.actor.actorId, actorType: actor.actor.actorType,
    organizationId: actor.tenant.organizationId, userId, teamId, agentId, runId,
    projectId: actor.tenant.projectId, channelId: actor.actionContext.channelId ?? actor.tenant.channelId,
    threadId: actor.actionContext.threadId, requestId: actor.actionContext.requestId,
    uoaIdentity: identity, systemComponent: 'remember-learning-broker',
  })
}

export const requireRememberLiveAuthority = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<void> => {
  const { actor, identity, userId, teamId } = rememberActorIdentity(actorContext)
  const decision = await resolveLiveEntitlementDecision(prisma, {
    organizationId: actor.tenant.organizationId, userId, uoaIdentity: identity,
  }, deps)
  if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa'
    || !decision.entitlements.teamIds.includes(teamId)) {
    throw new RememberAuthorityError(decision.status === 'unavailable' ? 'uoa_unavailable' : 'authority_revoked')
  }
  const team = await prisma.team.findFirst({
    where: { id: teamId, project: { organizationId: actor.tenant.organizationId } },
    select: { externalOrgId: true, externalTeamId: true },
  })
  if (team?.externalOrgId !== identity.organizationId || team.externalTeamId !== identity.teamId) {
    throw new RememberAuthorityError('external_team_mismatch')
  }
}

export const bindingMatchesActor = (binding: MemoryBinding, actorContext: AuthorizedActionContext): boolean => {
  const { actor, identity, teamId } = rememberActorIdentity(actorContext)
  return binding.subject === identity.subject
    && binding.organizationId === identity.organizationId
    && binding.teamId === identity.teamId
    && binding.tokenVersion === identity.tokenVersion
    && binding.localOrganizationId === actor.tenant.organizationId
    && binding.localTeamId === teamId
}

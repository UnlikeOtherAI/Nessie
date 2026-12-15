import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/executor-protocol/access-context'

/** Stable authority only: no profiles, copied roles, approval secrets or process receipts. */
export const captureActorAuthorityReference = (actor: AuthorizedActionContext): AuthorizedActionContext => {
  const source = actor.actionContext
  return AuthorizedActionContextSchema.parse({
    actor: { actorType: actor.actor.actorType, actorId: actor.actor.actorId },
    tenant: { organizationId: actor.tenant.organizationId,
      ...((actor.tenant.teamId ?? source.teamId) ? { teamId: actor.tenant.teamId ?? source.teamId } : {}) },
    actionContext: {
      requestId: 'captured-authority',
      ...(source.effectiveUserId ? { effectiveUserId: source.effectiveUserId } : {}),
      ...(source.uoaIdentity ? { uoaIdentity: source.uoaIdentity } : {}),
      ...(source.authorizerOrigin ? { authorizerOrigin: source.authorizerOrigin } : {}),
      ...(source.billingOrigin ? { billingOrigin: source.billingOrigin } : {}),
      ...(source.purpose ? { purpose: source.purpose } : {}),
      ...(source.machinePurpose ? { machinePurpose: source.machinePurpose } : {}),
      ...(source.machineSourceId ? { machineSourceId: source.machineSourceId } : {}),
      ...(source.ticketWorkId ? { ticketWorkId: source.ticketWorkId } : {}),
      ...(source.agentCredentialId ? { agentCredentialId: source.agentCredentialId } : {}),
    },
  })
}

/** Structural source equality still requires live admission before any use. */
export const matchesActorAuthorityReference = (captured: unknown, actor: AuthorizedActionContext): boolean => {
  const parsed = AuthorizedActionContextSchema.safeParse(captured)
  const candidate = AuthorizedActionContextSchema.safeParse(actor)
  return parsed.success && candidate.success && JSON.stringify(captureActorAuthorityReference(parsed.data))
    === JSON.stringify(captureActorAuthorityReference(candidate.data))
}

/** Preserve routing context while replacing every authority field with its immutable source. */
export const restoreActorAuthorityReference = (
  actor: AuthorizedActionContext, original: AuthorizedActionContext,
): AuthorizedActionContext => {
  const routing = { ...actor.actionContext }
  for (const field of ['effectiveUserId', 'uoaIdentity', 'authorizerOrigin', 'machinePurpose',
    'machineSourceId', 'ticketWorkId', 'agentCredentialId', 'purpose', 'uoaTeamRoles', 'billingOrigin'] as const) delete routing[field]
  return { ...actor, actor: { ...original.actor },
    tenant: { ...actor.tenant, organizationId: original.tenant.organizationId, teamId: original.tenant.teamId },
    actionContext: { ...routing, ...original.actionContext, requestId: actor.actionContext.requestId } }
}

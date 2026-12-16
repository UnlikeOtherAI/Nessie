import type { AgentAccessScope, Prisma } from '@prisma/client'
import { consumeActorHumanAuthority, liveEntitlementsMatchReader, type HumanAuthorityDecision } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { recheckAgentTeamAccess } from './agent-write-access.js'

export const pairedApprovalHuman = (actor: AuthorizedActionContext): boolean =>
  actor.actor.actorType === 'user' && Boolean(actor.actionContext.agentCredentialId)
  && !actor.actionContext.machinePurpose && !actor.actionContext.agentId && !actor.actionContext.toolId

export const pairedApprovalPerson = (actor: AuthorizedActionContext): boolean =>
  pairedApprovalHuman(actor) && Boolean(actor.tenant.teamId)

export class PairedApprovalAuthorityError extends Error {
  readonly code = 'APPROVAL_AUTHORITY_DENIED'
  constructor() {
    super('This connection can no longer decide approvals for this person and team.')
  }
}

export const pairedApprovalActorWithRoles = (
  actor: AuthorizedActionContext, decision: Extract<HumanAuthorityDecision, { status: 'allowed' }>,
): AuthorizedActionContext | null => {
  const live = decision.entitlements
  const { organizationId, teamId } = actor.tenant
  if (!liveEntitlementsMatchReader(live, organizationId, actor.actor.actorId, teamId)) return null
  if (live.kind === 'local') return actor.actionContext.uoaIdentity ? null : actor
  if (!actor.actionContext.uoaIdentity) return null
  return { ...actor, actor: { ...actor.actor, roles: [live.organizationRole] },
    actionContext: { ...actor.actionContext, uoaTeamRoles: { ...live.teamRoles } } }
}

/** Serialize the decision with revocation, including a revocation already waiting on this row. */
export const lockPairedApprovalActor = async (
  tx: Prisma.TransactionClient, actor: AuthorizedActionContext, ...scopes: AgentAccessScope[]
): Promise<AuthorizedActionContext> => {
  const id = actor.actionContext.agentCredentialId
  if (!id || !pairedApprovalPerson(actor)) throw new PairedApprovalAuthorityError()
  // Revoking a UOA grant locks custody before the paired credential.
  const admission = actor.actionContext.uoaIdentity ? await consumeActorHumanAuthority(tx, actor) : undefined
  const admitted = admission?.status === 'allowed' ? pairedApprovalActorWithRoles(actor, admission)
    : admission ? null : actor
  if (!admitted) throw new PairedApprovalAuthorityError()
  await tx.$queryRaw`SELECT id FROM agent_access_credentials WHERE id = ${id}::uuid FOR SHARE`
  const current = await recheckAgentTeamAccess(tx, admitted, 'approvals_write', ...scopes)
  if (!current) throw new PairedApprovalAuthorityError()
  return current
}

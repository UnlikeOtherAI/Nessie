import type { AgentAccessScope, Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { recheckAgentTeamAccess } from './agent-write-access.js'

export const pairedApprovalPerson = (actor: AuthorizedActionContext): boolean =>
  actor.actor.actorType === 'user' && Boolean(actor.actionContext.agentCredentialId)
  && !actor.actionContext.machinePurpose && !actor.actionContext.agentId && !actor.actionContext.toolId
  && Boolean(actor.tenant.teamId)

export class PairedApprovalAuthorityError extends Error {
  readonly code = 'APPROVAL_AUTHORITY_DENIED'
  constructor() {
    super('This connection can no longer decide approvals for this person and team.')
  }
}

/** Serialize the decision with revocation, including a revocation already waiting on this row. */
export const lockPairedApprovalActor = async (
  tx: Prisma.TransactionClient, actor: AuthorizedActionContext, ...scopes: AgentAccessScope[]
): Promise<AuthorizedActionContext> => {
  const id = actor.actionContext.agentCredentialId
  if (!id || !pairedApprovalPerson(actor)) throw new PairedApprovalAuthorityError()
  await tx.$queryRaw`SELECT id FROM agent_access_credentials WHERE id = ${id}::uuid FOR SHARE`
  const current = await recheckAgentTeamAccess(tx, actor, 'approvals_write', ...scopes)
  if (!current) throw new PairedApprovalAuthorityError()
  return current
}

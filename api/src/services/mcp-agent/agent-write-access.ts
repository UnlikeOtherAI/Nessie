import type { AgentAccessScope, Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { readDelegatedCredentialState } from '../uoa-delegated-credential-authority.js'
import { readAgentCredentialState, replayableUoaIdentity } from './agent-credential.js'
import { readAgentTeamState } from './agent-teams.js'

/**
 * Recheck an admitted call after waiting for a write lock. UOA has already
 * supplied this team's roles for this call. Never renew a grant under the lock.
 */
export const recheckAgentTeamAccess = async (
  tx: Prisma.TransactionClient, actor: AuthorizedActionContext, ...scopes: AgentAccessScope[]
): Promise<AuthorizedActionContext | null> => {
  const { agentCredentialId: credentialId, uoaIdentity: identity } = actor.actionContext
  const { organizationId, teamId, projectId } = actor.tenant
  const userId = actor.actor.actorId
  if (!credentialId || !teamId || !projectId) return null
  const state = await readAgentCredentialState(tx, { id: credentialId })
  if (!state.ok || scopes.some(scope => !state.policy.scopes.includes(scope))) return null
  const { credential } = state
  if (credential.userId !== userId || credential.blockedOrgIds.includes(organizationId)) return null

  const team = await readAgentTeamState(tx, userId, { teamId, projectId })
  if (!team || team.organizationId !== organizationId || team.row.project.archivedAt
    || team.bound !== Boolean(identity)) return null
  const admission = await readDelegatedCredentialState(tx, {
    userId, organizationId, teamId, identity, tokenVersion: credential.tokenVersion,
  })
  if (admission.status === 'denied') return null

  // A standing grant may reach a different team, or use that team's own
  // separately approved proof. A fixed connection needs its exact binding.
  const standing = credential.allTeams && !team.row.systemManaged && team.row.projectId === projectId
    && (admission.status === 'allowed' || (admission.proof.allTeams && admission.proof.kind === 'agent_grant'))
  const binding = standing || credential.teamId === teamId ? credential
    : await tx.agentAccessCredentialTeam.findUnique({ where: { credentialId_teamId: { credentialId, teamId } } })
  if (!binding || (!standing && binding.projectId !== projectId)) return null
  if (admission.status === 'requires_uoa') {
    if (admission.proof.expiresAt.getTime() <= Date.now()
      || replayableUoaIdentity(binding.uoaIdentity)?.assuranceCredentialId !== admission.proof.id) return null
    return actor
  }
  return { ...actor, actor: { ...actor.actor, roles: [admission.role] } }
}

import { createHmac, timingSafeEqual } from 'node:crypto'
import { agentGrantResource } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FastifyReply } from 'fastify'
import { z } from 'zod'

import { sendApiError } from '../lib/api.js'
import { agentGrantDeps, agentGrantSettings } from '../services/mcp-agent/agent-connection-grant.js'
import type { RouteDeps } from './types.js'

export const TeamAvatarConsentSchema = z.string().regex(/^[0-9a-f]{64}$/).optional()

/** A consent screen in a different team or signed-in account cannot approve this selection. */
export const offerTeamAvatarConsent = (deps: RouteDeps, actor: AuthorizedActionContext, requestId: string) => {
  const identity = actor.actionContext.uoaIdentity
  const { organizationId, teamId } = actor.tenant
  if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId || !teamId
    || !identity?.assuranceCredentialId || identity.tokenVersion === null
    || !deps.config.api.publicUrl) return undefined
  // UOA allows this grant only for the first-party Nessie product binding.
  if (agentGrantSettings(agentGrantDeps(deps))?.sourceDomain !== 'api.nessie.works'
    || agentGrantResource(deps.config.api.publicUrl) !== 'https://api.nessie.works/mcp') return undefined

  const proof = createHmac('sha256', deps.authSecret).update(JSON.stringify([
    'nessie:mcp-team-avatar-consent:v1', requestId, actor.actor.actorId, organizationId, teamId,
    identity.subject, identity.organizationId, identity.teamId, identity.tokenVersion, identity.assuranceCredentialId,
  ])).digest('hex')
  return { organizationId, teamId, uoaTeamId: identity.teamId, proof }
}

export const verifyTeamAvatarConsent = (deps: RouteDeps, actor: AuthorizedActionContext, input: {
  approve: boolean; singleTeam: boolean; refreshable: boolean; requestId: string; proof?: string
}, reply: FastifyReply): boolean => {
  if (!input.proof) return true
  const offer = offerTeamAvatarConsent(deps, actor, input.requestId)
  if (input.approve && input.singleTeam && input.refreshable && offer
    && timingSafeEqual(Buffer.from(input.proof, 'hex'), Buffer.from(offer.proof, 'hex'))) return true
  sendApiError(reply, 409, 'TEAM_AVATAR_CONSENT_INVALID', 'Review permission to replace the avatar in the selected team and approve again.')
  return false
}

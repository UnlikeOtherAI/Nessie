import type { FastifyRequest } from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'

/**
 * Whether this request is the signed-in person themselves: their own session
 * token, as a person, and nothing that acts for them — not a paired agent or
 * MCP client, a voice credential, an agent, a site-agent host, a machine, or
 * a delegated identity. Each is a structural fact of the request. The doors
 * only the person may use (an agent DM's sources and moves, the DM person's
 * own triggers) ask this one question.
 */
export const isPersonsOwnSession = (
  request: Pick<FastifyRequest, 'authenticatedWith' | 'agentCredential' | 'voiceCredential'>,
  actor: AuthorizedActionContext,
): boolean => {
  const context = actor.actionContext
  return request.authenticatedWith === 'session' && !request.agentCredential && !request.voiceCredential
    && actor.actor.actorType === 'user' && !context.agentCredentialId && !context.agentId
    && !context.siteAgentHost && !context.machinePurpose
    && (!context.effectiveUserId || context.effectiveUserId === actor.actor.actorId)
}

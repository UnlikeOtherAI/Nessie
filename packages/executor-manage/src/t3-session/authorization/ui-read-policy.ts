import type { AuthorizedActionContext } from '@nessie/schemas'
import type { T3ActorToolOperation } from './actor-tool-grant.js'
import { supportsT3ActorFiniteOperation } from './read-result-policy.js'

/** Structural restriction of the trusted UI ingress. This is not human/source
 * authority: callers still consume the actual canonical admission and grants.
 */
export const isT3UiReadActor = (
  actor: AuthorizedActionContext, purpose: 'read' | 'command', operation: T3ActorToolOperation,
): boolean => {
  const context = actor.actionContext
  const origin = context.authorizerOrigin
  return purpose === 'read' && operation.command === undefined && supportsT3ActorFiniteOperation(operation.method)
    && actor.actor.actorType === 'user' && !!actor.tenant.teamId
    && !context.agentId && !context.agentCredentialId && !context.machinePurpose && !context.machineSourceId
    && !context.ticketWorkId && !context.siteAgentHost && !context.taskId && !context.toolId
    && !context.internalEventDeliveryId && !context.clientsServiceRequestId
    && (!context.effectiveUserId || context.effectiveUserId === actor.actor.actorId)
    && (!origin || origin.userId === actor.actor.actorId && origin.organizationId === actor.tenant.organizationId
      && origin.teamId === actor.tenant.teamId)
}

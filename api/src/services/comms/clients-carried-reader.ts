import { extractTriggerEffectiveUserId, extractTriggerLaunchOrigin } from '@nessie/runtime'
import { CLIENTS_CARRIED_PERSON_REFUSED, type CommsContactAgentRequest } from '@nessie/schemas'
import { agentHoldsCommsChannelAccess, carriedAuthorityHolds, occurrenceDeliveryOf,
  resolveRunOccurrenceDelivery } from '@nessie/team-admin'
import { isOccurrenceThread } from '@nessie/team-admin/agent-source-conversation'

import type { RouteDeps } from '../../routes/types.js'
import { CrmRecordError } from './crm-records/provider.js'

export type CarriedClientsReaderDeps = Pick<RouteDeps, 'prisma'> & Partial<Pick<RouteDeps, 'humanAuthority'
  | 'uoaAssuranceResolver'>>

/**
 * Whether a Clients read may act as the person an unattended run carries
 * (docs/standards/clients-crm-records.md → "Reads"). It may when the run is
 * the fire of an active schedule of this agent into this thread, the
 * schedule's saved launch origin names this person in this team, and the
 * agent holds a Clients channel row there that still stands. Nothing here
 * verifies the person: every caller then re-admits their UOA authority
 * freshly on the call, and a refusal is the person's to repair.
 *
 * The person carries only the work they approved: the schedule's stored
 * digest (`carriedAuthorityHolds`) must name them over its current
 * instructions and destination. Somebody else changed one of them, or the
 * schedule was never approved by them on their own request: the read is
 * refused as a carried person the schedule must be reauthorized for, which
 * moves it to `needs_reauthorization`.
 */
export const carriedClientsReader = async (
  deps: CarriedClientsReaderDeps,
  input: { request: CommsContactAgentRequest; userId: string; teamId: string; threadId: string },
): Promise<boolean> => {
  const { request, userId, teamId } = input
  const organizationId = request.actorContext.tenant.organizationId
  if (request.actorContext.actor.actorType !== 'agent'
    || request.actorContext.actionContext.effectiveUserId !== userId) return false
  const run = await deps.prisma.run.findFirst({ where: { id: request.runId, agentId: request.agentId,
    status: 'running', threadId: input.threadId },
  select: { trigger: { select: { agentId: true, targetChannelId: true, targetThreadId: true, enabled: true,
    status: true, type: true, config: true, agent: { select: { organizationId: true } } } } } })
  const trigger = run?.trigger
  // The run, or the run it continues, is in the thread its occurrence was given (D1); the approval below still
  // names the target.
  const occurrence = trigger ? await resolveRunOccurrenceDelivery(deps.prisma, { runId: request.runId,
    agentId: request.agentId, threadId: input.threadId, organizationId }) : null
  // A rejected ancestry is refused; it never falls back to the target.
  if (!trigger || !occurrence || occurrence.kind === 'invalid' || trigger.agentId !== request.agentId
    || !isOccurrenceThread({ trigger, delivery: occurrenceDeliveryOf(occurrence),
      run: { threadId: input.threadId } })
    || !trigger.enabled || trigger.status !== 'active' || trigger.agent?.organizationId !== organizationId
    || (trigger.type !== 'scheduled' && trigger.type !== 'interval')) return false
  const origin = extractTriggerLaunchOrigin(trigger.config)
  if (extractTriggerEffectiveUserId(trigger.config) !== userId || origin?.userId !== userId
    || origin.organizationId !== organizationId || origin.teamId !== teamId) return false
  if (!carriedAuthorityHolds(trigger.config, userId, { targetChannelId: trigger.targetChannelId,
    targetThreadId: trigger.targetThreadId })) throw new CrmRecordError(403, CLIENTS_CARRIED_PERSON_REFUSED)
  return agentHoldsCommsChannelAccess(deps.prisma, { organizationId, teamId, agentId: request.agentId,
    access: 'read' }, { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver })
}

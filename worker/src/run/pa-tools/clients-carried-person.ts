import { CLIENTS_CARRIED_PERSON_REFUSED, type CommsContactAgentRequest } from '@nessie/schemas'

import { recordTriggerHealthFailure } from '../../control/trigger-health.js'
import { TriggerLaunchOriginError } from '../../control/trigger-origin.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'

/*
 * The person a Clients record or next-step read acts for
 * (docs/standards/clients-crm-records.md → "Reads"): the live person at the
 * keyboard, or, in a scheduled run, the person the run carries — the
 * schedule's creator. The API verifies that person's UOA authority again on
 * every call; this side only refuses a run that carries nobody, and turns the
 * API's refusal of a carried person into one failure the schedule's owner can
 * repair.
 */

export const CLIENTS_READ_NO_PERSON = 'This run acts for nobody, so it cannot read client records or next steps. '
  + 'A person asks, or sets a schedule that reads as them.'

export const CLIENTS_CARRIED_PERSON_REFUSAL = 'The person this schedule reads as can no longer read Clients. '
  + 'They need to sign in again and reauthorize the schedule; it is paused until then.'

/** The person the read acts for in the selected team, or the refusal when the run carries nobody. */
export const clientsReadPerson = (context: BuiltinToolRuntimeContext): string => {
  const teamId = resolveRunTeamId(context)
  const person = resolveEffectiveUserId(context)
  if (!teamId || !person || context.actorContext.tenant.teamId !== teamId) throw new Error(CLIENTS_READ_NO_PERSON)
  return person
}

/**
 * One read over the API's Clients operation. A carried person the API refused
 * moves the run's trigger to `needs_reauthorization` once, and fails the call
 * as a requester-identity refusal, which ends the run rather than retrying.
 */
export const readClientsAsPerson = async (
  context: BuiltinToolRuntimeContext, request: CommsContactAgentRequest,
): Promise<unknown> => {
  if (!context.clientsIdentityOperation) throw new Error('Clients reads are unavailable on this server.')
  try {
    return await context.clientsIdentityOperation(request)
  } catch (error) {
    if (!(error instanceof Error) || error.message !== CLIENTS_CARRIED_PERSON_REFUSED) throw error
    const triggerId = context.runContext?.run.triggerId
    if (triggerId) {
      await recordTriggerHealthFailure(context.prisma, { triggerId, error: new TriggerLaunchOriginError(
        'uoa_identity_unverifiable', 'its author can no longer read Clients') })
    }
    throw Object.assign(new Error(CLIENTS_CARRIED_PERSON_REFUSAL), { requesterIdentityRefused: true as const })
  }
}

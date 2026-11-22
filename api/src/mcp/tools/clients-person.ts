import { prepareActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { hasEmailBodyMedia } from '@nessie/team-admin/email-body-media'
import { NOT_IN_CLIENTS } from '../clients-runtime.js'
import type { McpToolContext } from '../tool-context.js'

/** Carry the same live document and conversation authority the browser request has. */
export const admitClientsPerson = async ({ actorContext, humanAuthority }: McpToolContext, emailBody?: string):
Promise<{ actor: AuthorizedActionContext } | { code: string; error: string }> => {
  if (!actorContext.actionContext.uoaIdentity || (emailBody !== undefined && !hasEmailBodyMedia(emailBody))) {
    return { actor: actorContext }
  }
  const prepared = humanAuthority && await prepareActorHumanAuthority(humanAuthority, actorContext)
  if (!prepared || prepared.decision.status === 'unavailable') {
    return { code: 'AUTHORIZATION_UNAVAILABLE', error: 'Team access could not be verified. Retry the call.' }
  }
  return prepared.actorContext ? { actor: prepared.actorContext } : NOT_IN_CLIENTS
}

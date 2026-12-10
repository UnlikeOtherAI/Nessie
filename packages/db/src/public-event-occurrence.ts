import { createHash } from 'node:crypto'
import type { AuthorizedActionContext } from '@nessie/schemas'

/** Same encoding as public_event_occurrence_key. Session and custody rotation preserve an accepted occurrence. */
export function publicEventOccurrenceKey(actor: AuthorizedActionContext, eventType: string, callerKey: string) {
  const identity = actor.actionContext.uoaIdentity
  const fields = [actor.tenant.organizationId, actor.tenant.teamId ?? '', actor.actor.actorId,
    identity?.organizationId ?? '', identity?.teamId ?? '', identity?.subject ?? '', eventType, callerKey]
  const hash = createHash('sha256')
  for (const field of fields) hash.update(String(Buffer.byteLength(field)) + ':' + field)
  return 'public-event:v2:' + hash.digest('hex')
}

export function triggerDeliveryDedupeWhere(key: string) {
  return key.startsWith('public-event:v2:')
    ? { OR: [{ dedupeKey: key }, { eventOccurrenceKey: key }] } : { dedupeKey: key }
}

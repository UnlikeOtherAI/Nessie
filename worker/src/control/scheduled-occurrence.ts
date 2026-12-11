import { buildNextScheduledRunAt, isJsonRecord } from '@nessie/runtime'

/** A scheduler receipt remains owed after its cadence ends. A person's pause disables the trigger. */
export const isSettledScheduledOccurrence = (
  trigger: { id: string; enabled: boolean; status: string; nextRunAt: Date | null; type: string },
  delivery: { source: string | null; dedupeKey?: string | null; payload: unknown },
): boolean => trigger.enabled && trigger.status === 'paused' && trigger.nextRunAt === null
  && (trigger.type === 'scheduled' || trigger.type === 'interval') && delivery.source === 'scheduler'
  && isJsonRecord(delivery.payload) && delivery.payload.triggerId === trigger.id
  && typeof delivery.payload.scheduledFor === 'string'
  && delivery.dedupeKey === `scheduled:${trigger.id}:${delivery.payload.scheduledFor}`


/** A fresh cron slot is elapsed once a later civil occurrence is already due. */
export const isSupersededCronClaim = (trigger: {
  type: string; config?: unknown; schedulerClaim?: { nextRunAt: Date; observedAt: Date }
}): boolean => {
  const claim = trigger.schedulerClaim
  if (trigger.type !== 'scheduled' || !claim) return false
  const next = buildNextScheduledRunAt({
    config: trigger.config, from: claim.nextRunAt, now: claim.observedAt, type: trigger.type,
  })
  return next !== null && next <= claim.observedAt
}

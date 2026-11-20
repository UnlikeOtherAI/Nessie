import { isJsonRecord } from '@nessie/runtime'

/** A scheduler receipt remains owed after its cadence ends. A person's pause disables the trigger. */
export const isSettledScheduledOccurrence = (
  trigger: { id: string; enabled: boolean; status: string; nextRunAt: Date | null; type: string },
  delivery: { source: string | null; dedupeKey?: string | null; payload: unknown },
): boolean => trigger.enabled && trigger.status === 'paused' && trigger.nextRunAt === null
  && (trigger.type === 'scheduled' || trigger.type === 'interval') && delivery.source === 'scheduler'
  && isJsonRecord(delivery.payload) && delivery.payload.triggerId === trigger.id
  && typeof delivery.payload.scheduledFor === 'string'
  && delivery.dedupeKey === `scheduled:${trigger.id}:${delivery.payload.scheduledFor}`

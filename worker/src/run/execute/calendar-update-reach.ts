import type { AuthorizedActionContext } from '@nessie/schemas'
import { calendarEventReachesOthers, loadUserCalendarCredential } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import { calendarFetch } from '../../google-calendar-transport.js'
import { effectiveUserIdOfActor, resolveRunTeamId } from '../pa-tools/access.js'
import type { RunContext } from './types.js'

/**
 * Whether the event a `calendar_event_update` is about to change already has
 * guests, read from the same calendar the tool would write to. It throws when
 * the calendar or the event cannot be read; the send gate then asks. Nothing of
 * the event reaches the run: only the yes or no does.
 */
export const calendarUpdateReachesOthers = async (
  prisma: PrismaClient,
  context: Pick<RunContext, 'channel'>,
  actorContext: AuthorizedActionContext,
  args: Record<string, unknown>,
): Promise<boolean> => {
  const userId = effectiveUserIdOfActor(actorContext)
  if (!userId || typeof args.eventId !== 'string' || args.eventId.length === 0) return true
  const credential = await loadUserCalendarCredential(prisma, {
    organizationId: context.channel.organizationId,
    teamId: resolveRunTeamId({ actorContext, channel: context.channel }),
    userId,
    capabilityId: 'calendar.write',
    encryptionSecret: resolveWorkerAtRestKeyRing(),
  })
  return calendarEventReachesOthers(calendarFetch, credential, {
    eventId: args.eventId,
    ...(typeof args.calendarId === 'string' ? { calendarId: args.calendarId } : {}),
  })
}

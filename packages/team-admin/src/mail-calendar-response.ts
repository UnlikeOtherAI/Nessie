import { listEvents, respondToEvent } from '@nessie/comms-google'
import { respondToMicrosoftEvent } from '@nessie/comms-microsoft'
import { isSelectedTeam } from '@nessie/db'
import type { ConnectedMailCalendarInvite } from '@nessie/schemas'
import { loadUserCalendarCredential } from './calendar-connections.js'
import { microsoftClient, type Actor, type ConnectedMailDeps } from './connected-mail-core.js'
import { calendarFetch } from './google-calendar-transport.js'
import type { PrismaClient } from '@prisma/client'

export const respondToMailCalendarEvent = async (
  prisma: PrismaClient,
  actor: Actor,
  serviceDeps: ConnectedMailDeps,
  invite: ConnectedMailCalendarInvite,
  response: 'accepted' | 'tentative' | 'declined',
): Promise<'google' | 'microsoft' | null> => {
  if (!isSelectedTeam(actor.teamId)) return null
  let submitting = false
  try {
    const credential = await loadUserCalendarCredential(prisma, {
      organizationId: actor.organizationId,
      teamId: actor.teamId,
      userId: actor.userId,
      capabilityId: 'calendar.write',
      encryptionSecret: serviceDeps.encryptionSecret,
    })
    if (credential.provider === 'microsoft') {
      const found = await microsoftClient(serviceDeps).mailRequest<{ value?: Array<{ id?: string }> }>(
        credential.credential.accessToken,
        'calendar.findByIcalUid',
        `https://graph.microsoft.com/v1.0/me/events?$filter=${encodeURIComponent(`iCalUId eq '${invite.uid.replaceAll("'", "''")}'`)}&$select=id`,
      )
      const eventId = found.value?.[0]?.id
      if (eventId) {
        submitting = true
        await respondToMicrosoftEvent(calendarFetch, credential.credential.accessToken, {
          eventId,
          response,
        })
        return 'microsoft'
      }
    } else {
      const events = await listEvents(calendarFetch, credential.credential.accessToken, {
        timeMin: new Date(Date.parse(invite.startsAt) - 24 * 60 * 60 * 1000).toISOString(),
        timeMax: new Date(Date.parse(invite.endsAt ?? invite.startsAt) + 24 * 60 * 60 * 1000).toISOString(),
        query: invite.summary,
      })
      const event = events.find((candidate) => candidate.uid === invite.uid)
      if (event) {
        submitting = true
        await respondToEvent(calendarFetch, credential.credential.accessToken, {
          eventId: event.id,
          response,
          selfEmail: credential.externalUserId,
        })
        return 'google'
      }
    }
  } catch (error) {
    if (submitting) throw error
  }
  return null
}

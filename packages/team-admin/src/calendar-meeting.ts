import { createEvent, eventReachesOthers } from '@nessie/comms-google'
import { createMicrosoftEvent, microsoftEventReachesOthers } from '@nessie/comms-microsoft'

import type { CalendarCredential } from './calendar-connections.js'

/**
 * Create one event on a person's own calendar, whichever provider holds it.
 * The one function behind the Calendar page's "Schedule a meeting" and the
 * agents' `calendar_event_create`, so both create the same event the same
 * way. The provider sends the invitations to the attendees; nobody else's
 * calendar is written (docs/standards/team-calendar.md → "A meeting for a
 * group").
 *
 * It is never retried here: an unclear answer may mean the event exists.
 */

/** One transport serves both providers, so it takes the wider request body, Microsoft's. */
type CalendarFetch = Parameters<typeof createMicrosoftEvent>[0]

export type CalendarEventCreateInput = {
  calendarId?: string
  title: string
  start: string
  end: string
  description?: string
  location?: string
  attendees?: string[]
  /** A Google Meet link; refused on a Microsoft calendar, in words. */
  addMeet?: boolean
}

/** A Google Meet link was asked of a calendar that cannot make one. */
export class MeetLinkUnsupportedError extends Error {
  constructor() {
    super('A Google Meet link can only be added to a Google calendar event.')
    this.name = 'MeetLinkUnsupportedError'
  }
}

export const createCalendarEvent = async (
  fetchImpl: CalendarFetch,
  credential: Pick<CalendarCredential, 'provider' | 'credential'>,
  input: CalendarEventCreateInput,
  /** Fresh per attempt: each provider keys a repeated create on it. */
  ids: { transactionId: string; conferenceRequestId: string },
) => {
  const token = credential.credential.accessToken
  if (credential.provider === 'microsoft') {
    if (input.addMeet) throw new MeetLinkUnsupportedError()
    // Graph keys a retried create on the transaction id and returns the first event.
    return createMicrosoftEvent(fetchImpl, token, {
      calendarId: input.calendarId, title: input.title, start: input.start, end: input.end,
      description: input.description, location: input.location, attendees: input.attendees,
      transactionId: ids.transactionId,
    })
  }
  const { addMeet, ...event } = input
  return createEvent(fetchImpl, token, {
    ...event,
    // Google keys the asynchronous conference creation on this id; reusing one
    // would return the previous conference instead of a new link.
    ...(addMeet ? { conferenceRequestId: ids.conferenceRequestId } : {}),
    // No attendees means nothing to notify; asking Google to mail nobody saves a round trip.
    sendUpdates: (input.attendees ?? []).length > 0 ? 'all' : 'none',
  })
}

/**
 * Whether changing this event tells anybody but the account it acts on. The
 * send gate asks before an agent changes an event without naming guests
 * (`send-authorization.ts`): the provider mails the guests already on it.
 */
export const calendarEventReachesOthers = async (
  fetchImpl: CalendarFetch,
  credential: Pick<CalendarCredential, 'provider' | 'credential' | 'externalUserId'>,
  event: { calendarId?: string; eventId: string },
): Promise<boolean> => {
  const token = credential.credential.accessToken
  const input = { ...event, selfEmail: credential.externalUserId }
  return credential.provider === 'microsoft'
    ? microsoftEventReachesOthers(fetchImpl, token, input)
    : eventReachesOthers(fetchImpl, token, input)
}

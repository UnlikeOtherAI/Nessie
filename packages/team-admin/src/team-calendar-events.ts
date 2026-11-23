import { TEAM_CALENDAR_MAX_GUESTS, type CalendarVisibility, type TeamCalendarEvent } from '@nessie/schemas'

import type { ConnectedCalendarEvent } from './calendar-connections.js'

/**
 * What the reader may see of a person's events, by the owner's choice
 * (docs/standards/team-calendar.md → "The owner's choice decides"):
 *
 * - `own`: the reader is the owner and sees every event whole.
 * - `guests`: title, time, place and who each event is with.
 * - `everything`: title, time and place.
 * - `busy`: a block for busy time and nothing else.
 *
 * An event its owner marked private at the provider is a busy block at every
 * level but the owner's own. A block says "busy" and nothing more, so time
 * marked free is never a block. Being out of office is carried on a block
 * too: it is what its owner meant others to know.
 *
 * A meeting has one copy on each guest's calendar. One the owner declined is
 * on their calendar and is not their time, so it is left out at every level;
 * one a person holds twice (the same meeting on two of their accounts) is
 * shown once.
 */
export type ShownEventsMode = 'own' | Exclude<CalendarVisibility, 'nothing'>

/**
 * An event as the reader may see it, with the meeting's own name kept beside
 * it until `linkSharedMeetings` has run. The name is the provider's and is
 * never sent.
 */
export type ShownEvent = { event: TeamCalendarEvent; meetingKey?: string }

const toInstant = (value: string, allDay: boolean): string =>
  allDay ? value.slice(0, 10) : new Date(value).toISOString()

const guestFields = (
  event: Pick<ConnectedCalendarEvent, 'guests' | 'guestReplies'>,
): Pick<TeamCalendarEvent, 'guests' | 'moreGuests' | 'guestReplies'> => {
  if (event.guests.length === 0) return {}
  const more = event.guests.length - TEAM_CALENDAR_MAX_GUESTS
  return {
    guests: event.guests.slice(0, TEAM_CALENDAR_MAX_GUESTS),
    // What each of them answered goes with who they are, and never without.
    guestReplies: event.guestReplies.slice(0, TEAM_CALENDAR_MAX_GUESTS),
    ...(more > 0 ? { moreGuests: more } : {}),
  }
}

export const shownEvents = (events: readonly ConnectedCalendarEvent[], mode: ShownEventsMode): ShownEvent[] => {
  const blockOnly = (event: ConnectedCalendarEvent) => mode !== 'own' && (mode === 'busy' || event.private)
  const held = new Set<string>()
  return events
    .filter((event) => event.status !== 'cancelled' && !event.declined && event.start && event.end)
    .filter((event) => !(event.free && blockOnly(event)))
    .sort((left, right) => left.start.localeCompare(right.start))
    .filter((event) => {
      if (!event.meetingKey) return true
      if (held.has(event.meetingKey)) return false
      held.add(event.meetingKey)
      return true
    })
    .map((event, index) => {
      const times = {
        start: toInstant(event.start, event.allDay), end: toInstant(event.end, event.allDay), allDay: event.allDay,
        ...(event.away ? { away: true as const } : {}),
      }
      // Teammates get position ids, not the provider's: nothing to look up elsewhere.
      if (blockOnly(event)) return { event: { id: `e${index}`, ...times } }
      return {
        event: {
          id: mode === 'own' ? event.id : `e${index}`,
          ...times,
          title: event.title,
          ...(event.location ? { location: event.location } : {}),
          // Free time is told apart wherever the event itself is shown, so no page counts it as busy.
          ...(event.free ? { free: true as const } : {}),
          // Online or in person is part of where it is: shown with the title and place.
          ...(event.online ? { online: true as const } : {}),
          ...(mode === 'own' || mode === 'guests' ? guestFields(event) : {}),
        },
        ...(event.meetingKey ? { meetingKey: event.meetingKey } : {}),
      }
    })
}

/**
 * Says which rows hold the same meeting. Each person's events go in, in the
 * order the people are answered; events of one meeting come out carrying the
 * same `meeting`, a name made for this answer (`m1`, `m2`, …).
 *
 * Only an event shown with its title is ever linked, and only to another
 * person's event shown with its title: the two rows already show the same
 * title at the same time, so the link says nothing either person chose not to
 * show. A busy block is never linked. Linking it to a titled row would give
 * the block the title its owner withheld, and tell who the titled row's owner
 * is meeting where that owner shows no guests.
 */
export const linkSharedMeetings = (rows: readonly (readonly ShownEvent[])[]): TeamCalendarEvent[][] => {
  const holders = new Map<string, Set<number>>()
  rows.forEach((row, index) => {
    for (const { event, meetingKey } of row) {
      if (!meetingKey || event.title === undefined) continue
      const rowsHolding = holders.get(meetingKey) ?? new Set<number>()
      holders.set(meetingKey, rowsHolding.add(index))
    }
  })
  const names = new Map<string, string>()
  for (const [key, rowsHolding] of holders) {
    if (rowsHolding.size > 1) names.set(key, `m${names.size + 1}`)
  }
  return rows.map((row) => row.map(({ event, meetingKey }) => {
    const meeting = meetingKey && event.title !== undefined ? names.get(meetingKey) : undefined
    return meeting ? { ...event, meeting } : event
  }))
}

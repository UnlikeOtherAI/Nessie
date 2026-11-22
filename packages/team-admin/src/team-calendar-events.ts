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
 */
export type ShownEventsMode = 'own' | Exclude<CalendarVisibility, 'nothing'>

const toInstant = (value: string, allDay: boolean): string =>
  allDay ? value.slice(0, 10) : new Date(value).toISOString()

const guestFields = (guests: readonly string[]): Pick<TeamCalendarEvent, 'guests' | 'moreGuests'> => {
  if (guests.length === 0) return {}
  const more = guests.length - TEAM_CALENDAR_MAX_GUESTS
  return { guests: guests.slice(0, TEAM_CALENDAR_MAX_GUESTS), ...(more > 0 ? { moreGuests: more } : {}) }
}

export const shownEvents = (events: readonly ConnectedCalendarEvent[], mode: ShownEventsMode): TeamCalendarEvent[] => {
  const blockOnly = (event: ConnectedCalendarEvent) => mode !== 'own' && (mode === 'busy' || event.private)
  return events
    .filter((event) => event.status !== 'cancelled' && event.start && event.end)
    .filter((event) => !(event.free && blockOnly(event)))
    .sort((left, right) => left.start.localeCompare(right.start))
    .map((event, index) => {
      const times = {
        start: toInstant(event.start, event.allDay), end: toInstant(event.end, event.allDay), allDay: event.allDay,
        ...(event.away ? { away: true as const } : {}),
      }
      // Teammates get position ids, not the provider's: nothing to look up elsewhere.
      if (blockOnly(event)) return { id: `e${index}`, ...times }
      return {
        id: mode === 'own' ? event.id : `e${index}`,
        ...times,
        title: event.title,
        ...(event.location ? { location: event.location } : {}),
        // Free time is told apart wherever the event itself is shown, so no page counts it as busy.
        ...(event.free ? { free: true as const } : {}),
        ...(mode === 'own' || mode === 'guests' ? guestFields(event.guests) : {}),
      }
    })
}

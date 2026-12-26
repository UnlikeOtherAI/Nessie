import type { Prisma, PrismaClient } from '@prisma/client'
import type { NessieCalendar, NessieCalendarEvent, TeamCalendarPerson } from '@nessie/schemas'

import { isOnlineEvent, type ConnectedCalendarEvent } from './calendar-connections.js'
import { legOf, presentNessieEvents, saidNo, whereItIs } from './nessie-calendar-present.js'
import {
  listNessieCalendars, readNessieCalendarOwners, readTeamNessieEvents, type TeamNessieEvent,
} from './nessie-calendars.js'
import type { ShownEvent } from './team-calendar-events.js'

/**
 * What calendars kept in Nessie add to the team's week
 * (docs/standards/nessie-calendars.md → "In the team's week"):
 *
 * - **A person's own** is one more of that person's calendars. Its events go
 *   through the same choice as their provider events (`shownEvents`), and a
 *   person who keeps one and has no provider calendar is a person whose time
 *   is known. One made only to hold planned work says nothing of the rest.
 * - **The team's and a project's** take time only from the people an event
 *   names: a meeting, a shift, a journey alike. On each named person's row the
 *   event is drawn with its title where the reader may read that calendar
 *   (every member for the team's, people who can open the project for a
 *   project's) or is named on it, and as busy time otherwise. A row whose own
 *   calendar is not shown has the first kind too: an installer with no calendar
 *   connected still has their shifts, and nobody is told the rest is free. An `away` event
 *   (a holiday) is time away, drawn on every named person's row whatever that
 *   person shows of their calendar, as their time off is.
 *   Somebody who said they cannot keeps the event on their row, as free time.
 * - **The calendars themselves**, as far as the reader may read them, with
 *   their events in the range.
 * - **The reader's own**: every event that takes their time, whole.
 *
 * A draft is in none of it.
 */

type Db = PrismaClient | Prisma.TransactionClient

export type NessieWeek = {
  /** The person's own Nessie events, as events of their calendar. */
  personal: (userId: string) => {
    events: ConnectedCalendarEvent[]
    /** Whether the person keeps their time there, so that having nothing on it means being free. */
    keepsTime: boolean
  }
  /** Each row with the shared events that name its person added. */
  withShared: <T extends { row: TeamCalendarPerson; shown: ShownEvent[] }>(entries: readonly T[]) => T[]
  calendars: NessieCalendar[]
  mine: NessieCalendarEvent[]
}

export const readNessieWeek = async (
  db: Db,
  input: {
    organizationId: string; teamId: string; viewerId: string; isOrganizationAdmin: boolean
    /** The people whose rows are read. */
    userIds: readonly string[]
    from: Date; to: Date
    accessibleProjectIds: readonly string[]
  },
): Promise<NessieWeek> => {
  const scope = { organizationId: input.organizationId, teamId: input.teamId }
  const viewer = { ...scope, userId: input.viewerId, isOrganizationAdmin: input.isOrganizationAdmin }
  const [events, owners, calendars] = await Promise.all([
    readTeamNessieEvents(db, { ...scope, from: input.from, to: input.to }),
    readNessieCalendarOwners(db, { ...scope, userIds: input.userIds }),
    listNessieCalendars(db, viewer, {
      range: { from: input.from, to: input.to }, accessibleProjectIds: input.accessibleProjectIds,
    }),
  ])
  const names = (event: TeamNessieEvent, userId: string): boolean => event.calendar.ownerKind === 'person'
    ? event.calendar.ownerUserId === userId : event.everyone || event.attendeeUserIds.includes(userId)
  const mine = await presentNessieEvents(
    db, viewer, events.filter((event) => names(event, input.viewerId)), input.accessibleProjectIds)
  const projects = new Set(input.accessibleProjectIds)
  const shared = events.filter((event) => event.calendar.ownerKind !== 'person')
  const times = (event: { startsAt: Date; endsAt: Date }) => ({
    start: event.startsAt.toISOString(), end: event.endsAt.toISOString(),
  })

  return {
    calendars,
    mine,
    personal: (userId) => ({
      keepsTime: owners.has(userId),
      events: events
        .filter((event) => event.calendar.ownerKind === 'person' && event.calendar.ownerUserId === userId)
        .map((event) => {
          const location = whereItIs(event)
          return {
            id: event.id, title: event.title, ...times(event), allDay: false,
            ...(location ? { location } : {}),
            status: 'confirmed', free: false, private: false, away: event.away, declined: false,
            guests: [], guestReplies: [], online: isOnlineEvent({ location }),
            meetingKey: `nessie:${event.id}`,
          }
        }),
    }),
    withShared: (entries) => entries.map((entry) => {
      const userId = entry.row.userId
      const on = shared.filter((event) => names(event, userId))
      if (on.length === 0) return entry
      // Away is told on every row, as a person's own time off is.
      const away = on.filter((event) => event.away).map(times)
      const row = away.length === 0 ? entry.row : {
        ...entry.row,
        timeOff: [...entry.row.timeOff, ...away].sort((left, right) => left.start.localeCompare(right.start)),
      }
      const added = on.filter((event) => !event.away).map((event, index): ShownEvent => {
        const titled = event.calendar.ownerKind === 'team' || names(event, input.viewerId)
          || (event.calendar.projectId !== null && projects.has(event.calendar.projectId))
        const base = {
          id: `n${index}`, ...times(event), allDay: false, ...(saidNo(event, userId) ? { free: true as const } : {}),
        }
        const location = whereItIs(event)
        return titled
          ? {
              event: {
                ...base, title: event.title, ...(location ? { location } : {}),
                ...(isOnlineEvent({ location }) ? { online: true as const } : {}),
                // Who it takes time from: it is the team's (or the project's) own to tell its readers.
                ...(event.everyone ? { everyone: true as const } : { people: event.attendeeUserIds }),
                eventId: event.id, kind: event.kind, ...legOf(event),
              },
              meetingKey: `nessie:${event.id}`,
            }
          // A project's event to somebody who cannot open the project: the time is taken, and that is all.
          : { event: base }
        // A row that cannot be read shows the plans the reader may read on their own calendar, and stays
        // unknown beside them. Time that is only busy is not told there: it would say what the row does not.
        // Nor is time that is only free: there is nothing in it to tell.
      }).filter(({ event }) => event.title !== undefined || (row.calendar === 'connected' && !event.free))
      return { ...entry, row, shown: [...entry.shown, ...added] }
    }),
  }
}

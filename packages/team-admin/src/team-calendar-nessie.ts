import type { Prisma, PrismaClient } from '@prisma/client'
import type { NessieCalendar, TeamCalendarPerson } from '@nessie/schemas'

import { isOnlineEvent, type ConnectedCalendarEvent } from './calendar-connections.js'
import { listNessieCalendars, readNessieCalendarOwners, readTeamNessieEvents } from './nessie-calendars.js'
import type { ShownEvent } from './team-calendar-events.js'

/**
 * What calendars kept in Nessie add to the team's week
 * (docs/standards/nessie-calendars.md → "In the team's week"):
 *
 * - **A person's own** is one more of that person's calendars. Its events go
 *   through the same choice as their provider events (`shownEvents`), and a
 *   person who keeps one and has no provider calendar is a person whose time
 *   is known.
 * - **The team's and a project's** take time only from the people an event
 *   names. On each named person's row the event is drawn with its title where
 *   the reader may read that calendar (every member for the team's, people
 *   who can open the project for a project's) and as busy time otherwise.
 *   An `away` event (a holiday) is time away, drawn on every named person's
 *   row whatever that person shows of their calendar, as their time off is.
 * - **The calendars themselves**, as far as the reader may read them, with
 *   their events in the range.
 */

type Db = PrismaClient | Prisma.TransactionClient

export type NessieWeek = {
  /** The person's own Nessie events, as events of their calendar; null when they keep no calendar in Nessie. */
  personal: (userId: string) => ConnectedCalendarEvent[] | null
  /** Each row with the shared events that name its person added. */
  withShared: <T extends { row: TeamCalendarPerson; shown: ShownEvent[] }>(entries: readonly T[]) => T[]
  calendars: NessieCalendar[]
}

export const readNessieWeek = async (
  db: Db,
  input: {
    organizationId: string; teamId: string; viewerId: string
    /** The people whose rows are read. */
    userIds: readonly string[]
    from: Date; to: Date
    accessibleProjectIds: readonly string[]
  },
): Promise<NessieWeek> => {
  const scope = { organizationId: input.organizationId, teamId: input.teamId }
  const [events, owners, calendars] = await Promise.all([
    readTeamNessieEvents(db, { ...scope, from: input.from, to: input.to }),
    readNessieCalendarOwners(db, { ...scope, userIds: input.userIds }),
    listNessieCalendars(db, { ...scope, userId: input.viewerId, isOrganizationAdmin: false }, {
      range: { from: input.from, to: input.to }, accessibleProjectIds: input.accessibleProjectIds,
    }),
  ])
  const projects = new Set(input.accessibleProjectIds)
  const shared = events.filter((event) => event.calendar.ownerKind !== 'person')
  const times = (event: { startsAt: Date; endsAt: Date }) => ({
    start: event.startsAt.toISOString(), end: event.endsAt.toISOString(),
  })

  return {
    calendars,
    personal: (userId) => {
      if (!owners.has(userId)) return null
      return events
        .filter((event) => event.calendar.ownerKind === 'person' && event.calendar.ownerUserId === userId)
        .map((event) => ({
          id: event.id, title: event.title, ...times(event), allDay: false,
          ...(event.location ? { location: event.location } : {}),
          status: 'confirmed', free: false, private: false, away: event.away, declined: false,
          guests: [], guestReplies: [], online: isOnlineEvent(event),
          meetingKey: `nessie:${event.id}`,
        }))
    },
    withShared: (entries) => entries.map((entry) => {
      const userId = entry.row.userId
      const mine = shared.filter((event) => event.everyone || event.attendeeUserIds.includes(userId))
      if (mine.length === 0) return entry
      // Away is told on every row, as a person's own time off is.
      const away = mine.filter((event) => event.away).map(times)
      const row = away.length === 0 ? entry.row : {
        ...entry.row,
        timeOff: [...entry.row.timeOff, ...away].sort((left, right) => left.start.localeCompare(right.start)),
      }
      // A meeting is drawn only on a row whose calendar is shown: an unknown row stays unknown.
      if (row.calendar !== 'connected') return { ...entry, row }
      const added = mine.filter((event) => !event.away).map((event, index): ShownEvent => {
        const titled = event.calendar.ownerKind === 'team'
          || (event.calendar.projectId !== null && projects.has(event.calendar.projectId))
        const base = { id: `n${index}`, ...times(event), allDay: false }
        return titled
          ? {
              event: {
                ...base, title: event.title, ...(event.location ? { location: event.location } : {}),
                ...(isOnlineEvent(event) ? { online: true as const } : {}),
                // Who it takes time from: it is the team's (or the project's) own to tell its readers.
                ...(event.everyone ? { everyone: true as const } : { people: event.attendeeUserIds }),
              },
              meetingKey: `nessie:${event.id}`,
            }
          // A project's event to somebody who cannot open the project: the time is taken, and that is all.
          : { event: base }
      })
      return { ...entry, row, shown: [...entry.shown, ...added] }
    }),
  }
}

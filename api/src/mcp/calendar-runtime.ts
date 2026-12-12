import type {
  AuthorizedActionContext, CalendarVisibility, MeetingCreate, NessieCalendarCreate, NessieEventWrite, WorkingWeek,
} from '@nessie/schemas'

import { setOwnTimeZone } from '../services/person-time-zone.js'

import {
  createCalendarForPerson,
  createEventForPerson,
  listCalendarsForPerson,
  removeCalendarForPerson,
  removeEventForPerson,
  renameCalendarForPerson,
  updateEventForPerson,
} from '../services/nessie-calendars.js'
import {
  addOwnTimeOff,
  readOwnAvailability,
  readTeamWeekForPerson,
  removeOwnTimeOff,
  scheduleMeetingForPerson,
  setOwnCalendarSharing,
  setOwnWorkingHours,
  type TeamCalendarServiceDeps,
  type TeamCalendarServiceOptions,
} from '../services/team-calendar.js'

/**
 * What the calendar tools are built with: the functions the Calendar page's
 * routes call, closed over the process's own dependencies by the composition
 * root. A tool never reads the team's week, changes a person's hours or
 * schedules a meeting by a second path (docs/standards/paired-agents.md →
 * "Calendar").
 */
export type McpCalendarRuntime = {
  /** `GET /api/v1/comms/calendar/team-week`'s function. */
  week: (actor: AuthorizedActionContext, query: { from: string; to: string; people: readonly string[] | null }) =>
    ReturnType<typeof readTeamWeekForPerson>
  /** The person's own working hours, time off and what the team sees of their calendar. */
  availability: (actor: AuthorizedActionContext) => ReturnType<typeof readOwnAvailability>
  setWorkingHours: (actor: AuthorizedActionContext, hours: WorkingWeek & { timeZone?: string | undefined }) =>
    ReturnType<typeof setOwnWorkingHours>
  /** The person's own time zone, as Settings › Profile sets it. */
  setTimeZone: (actor: AuthorizedActionContext, timeZone: string) => ReturnType<typeof setOwnTimeZone>
  addTimeOff: (actor: AuthorizedActionContext, stretch: { start: string; end: string }) =>
    ReturnType<typeof addOwnTimeOff>
  removeTimeOff: (actor: AuthorizedActionContext, id: string) => ReturnType<typeof removeOwnTimeOff>
  setSharing: (actor: AuthorizedActionContext, sharing: CalendarVisibility) =>
    ReturnType<typeof setOwnCalendarSharing>
  /** `POST /api/v1/comms/calendar/meetings`'s function. */
  schedule: (actor: AuthorizedActionContext, meeting: MeetingCreate) => ReturnType<typeof scheduleMeetingForPerson>
  /** Calendars kept in Nessie: the `/api/v1/comms/calendars` routes' functions. */
  calendars: {
    list: (actor: AuthorizedActionContext) => ReturnType<typeof listCalendarsForPerson>
    create: (actor: AuthorizedActionContext, input: NessieCalendarCreate) => ReturnType<typeof createCalendarForPerson>
    rename: (actor: AuthorizedActionContext, calendarId: string, name: string) =>
      ReturnType<typeof renameCalendarForPerson>
    remove: (actor: AuthorizedActionContext, calendarId: string) => ReturnType<typeof removeCalendarForPerson>
    createEvent: (actor: AuthorizedActionContext, calendarId: string, input: NessieEventWrite) =>
      ReturnType<typeof createEventForPerson>
    updateEvent: (actor: AuthorizedActionContext, eventId: string, input: NessieEventWrite) =>
      ReturnType<typeof updateEventForPerson>
    removeEvent: (actor: AuthorizedActionContext, eventId: string) => ReturnType<typeof removeEventForPerson>
  }
}

export const createMcpCalendarRuntime = (
  deps: TeamCalendarServiceDeps,
  options: TeamCalendarServiceOptions = {},
): McpCalendarRuntime => ({
  week: (actor, query) => readTeamWeekForPerson(deps, actor, query, options),
  availability: (actor) => readOwnAvailability(deps.prisma, actor),
  setWorkingHours: (actor, hours) => setOwnWorkingHours(deps.prisma, actor, hours),
  setTimeZone: (actor, timeZone) => setOwnTimeZone(deps.prisma, actor, timeZone),
  addTimeOff: (actor, stretch) => addOwnTimeOff(deps.prisma, actor, stretch),
  removeTimeOff: (actor, id) => removeOwnTimeOff(deps.prisma, actor, id),
  setSharing: (actor, sharing) => setOwnCalendarSharing(deps.prisma, actor, sharing),
  schedule: (actor, meeting) => scheduleMeetingForPerson(deps, actor, meeting, options),
  calendars: {
    list: (actor) => listCalendarsForPerson(deps.prisma, actor),
    create: (actor, input) => createCalendarForPerson(deps.prisma, actor, input),
    rename: (actor, calendarId, name) => renameCalendarForPerson(deps.prisma, actor, calendarId, name),
    remove: (actor, calendarId) => removeCalendarForPerson(deps.prisma, actor, calendarId),
    createEvent: (actor, calendarId, input) => createEventForPerson(deps.prisma, actor, calendarId, input),
    updateEvent: (actor, eventId, input) => updateEventForPerson(deps.prisma, actor, eventId, input),
    removeEvent: (actor, eventId) => removeEventForPerson(deps.prisma, actor, eventId),
  },
})

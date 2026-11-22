import type {
  AuthorizedActionContext, CalendarVisibility, MeetingCreate, WorkingHours,
} from '@nessie/schemas'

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
  /** `GET /api/calendar/team-week`'s function. */
  week: (actor: AuthorizedActionContext, query: { from: string; to: string; people: readonly string[] | null }) =>
    ReturnType<typeof readTeamWeekForPerson>
  /** The person's own working hours, time off and what the team sees of their calendar. */
  availability: (actor: AuthorizedActionContext) => ReturnType<typeof readOwnAvailability>
  setWorkingHours: (actor: AuthorizedActionContext, hours: WorkingHours) => ReturnType<typeof setOwnWorkingHours>
  addTimeOff: (actor: AuthorizedActionContext, stretch: { start: string; end: string }) =>
    ReturnType<typeof addOwnTimeOff>
  removeTimeOff: (actor: AuthorizedActionContext, id: string) => ReturnType<typeof removeOwnTimeOff>
  setSharing: (actor: AuthorizedActionContext, sharing: CalendarVisibility) =>
    ReturnType<typeof setOwnCalendarSharing>
  /** `POST /api/calendar/meetings`'s function. */
  schedule: (actor: AuthorizedActionContext, meeting: MeetingCreate) => ReturnType<typeof scheduleMeetingForPerson>
}

export const createMcpCalendarRuntime = (
  deps: TeamCalendarServiceDeps,
  options: TeamCalendarServiceOptions = {},
): McpCalendarRuntime => ({
  week: (actor, query) => readTeamWeekForPerson(deps, actor, query, options),
  availability: (actor) => readOwnAvailability(deps.prisma, actor),
  setWorkingHours: (actor, hours) => setOwnWorkingHours(deps.prisma, actor, hours),
  addTimeOff: (actor, stretch) => addOwnTimeOff(deps.prisma, actor, stretch),
  removeTimeOff: (actor, id) => removeOwnTimeOff(deps.prisma, actor, id),
  setSharing: (actor, sharing) => setOwnCalendarSharing(deps.prisma, actor, sharing),
  schedule: (actor, meeting) => scheduleMeetingForPerson(deps, actor, meeting, options),
})

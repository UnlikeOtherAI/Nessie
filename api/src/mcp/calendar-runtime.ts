import type {
  AuthorizedActionContext, CalendarCopy, CalendarLinkedQuery, CalendarPublish, CalendarVisibility, MeetingCreate,
  NessieCalendarChange, NessieCalendarCreate, NessieEventAnswerWrite, NessieEventPatch, NessieEventProgressWrite,
  NessieEventScope, NessieEventWrite, WorkingWeek,
} from '@nessie/schemas'

import {
  answerForPerson, bookablesForPerson, copyForPerson, crewsForPerson, listLinkedForPerson, placesForPerson,
  progressForPerson, publishForPerson, readEventForPerson, readScheduleForPerson, takePlaceForPerson,
  type CalendarResourceService, type CalendarScheduleServiceDeps,
} from '../services/calendar-schedule.js'
import {
  changeCalendarForPerson,
  createCalendarForPerson,
  createEventForPerson,
  listCalendarsForPerson,
  patchEventForPerson,
  removeCalendarForPerson,
  removeEventForPerson,
} from '../services/nessie-calendars.js'
import { setOwnTimeZone } from '../services/person-time-zone.js'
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

type Actor = AuthorizedActionContext

/** One kind of thing a team plans with, with the process's dependencies already given. */
type BoundResource<Service> = Service extends CalendarResourceService<infer Row, infer Write, infer Patch> ? {
  create: (actor: Actor, input: Write) => ReturnType<CalendarResourceService<Row, Write, Patch>['create']>
  patch: (actor: Actor, id: string, input: Patch) => ReturnType<CalendarResourceService<Row, Write, Patch>['patch']>
  remove: (actor: Actor, id: string) => ReturnType<CalendarResourceService<Row, Write, Patch>['remove']>
} : never

/**
 * What the calendar tools are built with: the functions the Calendar page's
 * routes call, closed over the process's own dependencies by the composition
 * root. A tool never reads the team's week, changes a person's hours or
 * schedules a meeting by a second path (docs/standards/paired-agents.md →
 * "Calendar").
 */
export type McpCalendarRuntime = {
  /** `GET /api/v1/comms/calendar/team-week`'s function. */
  week: (actor: Actor, query: { from: string; to: string; people: readonly string[] | null }) =>
    ReturnType<typeof readTeamWeekForPerson>
  /** The person's own working hours, time off and what the team sees of their calendar. */
  availability: (actor: Actor) => ReturnType<typeof readOwnAvailability>
  setWorkingHours: (actor: Actor, hours: WorkingWeek & { timeZone?: string | undefined }) =>
    ReturnType<typeof setOwnWorkingHours>
  /** The person's own time zone, as Settings › Profile sets it. */
  setTimeZone: (actor: Actor, timeZone: string) => ReturnType<typeof setOwnTimeZone>
  addTimeOff: (actor: Actor, stretch: { start: string; end: string }) => ReturnType<typeof addOwnTimeOff>
  removeTimeOff: (actor: Actor, id: string) => ReturnType<typeof removeOwnTimeOff>
  setSharing: (actor: Actor, sharing: CalendarVisibility) => ReturnType<typeof setOwnCalendarSharing>
  /** `POST /api/v1/comms/calendar/meetings`'s function. */
  scheduleMeeting: (actor: Actor, meeting: MeetingCreate) => ReturnType<typeof scheduleMeetingForPerson>
  /** Calendars kept in Nessie: the `/api/v1/comms/calendars` routes' functions. */
  calendars: {
    list: (actor: Actor) => ReturnType<typeof listCalendarsForPerson>
    create: (actor: Actor, input: NessieCalendarCreate) => ReturnType<typeof createCalendarForPerson>
    change: (
      actor: Actor, calendarId: string, input: NessieCalendarChange,
    ) => ReturnType<typeof changeCalendarForPerson>
    remove: (actor: Actor, calendarId: string) => ReturnType<typeof removeCalendarForPerson>
    createEvent: (actor: Actor, calendarId: string, input: NessieEventWrite) => ReturnType<typeof createEventForPerson>
    patchEvent: (actor: Actor, eventId: string, input: NessieEventPatch) => ReturnType<typeof patchEventForPerson>
    removeEvent: (actor: Actor, eventId: string, scope: NessieEventScope) => ReturnType<typeof removeEventForPerson>
  }
  /** Planning on them: the schedule, crew, place and bookable routes' functions. */
  schedule: {
    read: (actor: Actor, range: { from: string; to: string }) => ReturnType<typeof readScheduleForPerson>
    event: (actor: Actor, eventId: string) => ReturnType<typeof readEventForPerson>
    linked: (actor: Actor, query: CalendarLinkedQuery) => ReturnType<typeof listLinkedForPerson>
    publish: (actor: Actor, input: CalendarPublish) => ReturnType<typeof publishForPerson>
    copy: (actor: Actor, input: CalendarCopy) => ReturnType<typeof copyForPerson>
    answer: (actor: Actor, eventId: string, input: NessieEventAnswerWrite) => ReturnType<typeof answerForPerson>
    progress: (actor: Actor, eventId: string, input: NessieEventProgressWrite) => ReturnType<typeof progressForPerson>
    take: (actor: Actor, eventId: string) => ReturnType<typeof takePlaceForPerson>
    crews: BoundResource<typeof crewsForPerson>
    places: BoundResource<typeof placesForPerson>
    bookables: BoundResource<typeof bookablesForPerson>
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
  scheduleMeeting: (actor, meeting) => scheduleMeetingForPerson(deps, actor, meeting, options),
  calendars: {
    list: (actor) => listCalendarsForPerson(deps.prisma, actor),
    create: (actor, input) => createCalendarForPerson(deps.prisma, actor, input),
    change: (actor, calendarId, input) => changeCalendarForPerson(deps.prisma, actor, calendarId, input),
    remove: (actor, calendarId) => removeCalendarForPerson(deps.prisma, actor, calendarId),
    createEvent: (actor, calendarId, input) => createEventForPerson(deps.prisma, actor, calendarId, input),
    patchEvent: (actor, eventId, input) => patchEventForPerson(deps.prisma, actor, eventId, input),
    removeEvent: (actor, eventId, scope) => removeEventForPerson(deps.prisma, actor, eventId, scope),
  },
  schedule: scheduleRuntime(deps),
})

const scheduleRuntime = (deps: CalendarScheduleServiceDeps): McpCalendarRuntime['schedule'] => ({
  read: (actor, range) => readScheduleForPerson(deps, actor, range),
  event: (actor, eventId) => readEventForPerson(deps, actor, eventId),
  linked: (actor, query) => listLinkedForPerson(deps, actor, query),
  publish: (actor, input) => publishForPerson(deps, actor, input),
  copy: (actor, input) => copyForPerson(deps, actor, input),
  answer: (actor, eventId, input) => answerForPerson(deps, actor, eventId, input),
  progress: (actor, eventId, input) => progressForPerson(deps, actor, eventId, input),
  take: (actor, eventId) => takePlaceForPerson(deps, actor, eventId),
  crews: {
    create: (actor, input) => crewsForPerson.create(deps, actor, input),
    patch: (actor, id, input) => crewsForPerson.patch(deps, actor, id, input),
    remove: (actor, id) => crewsForPerson.remove(deps, actor, id),
  },
  places: {
    create: (actor, input) => placesForPerson.create(deps, actor, input),
    patch: (actor, id, input) => placesForPerson.patch(deps, actor, id, input),
    remove: (actor, id) => placesForPerson.remove(deps, actor, id),
  },
  bookables: {
    create: (actor, input) => bookablesForPerson.create(deps, actor, input),
    patch: (actor, id, input) => bookablesForPerson.patch(deps, actor, id, input),
    remove: (actor, id) => bookablesForPerson.remove(deps, actor, id),
  },
})

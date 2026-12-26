import type { UoaAssuranceResolver } from '@nessie/runtime'
import {
  candidateChecks, checkedAgainst, markRepeatedChecks, scheduleChecks, zonedClockOf, zonedDaysBetween,
  type AuthorizedActionContext, type CalendarCopy, type CalendarPublish, type CalendarSchedule,
  type CalendarSchedulePerson, type CalendarTravelTime, type CalendarTried, type CalendarTry, type NessieCalendarEvent,
} from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'

import {
  canReadCalendar, findScheduleCalendar, inViewerTeam, mayPlan, NESSIE_CALENDAR_FIELDS, readerMayChange,
  type NessieCalendarDb, type NessieCalendarViewer,
} from './nessie-calendar-access.js'
import { tellPeopleOfChanges } from './nessie-calendar-alerts.js'
import { inCalendarTransaction } from './nessie-calendar-events.js'
import { syncJourneys, travelOfJourney, type ShiftTravel } from './nessie-calendar-journeys.js'
import { NESSIE_EVENT_FIELDS, presentNessieEvents, readAllNessieEvents, type NessieEventRow } from './nessie-calendar-present.js'
import { readCalendarResources } from './nessie-calendar-resources.js'
import { copyEvents, timesMovedByDays } from './nessie-calendar-series.js'
import { listNessieCalendars } from './nessie-calendars.js'
import { readTimeOff, readWorkingHours } from './person-availability.js'
import { readPersonColours } from './person-settings.js'
import { readTimeZone } from './person-time-zone.js'
import { listAccessibleProjectIds } from './project-structure.js'
import { currentTeamPeople, TeamCalendarAccessError } from './team-calendar-people.js'

/**
 * Planning a team's work (docs/standards/nessie-calendars.md → "Shifts"): the
 * read the Shifts page draws, publishing what was planned, and planning a
 * range again from an earlier one.
 */

export type CalendarScheduleDeps = { prisma: PrismaClient; assuranceResolver?: UoaAssuranceResolver }

/** The team's people with the hours they work and the time they are away, the reader first. */
export const readSchedulePeople = async (
  deps: CalendarScheduleDeps,
  input: { actorContext: AuthorizedActionContext; viewer: NessieCalendarViewer; from: Date; to: Date },
): Promise<CalendarSchedulePerson[]> => {
  const { viewer } = input
  const team = inViewerTeam(viewer)
  const people = await currentTeamPeople(deps.prisma, input.actorContext, team, deps.assuranceResolver)
  if (!people.some((person) => person.userId === viewer.userId)) throw new TeamCalendarAccessError('denied')
  const userIds = people.map((person) => person.userId)
  const [colours, hours, timeOff] = await Promise.all([
    readPersonColours(deps.prisma, { organizationId: team.organizationId, userIds }),
    readWorkingHours(deps.prisma, { ...team, userIds }),
    readTimeOff(deps.prisma, { organizationId: team.organizationId, userIds, from: input.from, to: input.to }),
  ])
  return people
    .map((person) => ({
      userId: person.userId, displayName: person.displayName, self: person.userId === viewer.userId,
      colour: colours.get(person.userId) ?? null,
      workingHours: hours.get(person.userId) ?? null,
      // Which stretch of whose list it is stays with its owner.
      timeOff: (timeOff.get(person.userId) ?? []).map(({ start, end }) => ({ start, end })),
    }))
    .sort((left, right) => Number(right.self) - Number(left.self))
}

/**
 * How long the way between the team's places last took: the latest journey
 * between each two of them, in the last year. It fills in the next one and
 * says when two shifts are too close together. A journey on somebody else's own
 * calendar is theirs, and teaches nobody anything.
 */
export const readTravelTimes = async (
  db: NessieCalendarDb, viewer: Pick<NessieCalendarViewer, 'organizationId' | 'teamId' | 'userId'>,
  now: Date = new Date(),
): Promise<CalendarTravelTime[]> => {
  const rows = await db.nessieCalendarEvent.findMany({
    where: {
      ...inViewerTeam(viewer), kind: 'journey', placeId: { not: null }, fromPlaceId: { not: null },
      startsAt: { gt: new Date(now.getTime() - 366 * 24 * 60 * 60 * 1000) },
      calendar: { OR: [{ ownerKind: { not: 'person' } }, { ownerUserId: viewer.userId }] },
    },
    orderBy: { updatedAt: 'desc' }, take: 2000,
    select: { placeId: true, fromPlaceId: true, startsAt: true, endsAt: true, distanceKm: true },
  })
  const latest = new Map<string, CalendarTravelTime>()
  for (const row of rows) {
    const [left, right] = [row.fromPlaceId!, row.placeId!].sort() as [string, string]
    const key = `${left}:${right}`
    if (left === right || latest.has(key)) continue
    latest.set(key, {
      fromPlaceId: left, toPlaceId: right, distanceKm: row.distanceKm,
      minutes: Math.round((row.endsAt.getTime() - row.startsAt.getTime()) / 60_000),
    })
  }
  return [...latest.values()]
}

/** What the checks look at beyond a range: rest and clashes reach over its edges. */
const CHECK_MARGIN_MS = 24 * 60 * 60 * 1000

export const readCalendarSchedule = async (
  deps: CalendarScheduleDeps,
  input: { actorContext: AuthorizedActionContext; viewer: NessieCalendarViewer; from: Date; to: Date },
): Promise<CalendarSchedule> => {
  const { viewer } = input
  const wide = {
    from: new Date(input.from.getTime() - CHECK_MARGIN_MS), to: new Date(input.to.getTime() + CHECK_MARGIN_MS),
  }
  const projects = await listAccessibleProjectIds(deps.prisma, viewer)
  const [people, calendars, resources, travel, schedule] = await Promise.all([
    readSchedulePeople(deps, { ...input, ...wide }),
    listNessieCalendars(deps.prisma, viewer, { range: wide, accessibleProjectIds: projects, drafts: true }),
    readCalendarResources(deps.prisma, viewer),
    readTravelTimes(deps.prisma, viewer),
    findScheduleCalendar(deps.prisma, viewer),
  ])
  const shared = calendars.filter((calendar) => calendar.kind !== 'person')
  const listed = new Set(shared.map((calendar) => calendar.id))
  const named = await presentNessieEvents(deps.prisma, viewer, await readAllNessieEvents(deps.prisma, {
    ...inViewerTeam(viewer), draft: false, startsAt: { lt: wide.to }, endsAt: { gt: wide.from },
    calendar: { ownerKind: 'project' }, calendarId: { notIn: [...listed] },
    OR: [{ everyone: true }, { attendeeUserIds: { has: viewer.userId } }],
  }), projects)
  const inRange = (event: NessieCalendarEvent) =>
    Date.parse(event.start) < input.to.getTime() && Date.parse(event.end) > input.from.getTime()
  const events = [...shared.flatMap((calendar) => calendar.events), ...named]
  const shown = new Set(events.filter(inRange).map((event) => event.id))
  const checks = markRepeatedChecks(scheduleChecks({ events, people, bookables: resources.bookables, travel })
    .filter((check) => shown.has(check.eventId)), events)
  return {
    from: input.from.toISOString(),
    to: input.to.toISOString(),
    canPlan: await mayPlan(deps.prisma, viewer),
    scheduleCalendarId: schedule?.id ?? null,
    people: people.map((person) => ({ ...person, timeOff: person.timeOff.filter((stretch) =>
      Date.parse(stretch.start) < input.to.getTime() && Date.parse(stretch.end) > input.from.getTime()) })),
    calendars: shared.map((calendar) => ({ ...calendar, events: calendar.events.filter(inRange) })),
    mine: named.filter(inRange),
    ...resources,
    travel,
    checks,
    against: checkedAgainst(checks, events, shown),
  }
}

/**
 * What a shift or journey would run into if it were planned as `plan` says,
 * from what this reader may see. Nothing is saved. People's own connected
 * calendars are not asked, as for the schedule itself.
 */
export const tryCalendarPlan = async (
  deps: CalendarScheduleDeps, input: { actorContext: AuthorizedActionContext; viewer: NessieCalendarViewer },
  plan: CalendarTry,
): Promise<CalendarTried> => {
  const around = await readCalendarSchedule(deps, {
    ...input,
    from: new Date(Date.parse(plan.start) - CHECK_MARGIN_MS), to: new Date(Date.parse(plan.end) + CHECK_MARGIN_MS),
  })
  const events = [...around.calendars.flatMap((calendar) => calendar.events), ...around.mine]
  const place = around.places.find((entry) => entry.id === plan.placeId)
  const checks = candidateChecks({
    id: plan.eventId ?? 'new', calendarId: around.scheduleCalendarId ?? 'schedule', title: '', away: false,
    kind: plan.kind, start: plan.start, end: plan.end, allDay: plan.allDay, everyone: plan.everyone,
    attendees: plan.everyone ? [] : plan.attendees,
    ...(place ? { place: { id: place.id, name: place.name, address: place.address } } : {}),
    bookables: around.bookables.filter((entry) => plan.bookableIds.includes(entry.id))
      .map(({ id, name, kind }) => ({ id, name, kind })),
  }, { events, people: around.people, bookables: around.bookables, travel: around.travel })
  return { checks, events: checkedAgainst(checks, events) }
}

/** The calendars of the team this person may change, as the ids a range write is held to. */
const changeableCalendarIds = async (tx: Prisma.TransactionClient, viewer: NessieCalendarViewer): Promise<string[]> => {
  const projects = new Set(await listAccessibleProjectIds(tx, viewer))
  const calendars = await tx.nessieCalendar.findMany({
    where: { ...inViewerTeam(viewer), ownerKind: { not: 'person' } }, select: NESSIE_CALENDAR_FIELDS,
  })
  return calendars.filter((row) => canReadCalendar(row, viewer, projects) && readerMayChange(row, viewer))
    .map((row) => row.id)
}

/**
 * Publish drafts: from now on they take the time of the people they name, and
 * each of those people hears once, however many shifts there are. What the
 * planner may not change is left as it is.
 */
export const publishCalendarDrafts = (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, input: CalendarPublish,
): Promise<{ published: number; told: number }> => inCalendarTransaction(db, async (tx) => {
  const drafts = await readAllNessieEvents(tx, {
    ...inViewerTeam(viewer), draft: true, calendarId: { in: await changeableCalendarIds(tx, viewer) },
    ...('eventIds' in input
      // A shift's journeys go out with it.
      ? { OR: [{ id: { in: input.eventIds } }, { shiftId: { in: input.eventIds } }] }
      : { startsAt: { lt: new Date(input.to) }, endsAt: { gt: new Date(input.from) } }),
  })
  if (drafts.length === 0) return { published: 0, told: 0 }
  const shiftIds = drafts.filter((row) => !row.shiftId).map((row) => row.id)
  await tx.nessieCalendarEvent.updateMany({
    // A journey that starts outside the range goes with the shift inside it, and never without it.
    where: { ...inViewerTeam(viewer), OR: [{ id: { in: shiftIds } }, { shiftId: { in: shiftIds } }] },
    data: { draft: false, publishedAt: new Date(), updatedByUserId: viewer.userId },
  })
  const told = await tellPeopleOfChanges(tx, viewer, drafts.filter((row) => !row.shiftId)
    .map((row) => ({ before: null, after: { ...row, draft: false } })))
  return { published: shiftIds.length, told }
})

/**
 * Plan a range again from an earlier one: its shifts and journeys as drafts,
 * so that the day `from` lands on the day `onto`. The copies are not part of a
 * series and carry nobody's answers.
 */
export const copyCalendarRange = (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, input: CalendarCopy,
): Promise<{ copied: number }> => inCalendarTransaction(db, async (tx) => {
  const { timeZone: zone } = await readTimeZone(tx, {
    organizationId: viewer.organizationId, teamId: viewer.teamId, userId: viewer.userId,
  })
  const days = zonedDaysBetween(
    zonedClockOf(new Date(input.from), zone).date, zonedClockOf(new Date(input.onto), zone).date)
  if (days === 0) return { copied: 0 }
  const from = new Date(input.from)
  const to = new Date(input.to)
  const rows = (await readAllNessieEvents(tx, {
    ...inViewerTeam(viewer), calendarId: { in: await changeableCalendarIds(tx, viewer) },
    kind: { in: ['shift', 'journey'] }, shiftId: null, startsAt: { gte: from, lt: to },
  }))
  if (rows.length === 0) return { copied: 0 }
  const journeys = await tx.nessieCalendarEvent.findMany({
    where: { shiftId: { in: rows.map((row) => row.id) } }, select: NESSIE_EVENT_FIELDS,
  })
  const made = await copyEvents(tx, viewer, rows.map((row) =>
    ({ row, times: timesMovedByDays(row, days, zone), draft: true })))
  for (const [index, copy] of made.entries()) {
    const travel = travelFrom(journeys.filter((journey) => journey.shiftId === rows[index]!.id))
    if (travel) await syncJourneys(tx, viewer, [copy], travel)
  }
  return { copied: made.length }
})

const travelFrom = (journeys: readonly NessieEventRow[]): ShiftTravel | null => {
  if (journeys.length === 0) return null
  const way = (leg: 'there' | 'back') => {
    const journey = journeys.find((row) => row.leg === leg)
    return journey ? travelOfJourney(journey) : null
  }
  return { there: way('there'), back: way('back') }
}

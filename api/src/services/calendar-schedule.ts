import type { UoaAssuranceResolver } from '@nessie/runtime'
import type {
  AuthorizedActionContext, CalendarBookable, CalendarBookablePatch, CalendarBookableWrite, CalendarCopy, CalendarCrew,
  CalendarCrewPatch, CalendarCrewWrite, CalendarLinked, CalendarLinkedQuery, CalendarPlace, CalendarPlacePatch,
  CalendarPlaceWrite, CalendarPublish, CalendarPublished, CalendarSchedule, CalendarTried, CalendarTry,
  NessieEventAnswerWrite, NessieEventDetail, NessieEventProgressWrite,
} from '@nessie/schemas'
import {
  answerNessieEvent, copyCalendarRange, createCalendarBookable, createCalendarCrew, createCalendarPlace,
  listLinkedNessieEvents, patchCalendarBookable, patchCalendarCrew, patchCalendarPlace, progressNessieEvent,
  publishCalendarDrafts, readCalendarSchedule, readNessieEventDetail, removeCalendarBookable, removeCalendarCrew,
  removeCalendarPlace, takeNessieEventPlace, tryCalendarPlan,
} from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'

import { asCalendarPerson, type NessieCalendarOutcome } from './nessie-calendars.js'

/**
 * Planning on the calendars kept in Nessie, each function called as one person
 * in their selected team (docs/standards/nessie-calendars.md → "Shifts"). The
 * page's routes and the paired-agent tools both call these.
 */

export type CalendarScheduleServiceDeps = { prisma: PrismaClient; uoaAssuranceResolver?: UoaAssuranceResolver }
type Actor = AuthorizedActionContext
type Outcome<T> = Promise<NessieCalendarOutcome<T>>

const domainDeps = (deps: CalendarScheduleServiceDeps) =>
  ({ prisma: deps.prisma, assuranceResolver: deps.uoaAssuranceResolver })

export const readScheduleForPerson = (
  deps: CalendarScheduleServiceDeps, actorContext: Actor, range: { from: string; to: string },
): Outcome<CalendarSchedule> => asCalendarPerson(actorContext, (viewer) => readCalendarSchedule(
  domainDeps(deps), { actorContext, viewer, from: new Date(range.from), to: new Date(range.to) }))

export const tryPlanForPerson = (
  deps: CalendarScheduleServiceDeps, actorContext: Actor, input: CalendarTry,
): Outcome<CalendarTried> => asCalendarPerson(actorContext, (viewer) =>
  tryCalendarPlan(domainDeps(deps), { actorContext, viewer }, input))

export const readEventForPerson = (
  deps: CalendarScheduleServiceDeps, actorContext: Actor, eventId: string,
): Outcome<NessieEventDetail> => asCalendarPerson(actorContext, (viewer) =>
  readNessieEventDetail(domainDeps(deps), { actorContext, viewer }, eventId))

export const listLinkedForPerson = (
  deps: CalendarScheduleServiceDeps, actorContext: Actor, query: CalendarLinkedQuery,
): Outcome<CalendarLinked> => asCalendarPerson(actorContext, (viewer) =>
  listLinkedNessieEvents(domainDeps(deps), { actorContext, viewer }, query))

export const publishForPerson = (
  deps: CalendarScheduleServiceDeps, actorContext: Actor, input: CalendarPublish,
): Outcome<CalendarPublished> =>
  asCalendarPerson(actorContext, (viewer) => publishCalendarDrafts(deps.prisma, viewer, input))

export const copyForPerson = (
  deps: CalendarScheduleServiceDeps, actorContext: Actor, input: CalendarCopy,
): Outcome<{ copied: number }> =>
  asCalendarPerson(actorContext, (viewer) => copyCalendarRange(deps.prisma, viewer, input))

export const answerForPerson = (
  deps: CalendarScheduleServiceDeps, actorContext: Actor, eventId: string, input: NessieEventAnswerWrite,
): Outcome<{ id: string }> => asCalendarPerson(actorContext, async (viewer) => {
  await answerNessieEvent(deps.prisma, viewer, eventId, input)
  return { id: eventId }
})

export const progressForPerson = (
  deps: CalendarScheduleServiceDeps, actorContext: Actor, eventId: string, input: NessieEventProgressWrite,
): Outcome<{ id: string }> => asCalendarPerson(actorContext, async (viewer) => {
  await progressNessieEvent(deps.prisma, viewer, eventId, input)
  return { id: eventId }
})

export const takePlaceForPerson = (
  deps: CalendarScheduleServiceDeps, actorContext: Actor, eventId: string,
): Outcome<{ id: string }> => asCalendarPerson(actorContext, async (viewer) => {
  await takeNessieEventPlace(deps.prisma, viewer, eventId)
  return { id: eventId }
})

/** One kind of thing a team plans with, written the same three ways as the others. */
export type CalendarResourceService<Row, Write, Patch> = {
  create: (deps: CalendarScheduleServiceDeps, actor: Actor, input: Write) => Outcome<Row>
  patch: (deps: CalendarScheduleServiceDeps, actor: Actor, id: string, input: Patch) => Outcome<Row>
  remove: (deps: CalendarScheduleServiceDeps, actor: Actor, id: string) => Outcome<{ id: string }>
}

export const crewsForPerson: CalendarResourceService<CalendarCrew, CalendarCrewWrite, CalendarCrewPatch> = {
  create: (deps, actor, input) => asCalendarPerson(actor, (viewer) => createCalendarCrew(deps.prisma, viewer, input)),
  patch: (deps, actor, id, input) =>
    asCalendarPerson(actor, (viewer) => patchCalendarCrew(deps.prisma, viewer, id, input)),
  remove: (deps, actor, id) => asCalendarPerson(actor, async (viewer) => {
    await removeCalendarCrew(deps.prisma, viewer, id)
    return { id }
  }),
}

export const placesForPerson: CalendarResourceService<CalendarPlace, CalendarPlaceWrite, CalendarPlacePatch> = {
  create: (deps, actor, input) => asCalendarPerson(actor, (viewer) => createCalendarPlace(deps.prisma, viewer, input)),
  patch: (deps, actor, id, input) =>
    asCalendarPerson(actor, (viewer) => patchCalendarPlace(deps.prisma, viewer, id, input)),
  remove: (deps, actor, id) => asCalendarPerson(actor, async (viewer) => {
    await removeCalendarPlace(deps.prisma, viewer, id)
    return { id }
  }),
}

export const bookablesForPerson: CalendarResourceService<
  CalendarBookable, CalendarBookableWrite, CalendarBookablePatch
> = {
  create: (deps, actor, input) =>
    asCalendarPerson(actor, (viewer) => createCalendarBookable(deps.prisma, viewer, input)),
  patch: (deps, actor, id, input) => asCalendarPerson(actor, (viewer) =>
    patchCalendarBookable(deps.prisma, viewer, id, input)),
  remove: (deps, actor, id) => asCalendarPerson(actor, async (viewer) => {
    await removeCalendarBookable(deps.prisma, viewer, id)
    return { id }
  }),
}

import type { PrismaClient } from '@prisma/client'
import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import {
  isAdminActor,
  type AuthorizedActionContext,
  type NessieCalendarChange,
  type NessieCalendarCreate,
  type NessieCalendarEvent,
  type NessieCalendarList,
  type NessieEventPatch,
  type NessieEventScope,
  type NessieEventWrite,
} from '@nessie/schemas'
import {
  changeNessieCalendar,
  createNessieCalendar,
  createNessieEvent,
  listNessieCalendars,
  listUserCalendarAccounts,
  NessieCalendarError,
  patchNessieEvent,
  removeNessieCalendar,
  removeNessieEvent,
  updateNessieEvent,
  type NessieCalendarRefusal,
  type NessieCalendarViewer,
  TeamCalendarAccessError,
} from '@nessie/team-admin'

/**
 * Calendars kept in Nessie, each function called as one person in their
 * selected team (docs/standards/nessie-calendars.md). The page's routes and
 * the paired-agent tools both call these, so a program signed in as a person
 * reads and changes exactly what that person does on the page.
 */

export type NessieCalendarOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; reason: NessieCalendarRefusal | 'team_required' | 'unavailable'; message: string }

const viewerOf = (actorContext: AuthorizedActionContext): NessieCalendarViewer => ({
  isOrganizationAdmin: isAdminActor(actorContext),
  organizationId: actorContext.tenant.organizationId,
  teamId: selectedTeamIdOf(actorContext.tenant),
  userId: actorContext.actor.actorId,
})

/** Run one of the calendar's functions as this person, with its refusals told apart from failures. */
export const asCalendarPerson = async <T>(
  actorContext: AuthorizedActionContext,
  run: (viewer: NessieCalendarViewer) => Promise<T>,
): Promise<NessieCalendarOutcome<T>> => {
  if (!isSelectedTeam(actorContext.tenant.teamId)) {
    return { ok: false, reason: 'team_required', message: 'Choose a team to use its calendars.' }
  }
  try {
    return { ok: true, value: await run(viewerOf(actorContext)) }
  } catch (error) {
    if (error instanceof NessieCalendarError) return { ok: false, reason: error.code, message: error.message }
    if (error instanceof TeamCalendarAccessError) {
      return { ok: false, reason: error.status === 'denied' ? 'forbidden' : 'unavailable', message: error.message }
    }
    throw error
  }
}

/**
 * The person's Calendars list: their own provider accounts in this team and
 * the calendars kept in Nessie they may read, without events.
 * `GET /api/v1/comms/calendars`'s function.
 */
export const listCalendarsForPerson = (
  prisma: PrismaClient, actorContext: AuthorizedActionContext,
): Promise<NessieCalendarOutcome<NessieCalendarList>> =>
  asCalendarPerson(actorContext, async (viewer) => {
    const [accounts, calendars] = await Promise.all([
      listUserCalendarAccounts(prisma, viewer),
      listNessieCalendars(prisma, viewer),
    ])
    return { accounts, calendars }
  })

export const createCalendarForPerson = (
  prisma: PrismaClient, actorContext: AuthorizedActionContext, input: NessieCalendarCreate,
): Promise<NessieCalendarOutcome<{ id: string }>> =>
  asCalendarPerson(actorContext, (viewer) => createNessieCalendar(prisma, viewer, input))

/** Rename a calendar, or say who may change it. */
export const changeCalendarForPerson = (
  prisma: PrismaClient, actorContext: AuthorizedActionContext, calendarId: string, change: NessieCalendarChange,
): Promise<NessieCalendarOutcome<{ id: string }>> =>
  asCalendarPerson(actorContext, async (viewer) => {
    await changeNessieCalendar(prisma, viewer, calendarId, change)
    return { id: calendarId }
  })

export const removeCalendarForPerson = (
  prisma: PrismaClient, actorContext: AuthorizedActionContext, calendarId: string,
): Promise<NessieCalendarOutcome<{ id: string }>> =>
  asCalendarPerson(actorContext, async (viewer) => {
    await removeNessieCalendar(prisma, viewer, calendarId)
    return { id: calendarId }
  })

export const createEventForPerson = (
  prisma: PrismaClient, actorContext: AuthorizedActionContext, calendarId: string, input: NessieEventWrite,
): Promise<NessieCalendarOutcome<NessieCalendarEvent>> =>
  asCalendarPerson(actorContext, (viewer) => createNessieEvent(prisma, viewer, calendarId, input))

export const updateEventForPerson = (
  prisma: PrismaClient, actorContext: AuthorizedActionContext, eventId: string, input: NessieEventWrite,
): Promise<NessieCalendarOutcome<NessieCalendarEvent>> =>
  asCalendarPerson(actorContext, (viewer) => updateNessieEvent(prisma, viewer, eventId, input))

/** Change part of an event, for it alone, for it and later ones of its series, or for all of them. */
export const patchEventForPerson = (
  prisma: PrismaClient, actorContext: AuthorizedActionContext, eventId: string, patch: NessieEventPatch,
): Promise<NessieCalendarOutcome<NessieCalendarEvent>> =>
  asCalendarPerson(actorContext, (viewer) => patchNessieEvent(prisma, viewer, eventId, patch))

export const removeEventForPerson = (
  prisma: PrismaClient, actorContext: AuthorizedActionContext, eventId: string, scope: NessieEventScope = 'one',
): Promise<NessieCalendarOutcome<{ id: string }>> =>
  asCalendarPerson(actorContext, async (viewer) => {
    await removeNessieEvent(prisma, viewer, eventId, scope)
    return { id: eventId }
  })

import type { PrismaClient } from '@prisma/client'
import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import {
  isAdminActor,
  type AuthorizedActionContext,
  type NessieCalendarCreate,
  type NessieCalendarEvent,
  type NessieCalendarList,
  type NessieEventWrite,
} from '@nessie/schemas'
import {
  createNessieCalendar,
  createNessieEvent,
  listNessieCalendars,
  listUserCalendarAccounts,
  NessieCalendarError,
  removeNessieCalendar,
  removeNessieEvent,
  renameNessieCalendar,
  updateNessieEvent,
  type NessieCalendarRefusal,
  type NessieCalendarViewer,
} from '@nessie/team-admin'

/**
 * Calendars kept in Nessie, each function called as one person in their
 * selected team (docs/standards/nessie-calendars.md). The page's routes and
 * the paired-agent tools both call these, so a program signed in as a person
 * reads and changes exactly what that person does on the page.
 */

export type NessieCalendarOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; reason: NessieCalendarRefusal | 'team_required'; message: string }

const viewerOf = (actorContext: AuthorizedActionContext): NessieCalendarViewer => ({
  isOrganizationAdmin: isAdminActor(actorContext),
  organizationId: actorContext.tenant.organizationId,
  teamId: selectedTeamIdOf(actorContext.tenant),
  userId: actorContext.actor.actorId,
})

const asPerson = async <T>(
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
  asPerson(actorContext, async (viewer) => {
    const [accounts, calendars] = await Promise.all([
      listUserCalendarAccounts(prisma, viewer),
      listNessieCalendars(prisma, viewer),
    ])
    return { accounts, calendars }
  })

export const createCalendarForPerson = (
  prisma: PrismaClient, actorContext: AuthorizedActionContext, input: NessieCalendarCreate,
): Promise<NessieCalendarOutcome<{ id: string }>> =>
  asPerson(actorContext, (viewer) => createNessieCalendar(prisma, viewer, input))

export const renameCalendarForPerson = (
  prisma: PrismaClient, actorContext: AuthorizedActionContext, calendarId: string, name: string,
): Promise<NessieCalendarOutcome<{ id: string }>> =>
  asPerson(actorContext, async (viewer) => {
    await renameNessieCalendar(prisma, viewer, calendarId, name)
    return { id: calendarId }
  })

export const removeCalendarForPerson = (
  prisma: PrismaClient, actorContext: AuthorizedActionContext, calendarId: string,
): Promise<NessieCalendarOutcome<{ id: string }>> =>
  asPerson(actorContext, async (viewer) => {
    await removeNessieCalendar(prisma, viewer, calendarId)
    return { id: calendarId }
  })

export const createEventForPerson = (
  prisma: PrismaClient, actorContext: AuthorizedActionContext, calendarId: string, input: NessieEventWrite,
): Promise<NessieCalendarOutcome<NessieCalendarEvent>> =>
  asPerson(actorContext, (viewer) => createNessieEvent(prisma, viewer, calendarId, input))

export const updateEventForPerson = (
  prisma: PrismaClient, actorContext: AuthorizedActionContext, eventId: string, input: NessieEventWrite,
): Promise<NessieCalendarOutcome<NessieCalendarEvent>> =>
  asPerson(actorContext, (viewer) => updateNessieEvent(prisma, viewer, eventId, input))

export const removeEventForPerson = (
  prisma: PrismaClient, actorContext: AuthorizedActionContext, eventId: string,
): Promise<NessieCalendarOutcome<{ id: string }>> =>
  asPerson(actorContext, async (viewer) => {
    await removeNessieEvent(prisma, viewer, eventId)
    return { id: eventId }
  })

import type { NessieCalendarOwner } from '@prisma/client'
import type { NessieCalendar, NessieCalendarChange, NessieCalendarCreate, NessieCalendarEvent } from '@nessie/schemas'

import {
  canReadCalendar, changeableCalendar, inViewerTeam, NESSIE_CALENDAR_FIELDS, NessieCalendarError, readerMayChange,
  refuseOverCalendarLimit, type NessieCalendarDb, type NessieCalendarRow, type NessieCalendarViewer,
} from './nessie-calendar-access.js'
import { tellPeopleOfChanges } from './nessie-calendar-alerts.js'
import { inCalendarTransaction } from './nessie-calendar-events.js'
import { presentNessieEvents, readAllNessieEvents, type NessieEventRow } from './nessie-calendar-present.js'
import { listAccessibleProjectIds } from './project-structure.js'
import { canModifyProject } from './resource-authority.js'

/**
 * Calendars kept in Nessie (docs/standards/nessie-calendars.md): a person's
 * own, the team's, or a project's. Who reads and who changes one is
 * `nessie-calendar-access.ts`; the events are `nessie-calendar-events.ts`.
 */

const ORDER: Record<NessieCalendarOwner, number> = { team: 0, project: 1, person: 2 }

export const presentCalendar = (
  row: NessieCalendarRow, viewer: NessieCalendarViewer, events: NessieCalendarEvent[],
): NessieCalendar => ({
  id: row.id,
  kind: row.ownerKind,
  // The calendar for shifts is named by what it is until somebody names it.
  name: row.ownerKind === 'person' || !row.name ? null : row.name,
  projectId: row.projectId,
  mine: row.ownerKind === 'person',
  canChange: readerMayChange(row, viewer),
  ...(row.schedule ? { schedule: true as const } : {}),
  ...(row.plannersOnly ? { planners: { only: true, userIds: row.plannerUserIds } } : {}),
  events,
})

/** The calendars this person may read, team ones first, then projects', then their own. */
export const readableCalendars = async (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, accessibleProjectIds: readonly string[],
): Promise<NessieCalendarRow[]> => {
  const projects = new Set(accessibleProjectIds)
  const rows = await db.nessieCalendar.findMany({
    where: inViewerTeam(viewer), orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: NESSIE_CALENDAR_FIELDS,
  })
  return rows.filter((row) => canReadCalendar(row, viewer, projects))
    .sort((left, right) => ORDER[left.ownerKind] - ORDER[right.ownerKind])
}

/**
 * The calendars this person may read in their team, each with its events in
 * `range` when one is given. `accessibleProjectIds` is the caller's own answer
 * when it has one (the week read does), so the two never disagree. Drafts are
 * left out unless `drafts` asks for them, and then only on a calendar the
 * reader may change.
 */
export const listNessieCalendars = async (
  db: NessieCalendarDb,
  viewer: NessieCalendarViewer,
  options: { range?: { from: Date; to: Date }; accessibleProjectIds?: readonly string[]; drafts?: boolean } = {},
): Promise<NessieCalendar[]> => {
  const projects = options.accessibleProjectIds ?? await listAccessibleProjectIds(db, viewer)
  const readable = await readableCalendars(db, viewer, projects)
  const changeable = readable.filter((row) => readerMayChange(row, viewer)).map((row) => row.id)
  const events = options.range && readable.length > 0 ? await readAllNessieEvents(db, {
    ...inViewerTeam(viewer),
    startsAt: { lt: options.range.to },
    endsAt: { gt: options.range.from },
    OR: [
      { calendarId: { in: readable.map((row) => row.id) }, draft: false },
      ...(options.drafts ? [{ calendarId: { in: changeable }, draft: true }] : []),
    ],
  }) : []
  const presented = await presentNessieEvents(db, viewer, events, projects)
  return readable.map((row) =>
    presentCalendar(row, viewer, presented.filter((event) => event.calendarId === row.id)))
}

/** Create a calendar: the person's own (once), the team's, or one of a project they can change. */
export const createNessieCalendar = async (
  db: NessieCalendarDb,
  viewer: NessieCalendarViewer,
  input: NessieCalendarCreate,
): Promise<{ id: string }> => {
  const base = { ...inViewerTeam(viewer), createdByUserId: viewer.userId }
  if (input.kind === 'person') {
    const existing = await db.nessieCalendar.findFirst({
      where: { ...inViewerTeam(viewer), ownerUserId: viewer.userId }, select: { id: true, keepsTime: true },
    })
    // Asking twice is the same calendar, not a second one. Asking for one that so far only held planned
    // work is the person saying they keep their time in it.
    if (existing) {
      if (!existing.keepsTime) await db.nessieCalendar.update({ where: { id: existing.id }, data: { keepsTime: true } })
      return { id: existing.id }
    }
    return db.nessieCalendar.create({
      data: { ...base, ownerKind: 'person', ownerUserId: viewer.userId, name: '' }, select: { id: true },
    })
  }
  await refuseOverCalendarLimit(db, viewer)
  if (input.kind === 'project') {
    if (!await canModifyProject(db, viewer, input.projectId)) {
      throw new NessieCalendarError('forbidden', 'You cannot change that project, so you cannot add a calendar to it.')
    }
    return db.nessieCalendar.create({
      data: { ...base, ownerKind: 'project', projectId: input.projectId, name: input.name }, select: { id: true },
    })
  }
  return db.nessieCalendar.create({ data: { ...base, ownerKind: 'team', name: input.name }, select: { id: true } })
}

/**
 * Rename a calendar, or say who may change it. Whoever narrows a calendar to
 * its planners is one of them, so nobody shuts themselves out by turning it on.
 */
export const changeNessieCalendar = async (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, calendarId: string, change: NessieCalendarChange,
): Promise<void> => {
  const calendar = await changeableCalendar(db, viewer, calendarId)
  if (change.name !== undefined && calendar.ownerKind === 'person') {
    throw new NessieCalendarError('invalid', 'Your own calendar has no name to change.')
  }
  if (change.planners && calendar.ownerKind !== 'team') {
    throw new NessieCalendarError('invalid', 'Only a team’s calendar has planners.')
  }
  const planners = change.planners && {
    plannersOnly: change.planners.only,
    plannerUserIds: [...new Set([
      ...change.planners.userIds.map((id) => id.toLowerCase()),
      ...(change.planners.only && !calendar.plannersOnly ? [viewer.userId] : []),
    ])],
  }
  if (planners?.plannersOnly && planners.plannerUserIds.length === 0 && !viewer.isOrganizationAdmin) {
    throw new NessieCalendarError('invalid', 'Name at least one person who may change it.')
  }
  await db.nessieCalendar.update({
    where: { id: calendar.id }, data: { ...(change.name !== undefined ? { name: change.name } : {}), ...planners },
  })
}

export const renameNessieCalendar = (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, calendarId: string, name: string,
): Promise<void> => changeNessieCalendar(db, viewer, calendarId, { name })

/**
 * Remove a calendar and every event on it. There is no way back, so the page
 * asks first, and whoever still had a shift on it hears that it is gone.
 */
export const removeNessieCalendar = (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, calendarId: string,
): Promise<void> => inCalendarTransaction(db, async (tx) => {
  const calendar = await changeableCalendar(tx, viewer, calendarId)
  const planned = await readAllNessieEvents(tx, {
    ...inViewerTeam(viewer), calendarId: calendar.id, draft: false, shiftId: null, kind: { in: ['shift', 'journey'] },
    endsAt: { gt: new Date() },
  })
  await tellPeopleOfChanges(tx, viewer, planned.map((before) => ({ before, after: null })))
  await tx.nessieCalendar.delete({ where: { id: calendar.id } })
})

export type TeamNessieEvent = NessieEventRow & {
  calendar: Pick<NessieCalendarRow, 'ownerKind' | 'ownerUserId' | 'projectId' | 'keepsTime'>
}

/**
 * Every published Nessie event of the team in a range, with what kind of
 * calendar it is on and whose. For the team's week alone, which then decides
 * what each reader may see of each one; never handed to a caller as it is. It
 * reads the range whole: free time is worked out from it, so a missing event
 * would be offered as free.
 */
export const readTeamNessieEvents = async (
  db: NessieCalendarDb,
  input: { organizationId: string; teamId: string; from: Date; to: Date },
): Promise<TeamNessieEvent[]> => {
  const team = { organizationId: input.organizationId, teamId: input.teamId }
  const [calendars, events] = await Promise.all([
    db.nessieCalendar.findMany({ where: team, select: NESSIE_CALENDAR_FIELDS }),
    readAllNessieEvents(db, { ...team, draft: false, startsAt: { lt: input.to }, endsAt: { gt: input.from } }),
  ])
  const calendarOf = new Map(calendars.map((calendar) => [calendar.id, calendar]))
  return events.flatMap((event) => {
    const calendar = calendarOf.get(event.calendarId)
    return calendar ? [{ ...event, calendar }] : []
  })
}

/** The people of the team who keep their time in a personal calendar in Nessie. */
export const readNessieCalendarOwners = async (
  db: NessieCalendarDb,
  input: { organizationId: string; teamId: string; userIds: readonly string[] },
): Promise<Set<string>> => {
  const rows = await db.nessieCalendar.findMany({
    where: {
      organizationId: input.organizationId, teamId: input.teamId, ownerKind: 'person', keepsTime: true,
      ownerUserId: { in: [...input.userIds] },
    },
    select: { ownerUserId: true },
  })
  return new Set(rows.flatMap((row) => (row.ownerUserId ? [row.ownerUserId] : [])))
}

import type { NessieCalendarOwner, Prisma, PrismaClient } from '@prisma/client'
import { NESSIE_CALENDAR_MAX_PER_TEAM } from '@nessie/schemas'

import type { ProjectViewer } from './project-structure.js'
import { canModifyProject } from './resource-authority.js'

/**
 * Who reads and who changes a calendar kept in Nessie
 * (docs/standards/nessie-calendars.md → "Who reads and changes one"). Every
 * function is called as one person in their selected team, and the team is
 * asked first, so nothing of another team's is ever read or written:
 *
 * - **A person's** is read and changed by that person. Teammates see its
 *   events only through the team's week, as far as the person shows their
 *   calendar (`readTeamCalendarWeek`), never as a calendar here.
 * - **The team's** is read by every member and changed by every member, or by
 *   its named planners where the team narrowed that. The organisation's
 *   owners and admins may always change it.
 * - **A project's** is read by people who can open the project and changed by
 *   people who can change it (`canModifyProject`, the rule its boards use).
 *
 * The routes, the paired-agent tools and the agents' own tools all come
 * through here, so there is one implementation of each rule.
 */

export type NessieCalendarDb = PrismaClient | Prisma.TransactionClient
export type NessieCalendarViewer = ProjectViewer

export type NessieCalendarRefusal = 'not_found' | 'forbidden' | 'exists' | 'limit' | 'invalid'

export class NessieCalendarError extends Error {
  constructor(readonly code: NessieCalendarRefusal, message: string) {
    super(message)
    this.name = 'NessieCalendarError'
  }
}

export type NessieCalendarRow = {
  id: string
  ownerKind: NessieCalendarOwner
  ownerUserId: string | null
  projectId: string | null
  name: string
  schedule: boolean
  keepsTime: boolean
  plannersOnly: boolean
  plannerUserIds: string[]
}
export const NESSIE_CALENDAR_FIELDS = {
  id: true, ownerKind: true, ownerUserId: true, projectId: true, name: true, schedule: true, keepsTime: true,
  plannersOnly: true, plannerUserIds: true,
} as const

export const inViewerTeam = (viewer: Pick<NessieCalendarViewer, 'organizationId' | 'teamId'>) =>
  ({ organizationId: viewer.organizationId, teamId: viewer.teamId })

export const canReadCalendar = (
  calendar: Pick<NessieCalendarRow, 'ownerKind' | 'ownerUserId' | 'projectId'>,
  viewer: Pick<NessieCalendarViewer, 'userId'>, projects: ReadonlySet<string>,
): boolean =>
  calendar.ownerKind === 'team' ? true
    : calendar.ownerKind === 'project' ? calendar.projectId !== null && projects.has(calendar.projectId)
      : calendar.ownerUserId === viewer.userId

const isPlanner = (calendar: NessieCalendarRow, viewer: NessieCalendarViewer): boolean =>
  !calendar.plannersOnly || viewer.isOrganizationAdmin || calendar.plannerUserIds.includes(viewer.userId)

/**
 * Whether somebody who may read this calendar may change it. Whoever can open
 * a project can change it (`canModifyProject` asks the same question), so this
 * needs no query for a calendar already known to be readable. A write asks
 * again, live (`changeableCalendar`).
 */
export const readerMayChange = (calendar: NessieCalendarRow, viewer: NessieCalendarViewer): boolean =>
  calendar.ownerKind !== 'team' || isPlanner(calendar, viewer)

const mayChange = async (
  db: NessieCalendarDb, calendar: NessieCalendarRow, viewer: NessieCalendarViewer,
): Promise<boolean> =>
  calendar.ownerKind === 'team' ? isPlanner(calendar, viewer)
    : calendar.ownerKind === 'project'
      ? calendar.projectId !== null && await canModifyProject(db, viewer, calendar.projectId)
      : calendar.ownerUserId === viewer.userId

/** The calendar, when it is in this person's team and they may change it. */
export const changeableCalendar = async (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, calendarId: string,
): Promise<NessieCalendarRow> => {
  const calendar = await db.nessieCalendar.findFirst({
    where: { ...inViewerTeam(viewer), id: calendarId }, select: NESSIE_CALENDAR_FIELDS,
  })
  if (calendar?.ownerKind === 'team' && !isPlanner(calendar, viewer)) {
    // Every member reads the team's calendars, so this one is there and the reason can be told.
    throw new NessieCalendarError('forbidden', 'Only this calendar’s planners can change it.')
  }
  // A calendar of another team, a person's own that is not theirs, and a project's whose project
  // they cannot open are all simply not there: whoever can read one of these can change it.
  if (!calendar || !await mayChange(db, calendar, viewer)) {
    throw new NessieCalendarError('not_found', 'That calendar is not in this team.')
  }
  return calendar
}

export const findScheduleCalendar = (
  db: NessieCalendarDb, viewer: Pick<NessieCalendarViewer, 'organizationId' | 'teamId'>,
): Promise<NessieCalendarRow | null> => db.nessieCalendar.findFirst({
  where: { ...inViewerTeam(viewer), schedule: true }, select: NESSIE_CALENDAR_FIELDS,
})

/** Whether this person may plan: change the calendar the team's shifts go on, or make it. */
export const mayPlan = async (db: NessieCalendarDb, viewer: NessieCalendarViewer): Promise<boolean> => {
  const schedule = await findScheduleCalendar(db, viewer)
  return !schedule || isPlanner(schedule, viewer)
}

export const refuseUnlessPlanner = async (db: NessieCalendarDb, viewer: NessieCalendarViewer): Promise<void> => {
  if (!await mayPlan(db, viewer)) {
    throw new NessieCalendarError('forbidden', 'Only the people who plan this team’s shifts can change that.')
  }
}

export const refuseOverCalendarLimit = async (db: NessieCalendarDb, viewer: NessieCalendarViewer): Promise<void> => {
  const shared = await db.nessieCalendar.count({ where: { ...inViewerTeam(viewer), ownerKind: { not: 'person' } } })
  if (shared >= NESSIE_CALENDAR_MAX_PER_TEAM) {
    throw new NessieCalendarError('limit', `A team keeps at most ${NESSIE_CALENDAR_MAX_PER_TEAM} calendars.`)
  }
}

/** The names a write may use for two calendars that are made with their first event. */
export const NESSIE_CALENDAR_ALIASES = ['schedule', 'mine'] as const
export type NessieCalendarAlias = (typeof NESSIE_CALENDAR_ALIASES)[number]
const isAlias = (value: string): value is NessieCalendarAlias =>
  (NESSIE_CALENDAR_ALIASES as readonly string[]).includes(value)

/**
 * The calendar a new event goes on. `schedule` is the team's calendar for
 * shifts and `mine` the person's own; each is made here the first time it is
 * needed, so nobody sets one up before they can plan anything. A personal
 * calendar made this way does not vouch for its owner's time (`keepsTime`):
 * one planned hour says nothing about the rest of the week.
 */
export const calendarForNewEvent = async (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, calendar: string,
): Promise<NessieCalendarRow> => {
  if (!isAlias(calendar)) return changeableCalendar(db, viewer, calendar)
  const where = calendar === 'schedule'
    ? { ...inViewerTeam(viewer), schedule: true }
    : { ...inViewerTeam(viewer), ownerKind: 'person' as const, ownerUserId: viewer.userId }
  const existing = await db.nessieCalendar.findFirst({ where, select: NESSIE_CALENDAR_FIELDS })
  if (existing) return changeableCalendar(db, viewer, existing.id)
  if (calendar === 'schedule') await refuseOverCalendarLimit(db, viewer)
  // Two first events at the same moment make one calendar: the unique indexes hold it to one.
  await db.nessieCalendar.createMany({
    data: [{
      ...inViewerTeam(viewer), createdByUserId: viewer.userId, name: '',
      ...(calendar === 'schedule'
        ? { ownerKind: 'team' as const, schedule: true }
        : { ownerKind: 'person' as const, ownerUserId: viewer.userId, keepsTime: false }),
    }],
    skipDuplicates: true,
  })
  const made = await db.nessieCalendar.findFirst({ where, select: NESSIE_CALENDAR_FIELDS })
  if (!made) throw new NessieCalendarError('not_found', 'That calendar is not in this team.')
  return made
}

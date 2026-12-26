import { calendarRecordKey, type NessieEventPatch, type NessieEventWrite } from '@nessie/schemas'

import {
  inViewerTeam, NessieCalendarError, type NessieCalendarDb, type NessieCalendarRow, type NessieCalendarViewer,
} from './nessie-calendar-access.js'
import type { NessieEventRow } from './nessie-calendar-present.js'
import { listAccessibleProjectIds } from './project-structure.js'
import { projectTaskVisibilityWhere } from './task-access.js'

/**
 * What a write sets on an event, as columns, and whether the writer may link
 * it to what it names (docs/standards/nessie-calendars.md → "What an event is
 * linked to").
 */

export type NessieEventColumns = Pick<NessieEventRow,
  | 'kind' | 'title' | 'allDay' | 'location' | 'notes' | 'away' | 'everyone' | 'attendeeUserIds' | 'leadUserId'
  | 'headcount' | 'breakMinutes' | 'projectId' | 'taskId' | 'clientKey' | 'placeId' | 'fromPlaceId' | 'fromLocation'
  | 'crewId' | 'bookableIds' | 'distanceKm'>

export const EMPTY_EVENT_COLUMNS: Omit<NessieEventColumns, 'title'> = {
  kind: 'event', allDay: false, location: null, notes: null, away: false, everyone: false, attendeeUserIds: [],
  leadUserId: null, headcount: null, breakMinutes: null, projectId: null, taskId: null, clientKey: null, placeId: null,
  fromPlaceId: null, fromLocation: null, crewId: null, bookableIds: [], distanceKm: null,
}

const distinct = (ids: readonly string[]): string[] => [...new Set(ids.map((id) => id.toLowerCase()))]

/** The columns a write names; what it leaves out is left out here. */
export const columnsOf = (
  input: Partial<Omit<NessieEventWrite, 'location' | 'notes'>> & Pick<NessieEventPatch, 'location' | 'notes'>,
): Partial<NessieEventColumns> => {
  const columns: Partial<NessieEventColumns> = {}
  if (input.kind !== undefined) columns.kind = input.kind
  if (input.title !== undefined) columns.title = input.title
  if (input.allDay !== undefined) columns.allDay = input.allDay
  if (input.location !== undefined) columns.location = input.location || null
  if (input.notes !== undefined) columns.notes = input.notes || null
  if (input.away !== undefined) columns.away = input.away
  if (input.everyone !== undefined) columns.everyone = input.everyone
  // Who is in the team is the roster's to say when the calendar is read, so an id that is not a
  // member's takes nobody's time and shows nowhere.
  if (input.attendees !== undefined) columns.attendeeUserIds = distinct(input.attendees)
  if (input.leadUserId !== undefined) columns.leadUserId = input.leadUserId
  if (input.headcount !== undefined) columns.headcount = input.headcount
  if (input.breakMinutes !== undefined) columns.breakMinutes = input.breakMinutes || null
  if (input.projectId !== undefined) columns.projectId = input.projectId
  if (input.taskId !== undefined) columns.taskId = input.taskId
  if (input.client !== undefined) columns.clientKey = input.client ? calendarRecordKey(input.client) : null
  if (input.placeId !== undefined) columns.placeId = input.placeId
  if (input.fromPlaceId !== undefined) columns.fromPlaceId = input.fromPlaceId
  if (input.fromLocation !== undefined) columns.fromLocation = input.fromLocation || null
  if (input.crewId !== undefined) columns.crewId = input.crewId
  if (input.bookableIds !== undefined) columns.bookableIds = distinct(input.bookableIds)
  if (input.distanceKm !== undefined) columns.distanceKm = input.distanceKm
  return columns
}

const refuse = (message: string): never => { throw new NessieCalendarError('invalid', message) }

/** Every place a write names, or its travel does, is the team's. */
export const refusePlacesOutsideTeam = async (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, placeIds: readonly (string | null | undefined)[],
): Promise<void> => {
  const ids = distinct(placeIds.flatMap((id) => (id ? [id] : [])))
  if (ids.length === 0) return
  const known = await db.nessieCalendarPlace.count({ where: { ...inViewerTeam(viewer), id: { in: ids } } })
  if (known !== ids.length) refuse('That place is not one of this team’s.')
}

/**
 * Check what the write newly links to and fill in what follows from it: a
 * ticket brings its project, and a crew brings its people, its lead and what
 * it usually takes, unless the write says otherwise. A link that was already
 * there is not asked about again: a planner who cannot open the project may
 * still move the shift.
 */
export const settleLinks = async (
  db: NessieCalendarDb,
  viewer: NessieCalendarViewer,
  input: { calendar: Pick<NessieCalendarRow, 'ownerKind'>; columns: Partial<NessieEventColumns>;
    current?: NessieEventColumns; clientTeamId?: string | undefined },
): Promise<Partial<NessieEventColumns>> => {
  const { current } = input
  const columns = { ...input.columns }
  const changed = <Key extends keyof NessieEventColumns>(key: Key): NessieEventColumns[Key] | undefined =>
    columns[key] !== undefined && columns[key] !== null && columns[key] !== current?.[key]
      ? columns[key] as NessieEventColumns[Key] : undefined

  if (input.clientTeamId && input.clientTeamId !== viewer.teamId) refuse('That customer is not in this team.')

  const taskId = changed('taskId')
  const projectId = changed('projectId')
  if (taskId || projectId) {
    const accessible = await listAccessibleProjectIds(db, viewer)
    if (projectId && !accessible.includes(projectId)) refuse('That project is not one you can open.')
    if (taskId) {
      const task = await db.task.findFirst({
        where: { AND: [
          projectTaskVisibilityWhere({
            accessibleProjectIds: accessible, actorUserId: viewer.userId, teamId: viewer.teamId,
          }),
          { id: taskId, organizationId: viewer.organizationId },
        ] },
        select: { projectId: true },
      })
      if (!task) return refuse('That ticket is not one you can open.')
      if (columns.projectId === undefined && !current?.projectId) columns.projectId = task.projectId
    }
  }

  await refusePlacesOutsideTeam(db, viewer, [changed('placeId'), changed('fromPlaceId')])

  const bookables = changed('bookableIds')?.filter((id) => !current?.bookableIds.includes(id)) ?? []
  if (bookables.length > 0) {
    const known = await db.nessieCalendarBookable.count({ where: { ...inViewerTeam(viewer), id: { in: bookables } } })
    if (known !== bookables.length) refuse('That vehicle, room or equipment is not one of this team’s.')
  }

  const crewId = changed('crewId')
  if (crewId) {
    const crew = await db.nessieCalendarCrew.findFirst({
      where: { ...inViewerTeam(viewer), id: crewId },
      select: { memberUserIds: true, leadUserId: true, bookableIds: true },
    })
    if (!crew) return refuse('That crew is not one of this team’s.')
    const namesNobody = !columns.everyone
      && (columns.attendeeUserIds === undefined || (!current && columns.attendeeUserIds.length === 0))
    if (namesNobody) {
      columns.attendeeUserIds = distinct([...crew.memberUserIds, ...(crew.leadUserId ? [crew.leadUserId] : [])])
      columns.everyone = false
    }
    if (columns.leadUserId === undefined) columns.leadUserId = crew.leadUserId
    if (columns.bookableIds === undefined) columns.bookableIds = crew.bookableIds
  }

  // A person's own calendar is their own time: its events name them and nobody else.
  if (input.calendar.ownerKind === 'person') {
    Object.assign(columns, { attendeeUserIds: [], everyone: false, crewId: null, leadUserId: null, headcount: null })
    if ((columns.kind ?? current?.kind) === 'shift') columns.kind = 'event'
  }
  // Naming people on something that named the whole team names just them.
  if (columns.attendeeUserIds?.length && columns.everyone === undefined && current?.everyone) columns.everyone = false
  // The whole team is named by the flag, so people who join later are named too.
  if (columns.everyone ?? current?.everyone) columns.attendeeUserIds = []
  return columns
}

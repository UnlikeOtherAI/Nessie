import { Prisma } from '@prisma/client'
import {
  CALENDAR_RESOURCES_MAX_PER_TEAM, parsePersonColour,
  type CalendarBookable, type CalendarBookablePatch, type CalendarBookableWrite,
  type CalendarCrew, type CalendarCrewPatch, type CalendarCrewWrite,
  type CalendarPlace, type CalendarPlacePatch, type CalendarPlaceWrite,
} from '@nessie/schemas'

import {
  inViewerTeam, NessieCalendarError, refuseUnlessPlanner, type NessieCalendarDb, type NessieCalendarViewer,
} from './nessie-calendar-access.js'
import { tellPeopleOfChanges } from './nessie-calendar-alerts.js'
import { inCalendarTransaction } from './nessie-calendar-events.js'
import { syncJourneys } from './nessie-calendar-journeys.js'
import { refusePlacesOutsideTeam } from './nessie-calendar-links.js'
import { readAllNessieEvents } from './nessie-calendar-present.js'

/**
 * What a team plans with (docs/standards/nessie-calendars.md → "Crews, places,
 * vehicles and equipment"). Every member reads them; whoever may change the
 * calendar for shifts changes them. Removing one never removes a shift.
 */

type Tx = Prisma.TransactionClient

const CREW_FIELDS = {
  id: true, name: true, colour: true, memberUserIds: true, leadUserId: true, placeId: true, bookableIds: true,
  notes: true,
} as const
const PLACE_FIELDS = { id: true, name: true, address: true, notes: true } as const
const BOOKABLE_FIELDS = { id: true, kind: true, name: true, detail: true, seats: true, notes: true } as const

const toCrew = (row: Prisma.NessieCalendarCrewGetPayload<{ select: typeof CREW_FIELDS }>): CalendarCrew => ({
  id: row.id, name: row.name, colour: parsePersonColour(row.colour), members: row.memberUserIds,
  leadUserId: row.leadUserId, placeId: row.placeId, bookableIds: row.bookableIds, notes: row.notes,
})

const BY_NAME = [{ name: 'asc' as const }, { id: 'asc' as const }]

/** Everything the team plans with, by name. */
export const readCalendarResources = async (
  db: NessieCalendarDb, viewer: Pick<NessieCalendarViewer, 'organizationId' | 'teamId'>,
): Promise<{ crews: CalendarCrew[]; places: CalendarPlace[]; bookables: CalendarBookable[] }> => {
  const where = inViewerTeam(viewer)
  const [crews, places, bookables] = await Promise.all([
    db.nessieCalendarCrew.findMany({ where, orderBy: BY_NAME, select: CREW_FIELDS }),
    db.nessieCalendarPlace.findMany({ where, orderBy: BY_NAME, select: PLACE_FIELDS }),
    db.nessieCalendarBookable.findMany({ where, orderBy: BY_NAME, select: BOOKABLE_FIELDS }),
  ])
  return { crews: crews.map(toCrew), places, bookables }
}

const refuseOverLimit = (count: number): void => {
  if (count >= CALENDAR_RESOURCES_MAX_PER_TEAM) {
    throw new NessieCalendarError('limit', `A team keeps at most ${CALENDAR_RESOURCES_MAX_PER_TEAM} of these.`)
  }
}
const gone = (what: string): never => { throw new NessieCalendarError('not_found', `That ${what} is not in this team.`) }

const distinct = (ids: readonly string[]): string[] => [...new Set(ids.map((id) => id.toLowerCase()))]

const crewColumns = async (tx: Tx, viewer: NessieCalendarViewer, input: CalendarCrewPatch) => {
  await refusePlacesOutsideTeam(tx, viewer, [input.placeId])
  const bookableIds = input.bookableIds && distinct(input.bookableIds)
  if (bookableIds?.length) {
    const known = await tx.nessieCalendarBookable.count({ where: { ...inViewerTeam(viewer), id: { in: bookableIds } } })
    if (known !== bookableIds.length) throw new NessieCalendarError('invalid', 'That vehicle, room or equipment is not one of this team’s.')
  }
  return {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.colour !== undefined ? { colour: input.colour } : {}),
    ...(input.members !== undefined ? { memberUserIds: distinct(input.members) } : {}),
    ...(input.leadUserId !== undefined ? { leadUserId: input.leadUserId } : {}),
    ...(input.placeId !== undefined ? { placeId: input.placeId } : {}),
    ...(bookableIds !== undefined ? { bookableIds } : {}),
    ...(input.notes !== undefined ? { notes: input.notes } : {}),
  }
}

export const createCalendarCrew = (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, input: CalendarCrewWrite,
): Promise<CalendarCrew> => inCalendarTransaction(db, async (tx) => {
  await refuseUnlessPlanner(tx, viewer)
  refuseOverLimit(await tx.nessieCalendarCrew.count({ where: inViewerTeam(viewer) }))
  return toCrew(await tx.nessieCalendarCrew.create({
    data: {
      ...await crewColumns(tx, viewer, input), name: input.name, ...inViewerTeam(viewer),
      createdByUserId: viewer.userId,
    },
    select: CREW_FIELDS,
  }))
})

/**
 * Change a crew. Somebody who joins it joins the shifts it still has ahead,
 * and somebody who leaves it leaves them, so a crew never has to be fixed
 * shift by shift. A person swapped on one shift alone stays swapped.
 */
export const patchCalendarCrew = (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, crewId: string, input: CalendarCrewPatch,
): Promise<CalendarCrew> => inCalendarTransaction(db, async (tx) => {
  await refuseUnlessPlanner(tx, viewer)
  const current = await tx.nessieCalendarCrew.findFirst({
    where: { ...inViewerTeam(viewer), id: crewId }, select: CREW_FIELDS,
  })
  if (!current) return gone('crew')
  const row = await tx.nessieCalendarCrew.update({
    where: { id: current.id }, data: await crewColumns(tx, viewer, input), select: CREW_FIELDS,
  })
  const joined = row.memberUserIds.filter((id) => !current.memberUserIds.includes(id))
  const left = current.memberUserIds.filter((id) => !row.memberUserIds.includes(id))
  if (joined.length > 0 || left.length > 0) {
    const ahead = { ...inViewerTeam(viewer), crewId: row.id, kind: 'shift' as const, everyone: false, startsAt: { gt: new Date() } }
    const before = await readAllNessieEvents(tx, ahead)
    await tx.$executeRaw(Prisma.sql`
      UPDATE nessie_calendar_events SET updated_at = now(), updated_by_user_id = ${viewer.userId}::uuid,
        attendee_user_ids = ARRAY(
          SELECT DISTINCT person FROM unnest(attendee_user_ids || ${joined}::uuid[]) AS person
          WHERE person <> ALL (${left}::uuid[]))
      WHERE id = ANY (${before.map((event) => event.id)}::uuid[])`)
    if (left.length > 0) {
      await tx.nessieCalendarEventAnswer.deleteMany({
        where: { eventId: { in: before.map((event) => event.id) }, userId: { in: left } },
      })
    }
    const after = new Map((await readAllNessieEvents(tx, ahead)).map((event) => [event.id, event]))
    await syncJourneys(tx, viewer, [...after.values()])
    await tellPeopleOfChanges(tx, viewer,
      before.map((event) => ({ before: event, after: after.get(event.id) ?? null })))
  }
  return toCrew(row)
})

export const removeCalendarCrew = async (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, crewId: string,
): Promise<void> => {
  await refuseUnlessPlanner(db, viewer)
  const { count } = await db.nessieCalendarCrew.deleteMany({ where: { ...inViewerTeam(viewer), id: crewId } })
  if (count === 0) gone('crew')
}

export const createCalendarPlace = async (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, input: CalendarPlaceWrite,
): Promise<CalendarPlace> => {
  await refuseUnlessPlanner(db, viewer)
  refuseOverLimit(await db.nessieCalendarPlace.count({ where: inViewerTeam(viewer) }))
  return db.nessieCalendarPlace.create({
    data: { ...input, ...inViewerTeam(viewer), createdByUserId: viewer.userId }, select: PLACE_FIELDS,
  })
}

/** Change a place. Every shift there shows it as it is now, because a shift points at it. */
export const patchCalendarPlace = async (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, placeId: string, input: CalendarPlacePatch,
): Promise<CalendarPlace> => {
  await refuseUnlessPlanner(db, viewer)
  const { count } = await db.nessieCalendarPlace.updateMany({
    where: { ...inViewerTeam(viewer), id: placeId }, data: input,
  })
  if (count === 0) return gone('place')
  return db.nessieCalendarPlace.findUniqueOrThrow({ where: { id: placeId }, select: PLACE_FIELDS })
}

/**
 * Remove a place. The shifts there keep where they were in words, so nobody
 * turns up not knowing where to go.
 */
export const removeCalendarPlace = (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, placeId: string,
): Promise<void> => inCalendarTransaction(db, async (tx) => {
  await refuseUnlessPlanner(tx, viewer)
  const place = await tx.nessieCalendarPlace.findFirst({
    where: { ...inViewerTeam(viewer), id: placeId }, select: PLACE_FIELDS,
  })
  if (!place) return gone('place')
  const words = [place.name, place.address].filter(Boolean).join(', ').slice(0, 500)
  await tx.nessieCalendarEvent.updateMany({ where: { placeId, location: null }, data: { location: words } })
  await tx.nessieCalendarEvent.updateMany({
    where: { fromPlaceId: placeId, fromLocation: null }, data: { fromLocation: words },
  })
  await tx.nessieCalendarPlace.delete({ where: { id: placeId } })
})

export const createCalendarBookable = async (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, input: CalendarBookableWrite,
): Promise<CalendarBookable> => {
  await refuseUnlessPlanner(db, viewer)
  refuseOverLimit(await db.nessieCalendarBookable.count({ where: inViewerTeam(viewer) }))
  return db.nessieCalendarBookable.create({
    data: { ...input, ...inViewerTeam(viewer), createdByUserId: viewer.userId }, select: BOOKABLE_FIELDS,
  })
}

export const patchCalendarBookable = async (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, bookableId: string, input: CalendarBookablePatch,
): Promise<CalendarBookable> => {
  await refuseUnlessPlanner(db, viewer)
  const { count } = await db.nessieCalendarBookable.updateMany({
    where: { ...inViewerTeam(viewer), id: bookableId }, data: input,
  })
  if (count === 0) return gone('thing')
  return db.nessieCalendarBookable.findUniqueOrThrow({ where: { id: bookableId }, select: BOOKABLE_FIELDS })
}

/** Remove a vehicle, room or piece of equipment, and take it off the crews and shifts that had it. */
export const removeCalendarBookable = (
  db: NessieCalendarDb, viewer: NessieCalendarViewer, bookableId: string,
): Promise<void> => inCalendarTransaction(db, async (tx) => {
  await refuseUnlessPlanner(tx, viewer)
  const { count } = await tx.nessieCalendarBookable.deleteMany({ where: { ...inViewerTeam(viewer), id: bookableId } })
  if (count === 0) gone('thing')
  await tx.$executeRaw`UPDATE nessie_calendar_events SET bookable_ids = array_remove(bookable_ids, ${bookableId}::uuid)
    WHERE team_id = ${viewer.teamId}::uuid AND ${bookableId}::uuid = ANY (bookable_ids)`
  await tx.$executeRaw`UPDATE nessie_calendar_crews SET bookable_ids = array_remove(bookable_ids, ${bookableId}::uuid)
    WHERE team_id = ${viewer.teamId}::uuid AND ${bookableId}::uuid = ANY (bookable_ids)`
})

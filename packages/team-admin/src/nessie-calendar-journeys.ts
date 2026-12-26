import { randomUUID } from 'node:crypto'

import { Prisma } from '@prisma/client'
import type { NessieEventTravel } from '@nessie/schemas'

import { inViewerTeam, NessieCalendarError, type NessieCalendarViewer } from './nessie-calendar-access.js'
import { refusePlacesOutsideTeam } from './nessie-calendar-links.js'
import { NESSIE_EVENT_FIELDS, type NessieEventRow } from './nessie-calendar-present.js'

/**
 * A shift's journeys (docs/standards/nessie-calendars.md → "Journeys"): the
 * way there ends when the shift starts, the way back starts when it ends, and
 * both name the shift's people. They are events of their own, so they take
 * those people's time everywhere the calendar is read, and they follow the
 * shift through every change of it.
 */

type Tx = Prisma.TransactionClient
export type ShiftTravel = { there: NessieEventTravel | null; back: NessieEventTravel | null }
const LEGS = ['there', 'back'] as const
type Leg = (typeof LEGS)[number]
const MINUTE = 60_000

/** One way as it was written, read back from its journey. */
export const travelOfJourney = (journey: Pick<NessieEventRow,
  'leg' | 'startsAt' | 'endsAt' | 'fromPlaceId' | 'fromLocation' | 'placeId' | 'location' | 'leadUserId' | 'distanceKm'>,
): NessieEventTravel => ({
  minutes: Math.max(1, Math.round((journey.endsAt.getTime() - journey.startsAt.getTime()) / MINUTE)),
  // The far end from the shift: where the way there starts, and where the way back ends.
  fromPlaceId: journey.leg === 'back' ? journey.placeId : journey.fromPlaceId,
  fromLocation: journey.leg === 'back' ? journey.location : journey.fromLocation,
  driverUserId: journey.leadUserId,
  distanceKm: journey.distanceKm,
})

const journeyOf = (shift: NessieEventRow, leg: Leg, travel: NessieEventTravel, vehicles: ReadonlySet<string>) => {
  const length = travel.minutes * MINUTE
  const site = { placeId: shift.placeId, location: shift.location }
  const far = { placeId: travel.fromPlaceId, location: travel.fromLocation || null }
  const from = leg === 'there' ? far : site
  const to = leg === 'there' ? site : far
  return {
    calendarId: shift.calendarId, kind: 'journey' as const, draft: shift.draft, publishedAt: shift.publishedAt,
    title: shift.title, allDay: false, away: false,
    startsAt: leg === 'there' ? new Date(shift.startsAt.getTime() - length) : shift.endsAt,
    endsAt: leg === 'there' ? shift.startsAt : new Date(shift.endsAt.getTime() + length),
    everyone: shift.everyone, attendeeUserIds: shift.attendeeUserIds, leadUserId: travel.driverUserId,
    projectId: shift.projectId, taskId: shift.taskId, clientKey: shift.clientKey, crewId: shift.crewId,
    placeId: to.placeId, location: to.location, fromPlaceId: from.placeId, fromLocation: from.location,
    bookableIds: shift.bookableIds.filter((id) => vehicles.has(id)), distanceKm: travel.distanceKm,
  }
}

/**
 * Make the shifts' journeys agree with the shifts. `travel` says what each way
 * is now; without it, each way keeps its length and its far end. A whole-day
 * shift has no start to travel to, so it has no journeys.
 */
export const syncJourneys = async (
  tx: Tx, viewer: NessieCalendarViewer, shifts: readonly NessieEventRow[], travel?: ShiftTravel,
): Promise<void> => {
  const worked = shifts.filter((shift) => shift.kind === 'shift')
  if (shifts.length === 0) return
  if (travel) {
    await refusePlacesOutsideTeam(tx, viewer, [travel.there?.fromPlaceId, travel.back?.fromPlaceId])
    if (worked.length === 0 && (travel.there || travel.back)) {
      throw new NessieCalendarError('invalid', 'Only a shift has journeys of its own.')
    }
  }
  const existing = await tx.nessieCalendarEvent.findMany({
    where: { ...inViewerTeam(viewer), shiftId: { in: shifts.map((shift) => shift.id) } }, select: NESSIE_EVENT_FIELDS,
  })
  if (existing.length === 0 && !travel?.there && !travel?.back) return
  const bookableIds = [...new Set(worked.flatMap((shift) => shift.bookableIds))]
  const vehicles = new Set(bookableIds.length === 0 ? [] : (await tx.nessieCalendarBookable.findMany({
    where: { ...inViewerTeam(viewer), id: { in: bookableIds }, kind: 'vehicle' }, select: { id: true },
  })).map((vehicle) => vehicle.id))

  const gone: string[] = []
  const made: Prisma.NessieCalendarEventCreateManyInput[] = []
  for (const shift of shifts) {
    for (const leg of LEGS) {
      const journey = existing.find((row) => row.shiftId === shift.id && row.leg === leg)
      const way = shift.kind !== 'shift' || shift.allDay ? null
        : travel ? travel[leg] : journey ? travelOfJourney(journey) : null
      if (!way) {
        if (journey) gone.push(journey.id)
        continue
      }
      const data = journeyOf(shift, leg, way, vehicles)
      if (journey) {
        await tx.nessieCalendarEvent.update({
          where: { id: journey.id }, data: { ...data, updatedByUserId: viewer.userId },
        })
      } else {
        made.push({
          ...data, id: randomUUID(), ...inViewerTeam(viewer), shiftId: shift.id, leg, createdByUserId: viewer.userId,
        })
      }
    }
  }
  if (gone.length > 0) await tx.nessieCalendarEvent.deleteMany({ where: { id: { in: gone } } })
  if (made.length > 0) await tx.nessieCalendarEvent.createMany({ data: made })
}

/** How a shift's travel stands, both ways. */
export const travelOfShift = async (tx: Tx, shiftId: string): Promise<ShiftTravel> => {
  const journeys = await tx.nessieCalendarEvent.findMany({ where: { shiftId }, select: NESSIE_EVENT_FIELDS })
  const way = (leg: Leg) => {
    const journey = journeys.find((row) => row.leg === leg)
    return journey ? travelOfJourney(journey) : null
  }
  return { there: way('there'), back: way('back') }
}

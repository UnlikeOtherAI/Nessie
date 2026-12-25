import { addDays } from '../team-calendar/days'
import type { PlanEntry } from './plan-entries'

/**
 * Where a day's entries are drawn, in minutes of the day on the clock. Minutes
 * are read off the local clock, not counted from midnight, so a day that loses
 * or gains an hour still draws nine o'clock at nine o'clock.
 */

export const DAY_MINUTES = 24 * 60
/** What the smallest block is drawn as, so a five-minute call can still be read and pressed. */
export const MIN_BLOCK_MINUTES = 24
/** Moving and stretching lands on these. */
export const SNAP_MINUTES = 15

export type PlacedEntry = {
  entry: PlanEntry
  /** Minutes of the day it is drawn from and to. */
  top: number
  height: number
  /** Side by side with what it overlaps. */
  column: number
  columns: number
}

const minuteOf = (instant: Date, day: Date): number => {
  if (instant <= day) return 0
  if (instant >= addDays(day, 1)) return DAY_MINUTES
  return instant.getHours() * 60 + instant.getMinutes()
}

/** Entries that overlap stand side by side; a group that touches shares one width. */
export const placeEntries = (entries: readonly PlanEntry[], day: Date): PlacedEntry[] => {
  const drawn = entries.map((entry) => {
    const from = minuteOf(entry.start, day)
    const until = Math.max(minuteOf(entry.end, day), from + MIN_BLOCK_MINUTES)
    const top = Math.min(from, DAY_MINUTES - MIN_BLOCK_MINUTES)
    return { entry, top, bottom: Math.min(until, DAY_MINUTES) }
  }).sort((left, right) => left.top - right.top || right.bottom - left.bottom)

  const placed: PlacedEntry[] = []
  let group: (typeof drawn[number] & { column: number })[] = []
  let groupEnd = -1
  const close = () => {
    const columns = Math.max(0, ...group.map((item) => item.column + 1))
    placed.push(...group.map(({ entry, top, bottom, column }) =>
      ({ entry, top, height: bottom - top, column, columns })))
    group = []
  }
  for (const item of drawn) {
    if (item.top >= groupEnd) close()
    const busy = new Set(group.filter((other) => other.bottom > item.top).map((other) => other.column))
    let column = 0
    while (busy.has(column)) column += 1
    group.push({ ...item, column })
    groupEnd = Math.max(groupEnd, item.bottom)
  }
  close()
  return placed
}

export const snapMinutes = (minutes: number): number => Math.round(minutes / SNAP_MINUTES) * SNAP_MINUTES

/** The local instant `minutes` into a day, on the clock. */
export const atMinute = (day: Date, minutes: number): Date =>
  new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes)

/**
 * Where an entry lands when it is dropped: on another day at the same time of
 * day, or moved along the day by `minutes`. Its length stays as it was, and it
 * never starts before the day does.
 */
export const movedTo = (entry: Pick<PlanEntry, 'start' | 'end'>, day: Date, minutes = 0): { start: Date; end: Date } => {
  const clock = entry.start.getHours() * 60 + entry.start.getMinutes()
  // An entry that did not move along the day keeps its own minute, however odd.
  const at = minutes === 0 ? clock : snapMinutes(clock + minutes)
  const start = atMinute(day, Math.min(Math.max(at, 0), DAY_MINUTES - SNAP_MINUTES))
  return { start, end: new Date(start.getTime() + entry.end.getTime() - entry.start.getTime()) }
}

/** An entry's end moved by `minutes`: at least a quarter of an hour long. */
export const stretchedBy = (entry: Pick<PlanEntry, 'start' | 'end'>, minutes: number): { start: Date; end: Date } => {
  const length = (entry.end.getTime() - entry.start.getTime()) / 60_000
  const next = Math.max(SNAP_MINUTES, snapMinutes(length + minutes))
  return { start: entry.start, end: new Date(entry.start.getTime() + next * 60_000) }
}

/** The hours a day opens on: a little before the first thing on it, or before work starts. */
export const firstMinuteOf = (entries: readonly PlanEntry[], workStarts: number | null): number => {
  const starts = entries.filter((entry) => !entry.allDay).map((entry) => entry.start.getHours() * 60)
  return Math.max(0, Math.min(workStarts ?? 8 * 60, ...starts) - 30)
}

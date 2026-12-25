import type { NessieTone } from '../theme/theme'

/** Something on a day: its name where a day has room for one, its tone where it has not. */
export type NessieDayMark = { label: string; tone?: NessieTone }

const MARKS_SHOWN = 3

/** What a day shows of what is on it, and how many more there are. */
export function shownDayMarks(marks: readonly NessieDayMark[]): { shown: readonly NessieDayMark[]; more: number } {
  return { shown: marks.slice(0, MARKS_SHOWN), more: Math.max(0, marks.length - MARKS_SHOWN) }
}

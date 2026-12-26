import type { PersonColour, TeamCalendarRosterPerson } from '@nessie/schemas'

/**
 * Local days and people's colours, shared by every drawing of the team's week
 * (docs/standards/team-calendar.md): the family Calendar's seven columns and
 * the Calendar page's rows of people. Pure, so both are tested without a
 * browser.
 */

export const DAY_MS = 24 * 60 * 60 * 1000

/** Midnight at the start of the local Monday of `date`'s week. */
export const startOfWeek = (date: Date): Date => {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const weekday = (start.getDay() + 6) % 7
  start.setDate(start.getDate() - weekday)
  return start
}

/** Midnight at the start of `date`'s local day. */
export const startOfDay = (date: Date): Date => new Date(date.getFullYear(), date.getMonth(), date.getDate())

export const addDays = (date: Date, days: number): Date => {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

/** A local calendar date as `YYYY-MM-DD`. */
export const dayKey = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/** The local midnight a `YYYY-MM-DD` date names; null when it names no real day. */
export const dayOfKey = (value: string): Date | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value)
  if (!match) return null
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return dayKey(date) === value ? date : null
}

/** The local midnight of an all-day event's date (`YYYY-MM-DD…`). */
export const localDate = (value: string): Date => {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number)
  return new Date(year!, month! - 1, day!)
}

export const weekDays = (start: Date): Date[] => Array.from({ length: 7 }, (_, index) => addDays(start, index))

/** The days of `date`'s month, from its first to its last. */
export const monthDays = (date: Date): Date[] =>
  Array.from({ length: new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate() },
    (_, index) => new Date(date.getFullYear(), date.getMonth(), index + 1))

/** The family's own colours, given in turn to people who chose none. */
export const ROTATION_COLOURS = ['blue', 'pink', 'green', 'sun'] as const satisfies readonly PersonColour[]
/** Every colour a person can choose, for a team larger than a family. */
export const WORK_ROTATION_COLOURS = [
  'blue', 'green', 'violet', 'orange', 'pink', 'sun',
] as const satisfies readonly PersonColour[]
export type { PersonColour }

/**
 * Each person's colour: the one they chose (`person.colour`), or else the
 * rotation's colours in turn, the reader first, skipping colours somebody
 * chose while any are left.
 */
export const personColours = (
  people: readonly Pick<TeamCalendarRosterPerson, 'userId' | 'colour'>[],
  rotationColours: readonly PersonColour[] = ROTATION_COLOURS,
): Map<string, PersonColour> => {
  const chosen = new Set(people.flatMap((person) => (person.colour ? [person.colour] : [])))
  const free = rotationColours.filter((colour) => !chosen.has(colour))
  const rotation = free.length > 0 ? free : rotationColours
  let next = 0
  return new Map(people.map((person) => [
    person.userId,
    person.colour ?? rotation[next++ % rotation.length]!,
  ]))
}

/** Each person on the week with the colour they are drawn in, as an entry names its owner. */
export const entryPeopleOf = (
  people: readonly (Pick<TeamCalendarRosterPerson, 'userId' | 'colour' | 'displayName'> & { self?: boolean })[],
): Map<string, { userId: string; displayName: string | null; colour: PersonColour; self: boolean }> => {
  const colours = personColours(people)
  return new Map(people.map((person) => [
    person.userId,
    {
      colour: colours.get(person.userId)!, displayName: person.displayName, self: person.self === true,
      userId: person.userId,
    },
  ]))
}

import type { TeamCalendarWeek } from '@nessie/schemas'
import type { teamCalendarKeys } from './keys'

/** Only a change to the last part of a week key (the people filter) can reuse its roster. */
export const sameWeekRange = (
  previous: readonly unknown[] | undefined,
  current: ReturnType<typeof teamCalendarKeys.week>,
) => previous !== undefined && previous.length === current.length
  && current.slice(0, -1).every((part, index) => part === previous[index])

/** Narrow immediately when everyone requested was read. A partial group cannot answer Free for all. */
export const weekForSelection = (
  week: TeamCalendarWeek | undefined,
  placeholder: boolean,
  people: readonly string[] | null,
): TeamCalendarWeek | undefined => {
  if (!week || !placeholder) return week
  if (!people) return undefined
  const read = new Set(week.people.map((person) => person.userId))
  return people.every((id) => read.has(id)) ? week : undefined
}

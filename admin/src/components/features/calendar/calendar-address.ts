import { addDays, dayKey, dayOfKey, startOfWeek } from '../team-calendar/days'

/**
 * What the Calendar page's address names, read without a router so it is
 * tested as plain values: which of its four parts is open, the view, and the
 * days that view covers.
 */

/** Mine: my own time. Team: who is free. Shifts: who works where. Set up: what the others are made of. */
export const CALENDAR_TABS = ['mine', 'team', 'shifts', 'setup'] as const
export type CalendarTab = (typeof CALENDAR_TABS)[number]

/** Named only by the availability grid, which was the whole page before it had parts. */
const TEAM_PARAMS = ['people', 'calendar', 'account', 'length', 'schedule', 'guest'] as const

/**
 * The part an address opens. One written before the parts existed names what
 * only the availability grid has, so a kept link opens the same thing.
 */
export const calendarTabOf = (params: URLSearchParams): CalendarTab => {
  const named = params.get('tab')
  return CALENDAR_TABS.find((tab) => tab === named)
    ?? (TEAM_PARAMS.some((name) => params.has(name)) ? 'team' : 'mine')
}

export const PLAN_VIEWS = ['day', 'week', 'month', 'list'] as const
export type PlanView = (typeof PLAN_VIEWS)[number]

/** How many days a list runs for. */
export const LIST_DAYS = 28

const daysFrom = (first: Date, count: number): Date[] =>
  Array.from({ length: count }, (_, index) => addDays(first, index))

/** The local days a view of `day` draws. A month is whole weeks, so its first and last ones reach outside it. */
export const planDays = (view: PlanView, day: Date): Date[] => {
  if (view === 'day') return [day]
  if (view === 'week') return daysFrom(startOfWeek(day), 7)
  if (view === 'list') return daysFrom(day, LIST_DAYS)
  const first = startOfWeek(new Date(day.getFullYear(), day.getMonth(), 1))
  const last = new Date(day.getFullYear(), day.getMonth() + 1, 0)
  const days = daysFrom(first, 42)
  return days.slice(0, Math.ceil((days.findIndex((date) => dayKey(date) === dayKey(last)) + 1) / 7) * 7)
}

/** The day one step of the arrows lands on: the next month's same day, or its last when it is shorter. */
export const planStep = (view: PlanView, day: Date, direction: 1 | -1): Date => {
  if (view === 'day') return addDays(day, direction)
  if (view === 'week') return addDays(day, direction * 7)
  if (view === 'list') return addDays(day, direction * LIST_DAYS)
  const last = new Date(day.getFullYear(), day.getMonth() + direction + 1, 0).getDate()
  return new Date(day.getFullYear(), day.getMonth() + direction, Math.min(day.getDate(), last))
}

/** The instants a read of these days covers: local midnight to local midnight. */
export const planRange = (days: readonly Date[]): { from: string; to: string } => ({
  from: days[0]!.toISOString(), to: addDays(days[days.length - 1]!, 1).toISOString(),
})

/** What the shift board has one row for. */
export const SHIFT_ROWS = ['person', 'crew', 'project', 'place', 'bookable'] as const
export type ShiftRowsBy = (typeof SHIFT_ROWS)[number]

export const SETUP_PARTS = ['own', 'calendars', 'crews', 'places', 'bookables'] as const
export type SetupPart = (typeof SETUP_PARTS)[number]

export const CALENDAR_PATH = '/calendar'
/** The page of the Calendar, at one of its parts. */
export const calendarPath = (query: Partial<Record<'tab' | 'view' | 'day' | 'by' | 'part', string>> = {}): string => {
  const search = new URLSearchParams(Object.entries(query)
    .filter((entry): entry is [string, string] => Boolean(entry[1])))
  const text = search.toString()
  return text ? `${CALENDAR_PATH}?${text}` : CALENDAR_PATH
}
export const calendarEventPath = (eventId: string): string => `${CALENDAR_PATH}/events/${encodeURIComponent(eventId)}`
export const calendarCrewPath = (id: string): string => `${CALENDAR_PATH}/crews/${encodeURIComponent(id)}`
export const calendarPlacePath = (id: string): string => `${CALENDAR_PATH}/places/${encodeURIComponent(id)}`
export const calendarBookablePath = (id: string): string => `${CALENDAR_PATH}/bookables/${encodeURIComponent(id)}`
/** The day a part of the calendar opens on, as its address names it. */
export const dayParam = (day: Date): string => dayKey(day)
export const dayOfParam = (raw: string | null, today: Date): Date => (raw ? dayOfKey(raw) : null) ?? today

import type { Expectation } from './cases.js'

export type Call = { name: string; arguments: Record<string, unknown> }

const MOVE = 'agent_conversation_move'
const SCHEDULE = 'schedule_task'

const sameSet = (value: unknown, expected: readonly string[]): boolean =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')
  && new Set(value).size === value.length && value.length === expected.length
  && expected.every((item) => value.includes(item))

const DAYS: Record<string, number> = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 }
const day = (token: string): number | null => {
  const named = DAYS[token.toUpperCase()]
  if (named !== undefined) return named
  return /^[0-7]$/.test(token) ? Number(token) % 7 : null
}

/** The days of the week a cron day-of-week field names, or null when it is not a plain list or range. */
const weekdays = (field: string): Set<number> | null => {
  const days = new Set<number>()
  for (const part of field.split(',')) {
    const [from, to, ...rest] = part.split('-')
    const start = from === undefined ? null : day(from)
    const end = to === undefined ? start : day(to)
    if (rest.length || start === null || end === null || end < start) return null
    for (let current = start; current <= end; current += 1) days.add(current)
  }
  return days
}

/** One minute and one hour: a cron that fires once on each day it names. */
const once = (field: string | undefined): boolean => field !== undefined && /^\d{1,2}$/.test(field)

/**
 * Whether `schedule_task`'s structured schedule fires exactly twice a week:
 * a recurring cron at one time on two weekdays, every day of the month and
 * every month, or an interval of three and a half days.
 */
export const firesTwiceAWeek = (schedule: unknown): boolean => {
  if (!schedule || typeof schedule !== 'object') return false
  const { kind, cron, every_minutes: everyMinutes } = schedule as Record<string, unknown>
  if (kind === 'interval') return everyMinutes === 3.5 * 24 * 60
  if (kind !== 'recurring' || typeof cron !== 'string') return false
  const fields = cron.trim().split(/\s+/)
  if (fields.length !== 5) return false
  const [minute, hour, dayOfMonth, month, dayOfWeek] = fields
  return once(minute) && once(hour) && dayOfMonth === '*' && month === '*'
    && weekdays(dayOfWeek ?? '')?.size === 2
}

/**
 * Every structured call the model made in the turn, against what the case
 * expects. A move: exactly one `agent_conversation_move`, no schedule, to
 * exactly the destination (`new` or the named conversation's id), with exactly
 * the named sources when the person named some, else none or all of this
 * chat's. A schedule: exactly one `schedule_task`, no move, posting `here` or
 * left to its own conversation, and when the case asks twice a week a schedule
 * that fires twice a week. A near miss: no move anywhere in the turn. Nothing
 * here reads the person's words.
 */
export const verdict = (expect: Expectation, calls: readonly Call[]): boolean => {
  const moves = calls.filter((call) => call.name === MOVE)
  const schedules = calls.filter((call) => call.name === SCHEDULE)
  if (expect.kind === 'no_move') return moves.length === 0
  if (expect.kind === 'move') {
    const [move] = moves
    if (!move || moves.length !== 1 || schedules.length !== 0) return false
    if (move.arguments['to'] !== expect.to) return false
    const sources = move.arguments['sources']
    return expect.named ? sameSet(sources, expect.sources)
      : sources === undefined || sameSet(sources, expect.sources)
  }
  const [schedule] = schedules
  if (!schedule || schedules.length !== 1 || moves.length !== 0) return false
  const conversation = schedule.arguments['conversation']
  const placed = expect.conversation === 'here' ? conversation === 'here'
    : conversation === undefined || conversation === 'own'
  return placed && (!expect.twiceWeekly || firesTwiceAWeek(schedule.arguments['schedule']))
}

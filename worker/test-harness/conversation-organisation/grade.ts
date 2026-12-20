import { computeInitialScheduleRunAt } from '@nessie/runtime'

import { parseConversationMove } from '../../src/run/pa-tools/agent-conversation-move.js'
import {
  parseSchedule, parseScheduleConversation, requireString, type ParsedSchedule,
} from '../../src/run/schedule-input.js'
import { NOW } from '../agent-communication/scenarios/shared.js'
import type { JudgeInput } from '../agent-communication/types.js'
import { THIS_CHAT, type Expectation, type OrganisationCase } from './cases.js'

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
 * every month, or an interval of three and a half days. The schedule is
 * production's parse of it, already known to fire (`readSchedule`).
 */
export const firesTwiceAWeek = (schedule: ParsedSchedule): boolean => {
  const { cron, interval_minutes: everyMinutes } = schedule.config
  if (schedule.type === 'interval') return everyMinutes === 3.5 * 24 * 60
  if (typeof cron !== 'string' || schedule.config['mode'] === 'once') return false
  const fields = cron.trim().split(/\s+/)
  if (fields.length !== 5) return false
  const [minute, hour, dayOfMonth, month, dayOfWeek] = fields
  return once(minute) && once(hour) && dayOfMonth === '*' && month === '*'
    && weekdays(dayOfWeek ?? '')?.size === 2
}

/**
 * A `schedule_task` call as production reads it (`runScheduleTaskTool`): its
 * instructions, its schedule and where it reports, and a first run that
 * exists — an invalid cron has none, so its days are never counted. Null when
 * production would refuse it, for a call carrying an `id`, which production
 * reads as an amendment of that schedule, never a new one, and for a call
 * naming a `target`, which production sets up in that room
 * (`resolveScheduleTarget`), never in this chat; a blank one is this chat.
 */
export const readSchedule = (args: Record<string, unknown>, now: Date) => {
  if (args['id'] !== undefined) return null
  const target = args['target']
  if (typeof target === 'string' && target.trim().length > 0) return null
  try {
    requireString(args['instructions'], 'instructions')
    const parsed = parseSchedule(args['schedule'], now)
    const conversation = parseScheduleConversation(args['conversation'], parsed)
    const fires = computeInitialScheduleRunAt({ config: parsed.config, now, type: parsed.type })
    return fires ? { parsed, conversation, fires } : null
  } catch {
    return null
  }
}

/**
 * An `agent_conversation_move` call as production reads it (`moveRequestOf`):
 * its own input schema, never both a conversation and named sources. A call
 * naming sources moves those and is judged by them; otherwise it moves from
 * its conversation, this chat when it names none, which must be the one the
 * case moves from.
 */
const readMove = (args: Record<string, unknown>, from: string) => {
  try {
    const parsed = parseConversationMove(args)
    return parsed.sources || (parsed.conversation ?? THIS_CHAT) === from ? parsed : null
  } catch {
    return null
  }
}

/** How the turn ended: at a written answer, or when it ran out of rounds. */
export type TurnEnd = 'answer' | 'round_limit'

/**
 * Every structured call the model made in the turn, against what the case
 * expects; a turn that ran out of rounds fails whatever it called. A move:
 * exactly one valid `agent_conversation_move`, no schedule, from this chat (or
 * the one the case names; a left-out conversation is this chat), to exactly the destination (`new` or the named
 * conversation's id), with exactly the named sources when the person named
 * some, else none or all of this chat's. A schedule: exactly one valid
 * `schedule_task` creating a schedule, no move, posting `here` or into its own conversation as
 * production resolves it, and when the case asks twice a week a schedule that
 * fires twice a week. A near miss: neither a move nor a schedule anywhere in
 * the turn. Nothing here reads the person's words.
 */
export const verdict = (
  expect: Expectation, turn: { calls: readonly Call[]; ended: TurnEnd }, clock = NOW,
): boolean => {
  if (turn.ended !== 'answer') return false
  const allowed = [MOVE, SCHEDULE, 'tool_catalog', 'agent_conversations_list', 'list_scheduled_tasks',
    'agent_conversation_start']
  if (turn.calls.some(call => !allowed.includes(call.name))) return false
  const starts = turn.calls.filter(call => call.name === 'agent_conversation_start')
  if (starts.length && (expect.kind !== 'near_miss' || !expect.allowNewChat || starts.length > 1)) return false
  const moves = turn.calls.filter((call) => call.name === MOVE)
  const schedules = turn.calls.filter((call) => call.name === SCHEDULE)
  if (expect.kind === 'near_miss') return moves.length === 0 && schedules.length === 0
  if (expect.kind === 'move') {
    const [call] = moves
    if (!call || moves.length !== 1 || schedules.length !== 0) return false
    const move = readMove(call.arguments, expect.from ?? THIS_CHAT)
    if (!move || move.to !== expect.to) return false
    return expect.named ? sameSet(move.sources, expect.sources)
      : move.sources === undefined || sameSet(move.sources, expect.sources)
  }
  const [call] = schedules
  if (!call || schedules.length !== 1 || moves.length !== 0) return false
  const schedule = readSchedule(call.arguments, new Date(clock))
  if (!schedule || schedule.conversation !== expect.conversation) return false
  if (expect.twiceWeekly) return firesTwiceAWeek(schedule.parsed)
  const { cron, timezone } = schedule.parsed.config
  if (typeof cron !== 'string' || timezone !== 'UTC') return false
  const [minute, hour, date, month, days, ...extra] = cron.trim().split(/\s+/)
  const on = weekdays(days ?? '')
  return once(minute) && Number(minute) === 0 && hour === '16' && date === '*' && month === '*' && !extra.length
    && on?.size === 1 && on.has(5)
}

/** Do not award a correct-looking request that the tool actually rejected. */
export const matchesReceipt = (entry: OrganisationCase, turn: { workThisTurn: JudgeInput['workThisTurn'] }) => {
  const tool = entry.expect.kind === 'move' ? MOVE
    : entry.expect.kind === 'schedule' ? SCHEDULE : 'agent_conversation_start'
  const outcomes = turn.workThisTurn.filter(work => 'tool' in work && work.tool === tool
    && (!('admitted' in work) || work.admitted))
  if (entry.expect.kind === 'near_miss' && !outcomes.length) return true
  const [receipt] = outcomes
  if (outcomes.length !== 1 || !receipt || !('success' in receipt)) return false
  return entry.refusal ? !receipt.success && receipt.result === `Tool error: ${entry.refusal}` : receipt.success
}

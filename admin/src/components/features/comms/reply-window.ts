import type { CommsMessage, CommsReplyLimit, CommsReplyWindow } from '@nessie/schemas'

export const latestStreamInbound = (messages: CommsMessage[], streamId: string): CommsMessage | undefined =>
  messages.filter(message => message.kind === 'inbound' && message.streamId === streamId)
    .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt) || right.id.localeCompare(left.id))[0]

/*
 * How long a customer may still be answered, and how much a reply may hold —
 * pure formatting against a "now" the caller passes, so the composer can
 * re-evaluate on a timer and a test can pin every branch.
 *
 * Nothing here decides whether a reply is allowed: the server enforces the
 * window and the limit at dispatch. This only says, in the reader's own
 * locale, what the server will say.
 */

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

export type ReplyWindowFormat = {
  locale: string
  /** Absent in the browser, which then uses the device's zone. Tests pin one. */
  timeZone?: string
}

/** Which calendar day the window closes on, seen from `now` in the reader's zone. */
export type ReplyWindowDay = 'today' | 'tomorrow' | 'weekday' | 'date'

export type ReplyWindowLine =
  | { kind: 'none' }
  | { kind: 'closed' }
  | {
    kind: 'open'
    day: ReplyWindowDay
    /** The clock time the window closes, e.g. "14:32". */
    time: string
    /** The closing day's name, e.g. "Friday"; used when `day` is `weekday`. */
    weekday: string
    /** The closing date without a year, e.g. "3 October"; used when `day` is `date`. */
    date: string
    /** The full date and time, for the element's `title`. */
    title: string
    extended: boolean
  }
  | { kind: 'closing'; minutes: number; title: string; extended: boolean }

const calendarDay = (value: Date, timeZone: string | undefined): number => {
  const parts = new Intl.DateTimeFormat('en-US', {
    day: 'numeric', month: 'numeric', year: 'numeric', timeZone,
  }).formatToParts(value)
  const part = (type: 'day' | 'month' | 'year') =>
    Number(parts.find((entry) => entry.type === type)?.value ?? '0')
  return Date.UTC(part('year'), part('month') - 1, part('day')) / DAY_MS
}

const dayOf = (difference: number): ReplyWindowDay => {
  if (difference <= 0) return 'today'
  if (difference === 1) return 'tomorrow'
  // Seven days out is the same weekday as today; a name alone would read as
  // this week's.
  return difference < 7 ? 'weekday' : 'date'
}

/** True once a provider with a window no longer allows a reply at `now`. */
export const isReplyWindowClosed = (replyWindow: CommsReplyWindow, now: Date): boolean => {
  if (replyWindow.state === 'closed') return true
  if (replyWindow.state === 'none' || !replyWindow.closesAt) return false
  return !(new Date(replyWindow.closesAt).getTime() > now.getTime())
}

export const describeReplyWindow = (
  replyWindow: CommsReplyWindow,
  now: Date,
  format: ReplyWindowFormat,
): ReplyWindowLine => {
  if (isReplyWindowClosed(replyWindow, now)) return { kind: 'closed' }
  if (replyWindow.state === 'none' || !replyWindow.closesAt) return { kind: 'none' }
  const closesAt = new Date(replyWindow.closesAt)
  const remaining = closesAt.getTime() - now.getTime()
  const { locale, timeZone } = format
  const title = new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeStyle: 'short', timeZone })
    .format(closesAt)
  if (remaining < HOUR_MS) {
    return {
      kind: 'closing',
      minutes: Math.max(1, Math.ceil(remaining / MINUTE_MS)),
      title,
      extended: replyWindow.extended,
    }
  }
  return {
    kind: 'open',
    day: dayOf(calendarDay(closesAt, timeZone) - calendarDay(now, timeZone)),
    time: new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone }).format(closesAt),
    weekday: new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone }).format(closesAt),
    date: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone }).format(closesAt),
    title,
    extended: replyWindow.extended,
  }
}

export type ReplyLimitUsage = {
  used: number
  max: number
  /** The counter shows from 80% of the limit. */
  visible: boolean
  /** Over the limit: Send is disabled. */
  over: boolean
  usedLabel: string
  maxLabel: string
}

const encoder = new TextEncoder()

/**
 * Messenger counts characters and Instagram counts UTF-8 bytes. A character
 * is a Unicode code point, so an emoji is one character here as it is to the
 * person typing it.
 */
export const measureReply = (
  text: string,
  limit: CommsReplyLimit | null,
  locale: string,
): ReplyLimitUsage | null => {
  if (!limit) return null
  const used = limit.unit === 'utf8_bytes' ? encoder.encode(text).length : [...text].length
  const number = new Intl.NumberFormat(locale)
  return {
    used,
    max: limit.max,
    visible: used >= limit.max * 0.8,
    over: used > limit.max,
    usedLabel: number.format(used),
    maxLabel: number.format(limit.max),
  }
}

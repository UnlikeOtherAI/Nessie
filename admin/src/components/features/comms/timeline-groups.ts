import type { CommsMessage } from '@nessie/schemas'

/**
 * How the timeline reads (docs/plans/2026-09-28-comms/inbox.md §4): a day
 * separator where the calendar day changes, and consecutive messages of one
 * kind and one author less than five minutes apart drawn as one group with
 * one meta line. Pure, so the bucketing is tested rather than eyeballed.
 */

export const TIMELINE_GROUP_GAP_MS = 5 * 60_000

export type TimelineItem =
  | { kind: 'day'; key: string; day: string }
  | { kind: 'group'; key: string; messageKind: CommsMessage['kind']; messages: CommsMessage[] }

/** A calendar day as "YYYY-MM-DD" in the given zone (the browser's by default). */
export const timelineDay = (iso: string, timeZone?: string): string => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    day: '2-digit', month: '2-digit', year: 'numeric', ...(timeZone ? { timeZone } : {}),
  }).formatToParts(new Date(iso))
  const part = (type: 'year' | 'month' | 'day') => parts.find((entry) => entry.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

/**
 * Who a message is from, for grouping: the customer's stream, or the staff
 * member — and what kind of author, so an agent's reply and one sent from
 * Meta's own apps never join a person's run.
 */
const authorKey = (message: CommsMessage): string => message.kind === 'inbound'
  ? `inbound:${message.streamId ?? ''}:${message.authorLabel ?? ''}`
  : `${message.kind}:${message.authorKind ?? ''}:${message.authorUserId ?? message.authorLabel ?? ''}`

export const buildTimeline = (messages: readonly CommsMessage[], timeZone?: string): TimelineItem[] => {
  const items: TimelineItem[] = []
  let day = ''
  let group: Extract<TimelineItem, { kind: 'group' }> | null = null
  for (const message of messages) {
    const messageDay = timelineDay(message.occurredAt, timeZone)
    if (messageDay !== day) {
      day = messageDay
      group = null
      items.push({ kind: 'day', key: `day:${messageDay}`, day: messageDay })
    }
    const previous = group?.messages.at(-1)
    const joins = group !== null && previous !== undefined
      && authorKey(previous) === authorKey(message)
      && Date.parse(message.occurredAt) - Date.parse(previous.occurredAt) < TIMELINE_GROUP_GAP_MS
    if (joins && group) {
      group.messages.push(message)
    } else {
      group = { kind: 'group', key: `group:${message.id}`, messageKind: message.kind, messages: [message] }
      items.push(group)
    }
  }
  return items
}

export type VirtualTimelineItem =
  | { kind: 'day'; key: string; day: string }
  | { kind: 'message'; key: string; message: CommsMessage; first: boolean; last: boolean }

/** Grouping controls presentation, while each message remains one measured row. */
export const buildVirtualTimeline = (messages: readonly CommsMessage[], timeZone?: string): VirtualTimelineItem[] =>
  buildTimeline(messages, timeZone).flatMap<VirtualTimelineItem>((item) => item.kind === 'day' ? [item]
    : item.messages.map((message, index) => ({ kind: 'message', key: message.id, message,
      first: index === 0, last: index === item.messages.length - 1 })))

/** A separator's words: "Today", "Yesterday", or the date ("28 Sept"), with the year only when it differs. */
export const timelineDayLabel = (
  day: string,
  input: { now: Date; locale: string; timeZone?: string; today: string; yesterday: string },
): string => {
  const todayKey = timelineDay(input.now.toISOString(), input.timeZone)
  if (day === todayKey) return input.today
  const [year, month, date] = todayKey.split('-').map(Number) as [number, number, number]
  const yesterdayKey = new Date(Date.UTC(year, month - 1, date - 1)).toISOString().slice(0, 10)
  if (day === yesterdayKey) return input.yesterday
  return new Intl.DateTimeFormat(input.locale, {
    day: 'numeric', month: 'short', timeZone: 'UTC',
    ...(day.slice(0, 4) === todayKey.slice(0, 4) ? {} : { year: 'numeric' }),
  }).format(new Date(`${day}T12:00:00Z`))
}

import { z } from 'zod'

/**
 * Arrival watches: "tell me when it arrives" (docs/standards/arrival-watches.md).
 *
 * A watch is a private `event` trigger in the person's own Personal Assistant
 * conversation that carries `config.watch`. Its account, conversation and
 * thread are structural `config.filter` equalities, and its senders are
 * compared with the arrival's own sender facts, so an arrival that does not
 * match costs a database read and no model call. A match wakes the assistant
 * with the watch's instructions. A one-shot watch is done once a wake tells
 * the person; a wake that ends quietly, because the arrival was not the awaited
 * one, leaves it watching. Nothing is stored on the trigger when it fires,
 * because changing a trigger invalidates the run it just started: the expiry
 * sweep records the outcome afterwards (`arrivedAt`, `endedAt`).
 */

/** Slack messages from the person's own connection, newly imported. */
export const SLACK_MESSAGE_RECEIVED_EVENT_TYPE = 'comms.slack.message'

export const ARRIVAL_WATCH_SOURCES = ['email', 'slack'] as const
export type ArrivalWatchSource = typeof ARRIVAL_WATCH_SOURCES[number]

/** The event each source's arrivals are dispatched as. */
export const ARRIVAL_WATCH_EVENT_TYPES: Readonly<Record<ArrivalWatchSource, string>> = {
  email: 'comms.email.received',
  slack: SLACK_MESSAGE_RECEIVED_EVENT_TYPE,
}

export const ARRIVAL_WATCH_DAYS = { min: 1, max: 90, default: 30 } as const
export const ARRIVAL_WATCH_SENDERS_MAX = 10
export const ARRIVAL_WATCH_LABEL_MAX_CHARS = 120

/** An exact address (`ana@example.com`) or a whole domain (`@example.com`). */
const EMAIL_SENDER = /^(?:[^\s@]+)?@[^\s@]+\.[^\s@]+$/
/** A Slack member ID (`U012AB3CD`, or `W…` on Enterprise Grid). */
const SLACK_MEMBER = /^[UW][A-Z0-9]{2,30}$/

export const isEmailWatchSender = (value: string): boolean => EMAIL_SENDER.test(value)
export const isSlackWatchSender = (value: string): boolean => SLACK_MEMBER.test(value)

export const ArrivalWatchSchema = z.object({
  version: z.literal(1),
  source: z.enum(ARRIVAL_WATCH_SOURCES),
  /** What the person is waiting for, in their words ("Montage DDR5 replies"). */
  label: z.string().trim().min(1).max(ARRIVAL_WATCH_LABEL_MAX_CHARS),
  /** Email: addresses or `@domain`, lowercased. Slack: member IDs. Any one matches. */
  from: z.array(z.string().min(3).max(320)).max(ARRIVAL_WATCH_SENDERS_MAX).optional(),
  /** Matches until then; an unarrived watch ends with a notice. */
  until: z.string().datetime(),
  /** Wake on every match until `until`, rather than only the first. */
  repeat: z.boolean().default(false),
  /** Set once, when the watch ends: stopped, answered, or out of time. */
  endedAt: z.string().datetime().optional(),
  /** Set with `endedAt` when a one-shot watch ends because a wake acted on its arrival. */
  arrivedAt: z.string().datetime().optional(),
}).strict()
export type ArrivalWatch = z.infer<typeof ArrivalWatchSchema>

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null

/** The trigger's watch, or null when it is not one (or no longer parses). */
export const readArrivalWatch = (config: unknown): ArrivalWatch | null => {
  const watch = record(config)?.['watch']
  if (watch === undefined) return null
  const parsed = ArrivalWatchSchema.safeParse(watch)
  return parsed.success ? parsed.data : null
}

export const ARRIVAL_WATCH_STATES = ['watching', 'arrived', 'ended'] as const
export type ArrivalWatchState = typeof ARRIVAL_WATCH_STATES[number]

/**
 * Read from the watch alone: a one-shot watch that ended on its arrival has
 * arrived; one stopped or past `until` has ended. A wake still deciding, or
 * one that ended quietly, leaves it watching. A paused watch is still
 * watching — its trigger status says it is paused, and Resume brings it back.
 */
export const arrivalWatchState = (input: { watch: ArrivalWatch; now?: Date }): ArrivalWatchState => {
  if (input.watch.arrivedAt && !input.watch.repeat) return 'arrived'
  if (input.watch.endedAt) return 'ended'
  return new Date(input.watch.until).getTime() <= (input.now ?? new Date()).getTime() ? 'ended' : 'watching'
}

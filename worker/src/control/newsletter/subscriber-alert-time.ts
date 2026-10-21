import { createHash } from 'node:crypto'

const MINUTE = 60_000
const SLOT = 5 * MINUTE
const DAY = 24 * 60 * MINUTE

type LocalMinute = { day: number; hour: number; minute: number; month: number; year: number; weekday: string }

const formatterFor = (timezone: string): Intl.DateTimeFormat => new Intl.DateTimeFormat('en-US', {
  day: '2-digit', hour: '2-digit', hourCycle: 'h23', minute: '2-digit', month: '2-digit',
  timeZone: timezone, weekday: 'short', year: 'numeric',
})

const localMinuteWith = (at: Date, formatter: Intl.DateTimeFormat): LocalMinute => {
  const parts = Object.fromEntries(formatter.formatToParts(at).map((part) => [part.type, part.value]))
  return {
    day: Number(parts.day), hour: Number(parts.hour), minute: Number(parts.minute),
    month: Number(parts.month), year: Number(parts.year), weekday: parts.weekday ?? '',
  }
}

/** Calendar time belongs to the member's saved IANA zone, never the worker host. */
export const subscriberLocalMinute = (at: Date, timezone: string): LocalMinute =>
  localMinuteWith(at, formatterFor(timezone))

const dayKey = (minute: LocalMinute): string => `${minute.year}-${minute.month}-${minute.day}`
const stableBucket = (key: string, length: number): number =>
  createHash('sha256').update(key).digest().readUInt32BE(0) % length

/**
 * The next local delivery slot. Agent messages are due from midnight on weekdays,
 * so Friday, Saturday and Sunday activity rolls into Monday. Mail is placed
 * in five-minute slots across 01:00–03:55. Enumerating actual UTC instants
 * handles skipped/repeated wall-clock times on DST changes without a server
 * time-zone assumption.
 */
export const nextSubscriberAlertSlot = (
  after: Date,
  timezone: string,
  channel: 'notification' | 'email',
  key: string,
  cadence: 'immediate' | 'daily' | 'weekly' = 'immediate',
): Date => {
  const start = Math.ceil((after.getTime() + 1) / SLOT) * SLOT
  const candidates: Date[] = []
  const formatter = formatterFor(timezone)
  let candidateDay: string | null = null
  const horizon = start + (cadence === 'weekly' ? 9 : 3) * DAY
  for (let at = start; at < horizon; at += SLOT) {
    const local = localMinuteWith(new Date(at), formatter)
    if (cadence === 'weekly' && local.weekday !== 'Mon') continue
    const eligible = channel === 'email'
      ? local.hour >= 1 && local.hour < 4
      : local.weekday !== 'Sat' && local.weekday !== 'Sun'
        && local.hour === 0 && local.minute === 0
    if (!eligible) continue
    const day = dayKey(local)
    if (candidateDay && day !== candidateDay) break
    candidateDay = day
    candidates.push(new Date(at))
    if (channel === 'notification') break
  }
  if (!candidates.length) throw new Error(`No subscriber alert slot for ${timezone}`)
  return candidates[channel === 'email' ? stableBucket(key, candidates.length) : 0] as Date
}

/** Hard gate immediately before any send, including retries and delayed workers. */
export const subscriberAlertWindowOpen = (
  now: Date,
  timezone: string,
  channel: 'notification' | 'email',
): boolean => {
  const local = subscriberLocalMinute(now, timezone)
  if (channel === 'notification') return local.weekday !== 'Sat' && local.weekday !== 'Sun'
    && (local.hour < 7 || (local.hour === 7 && local.minute === 0))
  return local.hour >= 1 && local.hour < 4
}

/** Before 07:00 the member must actually be active; an offline user waits until 07:00. */
export const subscriberNotificationMode = (
  now: Date, timezone: string, online: boolean,
): 'hold' | 'silent' | 'normal' => {
  const local = subscriberLocalMinute(now, timezone)
  if (local.weekday === 'Sat' || local.weekday === 'Sun') return 'hold'
  if (local.hour === 7 && local.minute === 0) return 'normal'
  if (local.hour >= 7) return 'hold'
  return online ? 'silent' : 'hold'
}

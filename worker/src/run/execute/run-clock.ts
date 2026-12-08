import type { PrismaClient } from '@prisma/client'
import type { ProviderMessage } from '@nessie/runtime'
import { DEFAULT_TIME_ZONE, zoneOffsetMinutes, type AuthorizedActionContext } from '@nessie/schemas'
import { readTimeZone } from '@nessie/team-admin'

import { coverProviderInputComponent } from './provenanced-provider-input.js'

/**
 * The time as a run's model reads it (docs/standards/person-settings.md →
 * "Time zone"): one zone per run — its person's own, else its team's or
 * organisation's default, else UTC — named in the clock line, and every
 * message in the conversation stamped in it.
 *
 * Nothing here enters the cached anchor. A message's stamp is a function of
 * the message and the zone alone, so a conversation reads byte for byte the
 * same in every run of the same person. The clock itself rides behind the
 * conversation at preparation, and later only ever as a new turn appended at
 * the end (`createRoundClock`), which leaves every cached prefix as it was.
 */

/** How long a run works before its next round is told the time again. */
export const CLOCK_REFRESH_MS = 5 * 60_000

/**
 * The zone a run keeps time in. Its person is the human whose authority the
 * run carries (`form-of-address.ts` reads the same); a run acting for nobody,
 * such as team-wide scheduled work, keeps its team's default.
 */
export const loadRunTimeZone = async (
  prisma: Pick<PrismaClient, 'scopedSetting'>,
  input: { actorContext: AuthorizedActionContext; organizationId: string; teamId: string | null },
): Promise<string> => {
  const { actor } = input.actorContext
  const resolved = await readTimeZone(prisma, {
    organizationId: input.organizationId,
    teamId: input.teamId,
    userId: actor.actorType === 'user' ? actor.actorId : null,
  })
  return resolved.timeZone
}

const partsIn = (instant: Date, timeZone: string, options: Intl.DateTimeFormatOptions): Map<string, string> =>
  new Map(new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', ...options })
    .formatToParts(instant).map((part) => [part.type, part.value]))

/** `UTC+1`, `UTC-5`, `UTC+5:30`: how far the zone is from UTC at the instant. */
const offsetLabel = (instant: Date, timeZone: string): string => {
  const minutes = zoneOffsetMinutes(instant, timeZone)
  const sign = minutes < 0 ? '-' : '+'
  const hours = Math.floor(Math.abs(minutes) / 60)
  const rest = Math.abs(minutes) % 60
  return `UTC${sign}${hours}${rest ? `:${String(rest).padStart(2, '0')}` : ''}`
}

/** A letter abbreviation (CET, EST, GMT) when the zone has one; `GMT+9` and the like are left out. */
const abbreviation = (instant: Date, timeZone: string): string | null => {
  for (const locale of ['en-GB', 'en-US']) {
    const name = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: 'short' })
      .formatToParts(instant).find((part) => part.type === 'timeZoneName')?.value
    if (name && /^[A-Z]{2,5}$/u.test(name)) return name
  }
  return null
}

const isUtc = (timeZone: string): boolean => timeZone === DEFAULT_TIME_ZONE || timeZone === 'Etc/UTC'

/**
 * The instant on the zone's clock, with the zone, its offset and the exact
 * UTC instant: `Tuesday 8 December 2026, 14:38 CET (Europe/Prague, UTC+1);
 * exactly 2026-12-08T13:38:26.789Z`. The exact instant keeps a short relative
 * request ("in ten minutes") from resolving into the past.
 */
export const describeInstant = (instant: Date, timeZone: string): string => {
  const parts = partsIn(instant, timeZone, {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })
  const wall = `${parts.get('weekday')} ${parts.get('day')} ${parts.get('month')} ${parts.get('year')}, `
    + `${parts.get('hour')}:${parts.get('minute')}`
  const zone = isUtc(timeZone) ? 'UTC'
    : [abbreviation(instant, timeZone), `(${timeZone}, ${offsetLabel(instant, timeZone)})`].filter(Boolean).join(' ')
  return `${wall} ${zone}; exactly ${instant.toISOString()}`
}

/** The zone as the clock read at the instant: `CET`, `CEST`, `UTC+5:30`, `UTC`. */
const zoneAt = (instant: Date, timeZone: string): string =>
  isUtc(timeZone) ? 'UTC' : abbreviation(instant, timeZone) ?? offsetLabel(instant, timeZone)

/**
 * A message's send time as its turn's label carries it, on the zone's clock
 * and with the zone as it read then: `Tue 2026-12-08 14:38 CET`. Across a
 * clock change the same wall time is two instants; the abbreviation or offset
 * says which.
 */
export const messageStamp = (instant: Date, timeZone: string): string => {
  const parts = partsIn(instant, timeZone, {
    weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })
  return `${parts.get('weekday')} ${parts.get('year')}-${parts.get('month')}-${parts.get('day')} `
    + `${parts.get('hour')}:${parts.get('minute')} ${zoneAt(instant, timeZone)}`
}

/** The preparation clock: behind the conversation, never in the anchor. */
export const preparationClock = (now: Date, timeZone: string): string =>
  `Current date and time: ${describeInstant(now, timeZone)}, at run preparation. `
  + `Times in this conversation are ${isUtc(timeZone) ? 'UTC' : `${timeZone} time`}. `
  + `Resolve relative and wall-clock times in ${isUtc(timeZone) ? 'UTC' : timeZone} unless the person names another zone.`

/** The clock again, later in a run. */
export const roundClock = (now: Date, timeZone: string): string =>
  `Current date and time: ${describeInstant(now, timeZone)}.`

/**
 * The clock for a working run's next round: a turn when the model last saw
 * the time `CLOCK_REFRESH_MS` or more ago, else nothing. `shownAt` is when it
 * last did — the preparation clock's instant, or null for a run resumed from
 * its checkpoint, whose transcript holds an older clock.
 */
export const createRoundClock = (timeZone: string, shownAt: Date | null) => {
  let last = shownAt
  return (now: Date): ProviderMessage | null => {
    if (last && now.getTime() - last.getTime() < CLOCK_REFRESH_MS) return null
    last = now
    return coverProviderInputComponent({ role: 'system', content: roundClock(now, timeZone) }, 'loop_instruction')
  }
}

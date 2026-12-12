/**
 * The few facts of an iCalendar (RFC 5545) invitation a mail reader shows.
 * The file is sender-controlled: parsing is bounded and anything that cannot
 * be placed on a clock is dropped rather than shown at a guessed time.
 */
import type { ConnectedMailCalendarInvite } from '@nessie/schemas'

export const MAX_CALENDAR_BYTES = 256 * 1024

export const isCalendarPart = (contentType: string, filename?: string | null): boolean => {
  const type = contentType.split(';')[0]!.trim().toLowerCase()
  return type === 'text/calendar' || type === 'application/ics' || Boolean(filename?.toLowerCase().endsWith('.ics'))
}

type Property = { name: string; params: Map<string, string>; value: string }
type Component = { type: string; properties: Property[]; children: Component[] }

const property = (line: string): Property | null => {
  let quoted = false
  let colon = -1
  const segments: string[] = []
  let start = 0
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (char === '"') quoted = !quoted
    if (quoted || (char !== ';' && char !== ':')) continue
    segments.push(line.slice(start, index))
    start = index + 1
    if (char === ':') { colon = index; break }
  }
  if (colon < 0 || !segments[0]) return null
  const params = new Map(segments.slice(1).map((segment) => {
    const equals = segment.indexOf('=')
    return [segment.slice(0, equals).toUpperCase(), segment.slice(equals + 1).replace(/^"|"$/g, '')] as const
  }))
  return { name: segments[0].toUpperCase(), params, value: line.slice(colon + 1) }
}

const components = (input: string): Component => {
  const root: Component = { type: 'ROOT', properties: [], children: [] }
  const stack = [root]
  // RFC 5545 3.1: a line starting with a space or tab continues the one before.
  for (const line of input.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    const parsed = property(line)
    if (!parsed) continue
    const current = stack.at(-1)!
    if (parsed.name === 'BEGIN' && stack.length < 8) {
      const child: Component = { type: parsed.value.trim().toUpperCase(), properties: [], children: [] }
      current.children.push(child)
      stack.push(child)
    } else if (parsed.name === 'END' && stack.length > 1) stack.pop()
    else current.properties.push(parsed)
  }
  return root
}

const find = (component: Component, name: string): Property | undefined =>
  component.properties.find((entry) => entry.name === name)

const text = (value: string | undefined, max: number): string =>
  (value ?? '').replace(/\\([\;,nN])/g, (_match, char: string) => char.toLowerCase() === 'n' ? '\n' : char)
    .trim().slice(0, max)

const mailAddress = (value: string | undefined): string =>
  (value ?? '').trim().replace(/^mailto:/i, '')

const LOCAL_TIME = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/

const offsetMinutes = (value: string | undefined): number | null => {
  const match = /^([+-])(\d{2})(\d{2})/.exec(value ?? '')
  return match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : null
}

/** The local instant a VTIMEZONE observance starts in `year`, as if it were UTC. */
const transition = (observance: Component, year: number): number | null => {
  const start = LOCAL_TIME.exec(find(observance, 'DTSTART')?.value ?? '')
  if (!start) return null
  const rule = find(observance, 'RRULE')?.value ?? ''
  const month = Number(/BYMONTH=(\d+)/.exec(rule)?.[1] ?? start[2]) - 1
  const byDay = /BYDAY=(-?\d)(SU|MO|TU|WE|TH|FR|SA)/.exec(rule)
  let day = Number(start[3])
  if (byDay) {
    const weekday = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'].indexOf(byDay[2]!)
    const nth = Number(byDay[1])
    if (nth > 0) {
      const first = new Date(Date.UTC(year, month, 1)).getUTCDay()
      day = 1 + ((weekday - first + 7) % 7) + (nth - 1) * 7
    } else {
      const last = new Date(Date.UTC(year, month + 1, 0))
      day = last.getUTCDate() - ((last.getUTCDay() - weekday + 7) % 7) + (nth + 1) * 7
    }
  }
  return Date.UTC(year, month, day, Number(start[4] ?? 0), Number(start[5] ?? 0))
}

/** Outlook names zones the platform does not know and describes them in the file. */
const declaredOffset = (calendar: Component, zone: string, local: number): number | null => {
  const definition = calendar.children.find((child) =>
    child.type === 'VTIMEZONE' && find(child, 'TZID')?.value === zone)
  if (!definition) return null
  const year = new Date(local).getUTCFullYear()
  const changes = definition.children.flatMap((observance) => {
    const offset = offsetMinutes(find(observance, 'TZOFFSETTO')?.value)
    if (offset === null) return []
    return [year - 1, year].flatMap((candidate) => {
      const at = transition(observance, candidate)
      return at === null ? [] : [{ at, offset }]
    })
  }).sort((left, right) => left.at - right.at)
  return (changes.filter((change) => change.at <= local).at(-1) ?? changes[0])?.offset ?? null
}

const zonedOffset = (zone: string, instant: number): number | null => {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    }).formatToParts(instant)
    const part = (type: string): number => Number(parts.find((entry) => entry.type === type)?.value)
    const wall = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'))
    return Math.round((wall - instant) / 60_000)
  } catch {
    return null
  }
}

/** All-day and floating values have no zone; they are placed on the UTC calendar. */
const instant = (calendar: Component, entry: Property | undefined): string | null => {
  const match = LOCAL_TIME.exec(entry?.value.trim() ?? '')
  if (!entry || !match) return null
  const local = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]),
    Number(match[4] ?? 0), Number(match[5] ?? 0), Number(match[6] ?? 0))
  const zone = entry.params.get('TZID')
  let utc = local
  if (zone && !match[7] && match[4] !== undefined) {
    const guess = zonedOffset(zone, local)
    // A second pass settles instants beside a daylight-saving change.
    const offset = guess === null
      ? declaredOffset(calendar, zone, local)
      : zonedOffset(zone, local - guess * 60_000)
    if (offset === null) return null
    utc = local - offset * 60_000
  }
  const date = new Date(utc)
  return Number.isFinite(date.getTime()) && date.getUTCFullYear() < 10_000 ? date.toISOString() : null
}

const PARTICIPATION: Record<string, NonNullable<ConnectedMailCalendarInvite['status']>> = {
  'NEEDS-ACTION': 'needs_action', ACCEPTED: 'accepted', TENTATIVE: 'tentative', DECLINED: 'declined',
}

/**
 * The first event of an invitation. `attendee` is the mailbox reading it, so
 * `status` is that person's own answer and never another invitee's.
 */
export const parseCalendarInvite = (
  input: string | Buffer,
  attendee?: string,
): ConnectedMailCalendarInvite | null => {
  const source = (typeof input === 'string' ? input : input.toString('utf8')).slice(0, MAX_CALENDAR_BYTES)
  const calendar = components(source).children.find((child) => child.type === 'VCALENDAR')
  const event = calendar?.children.find((child) => child.type === 'VEVENT')
  if (!calendar || !event) return null
  const uid = text(find(event, 'UID')?.value, 500)
  const startsAt = instant(calendar, find(event, 'DTSTART'))
  if (!uid || !startsAt) return null
  const endsAt = instant(calendar, find(event, 'DTEND'))
  const location = text(find(event, 'LOCATION')?.value, 500)
  const organizer = mailAddress(find(event, 'ORGANIZER')?.value).slice(0, 320)
  const own = attendee ? event.properties.find((entry) => entry.name === 'ATTENDEE'
    && mailAddress(entry.value).toLowerCase() === attendee.trim().toLowerCase()) : undefined
  const status = own ? PARTICIPATION[(own.params.get('PARTSTAT') ?? 'NEEDS-ACTION').toUpperCase()] : undefined
  return {
    uid,
    summary: text(find(event, 'SUMMARY')?.value, 500),
    startsAt,
    ...(endsAt ? { endsAt } : {}),
    ...(location ? { location } : {}),
    ...(organizer ? { organizer } : {}),
    ...(status ? { status } : {}),
  }
}

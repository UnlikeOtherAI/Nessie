import type { GraphMailEvent } from './mail-graph.js'

type InviteStatus = 'needs_action' | 'accepted' | 'tentative' | 'declined'

export type MicrosoftMailCalendarInvite = {
  uid: string
  summary: string
  startsAt: string
  endsAt?: string
  location?: string
  organizer?: string
  status?: InviteStatus
  attendeeStatus?: InviteStatus
  method?: string
}

const statusFor = (value?: string): InviteStatus | undefined => {
  switch (value?.toLowerCase()) {
    case 'accepted': return 'accepted'
    case 'tentative':
    case 'tentativelyaccepted': return 'tentative'
    case 'declined': return 'declined'
    case 'needs-action':
    case 'notresponded':
    case 'none': return 'needs_action'
    default: return undefined
  }
}

const isoDate = (value: string): string | undefined => {
  const time = Date.parse(value)
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined
}

const toUtc = (local: string, zone?: string): string | undefined => {
  if (/(?:Z|[+-]\d\d:\d\d)$/i.test(local)) return isoDate(local)
  const utc = isoDate(local + 'Z')
  if (!utc || !zone || /^(?:utc|etc\/utc|coordinated universal time)$/i.test(zone)) return utc
  try {
    const formatter = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' })
    const offsetAt = (time: number): number => {
      const offset = formatter.formatToParts(time).find(({ type }) => type === 'timeZoneName')?.value
      const parsed = /^GMT([+-])(\d\d):(\d\d)$/.exec(offset ?? '')
      return parsed ? (parsed[1] === '-' ? -1 : 1) * (Number(parsed[2]) * 60 + Number(parsed[3])) * 60_000 : 0
    }
    const nominal = Date.parse(utc)
    const resolved = nominal - offsetAt(nominal - offsetAt(nominal))
    // A local time in a skipped DST hour does not identify an instant.
    return resolved + offsetAt(resolved) === nominal ? new Date(resolved).toISOString() : undefined
  } catch {
    return undefined
  }
}

type CalendarProperty = { value: string; params: string }

const parameter = (property: CalendarProperty, name: 'TZID' | 'PARTSTAT'): string | undefined => {
  const match = new RegExp(';' + name + '=(?:"([^"]*)"|([^;]*))', 'i').exec(property.params)
  return match?.[1] ?? match?.[2]
}

const calendarDate = (property?: CalendarProperty): string | undefined => {
  if (!property) return undefined
  const date = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z)?)?$/i.exec(property.value)
  if (!date) return undefined
  const local = date[1] + '-' + date[2] + '-' + date[3] + 'T'
    + (date[4] ?? '00') + ':' + (date[5] ?? '00') + ':' + (date[6] ?? '00')
  const instant = isoDate(local + 'Z')
  if (!instant?.startsWith(local)) return undefined
  return toUtc(date[7] ? local + 'Z' : local, parameter(property, 'TZID'))
}

const calendarText = (value: string): string => value.replace(/\\([nN,;\\])/g,
  (_match, escaped: string) => escaped.toLowerCase() === 'n' ? '\n' : escaped)
const calendarAddress = (value: string): string => value.replace(/^mailto:/i, '')
const cleanMethod = (value?: string): string | undefined =>
  value && /^[a-z-]{1,32}$/i.test(value) ? value.toUpperCase() : undefined

export const parseMicrosoftIcsInvite = (
  ics: string, recipients: readonly string[],
): MicrosoftMailCalendarInvite | undefined => {
  const fields = new Map<string, CalendarProperty>()
  const attendees: CalendarProperty[] = []
  let method: string | undefined
  let eventDepth = 0
  let inCalendar = false
  let complete = false
  for (const line of ics.replace(/^\uFEFF/, '').replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    const property = /^([a-z-]+)((?:;(?:[^":;]|"[^"]*")*)*):(.*)$/i.exec(line)
    if (!property) continue
    const name = property[1]!.toUpperCase()
    const entry = { params: property[2]!, value: property[3]! }
    const component = entry.value.toUpperCase()
    if (name === 'BEGIN' && component === 'VCALENDAR') inCalendar = true
    if (!inCalendar) continue
    if (eventDepth === 0 && name === 'METHOD') method = cleanMethod(entry.value)
    if (name === 'BEGIN' && (component === 'VEVENT' || eventDepth > 0)) {
      eventDepth += 1
      continue
    }
    if (eventDepth > 0 && name === 'END') {
      if (eventDepth === 1 && component === 'VEVENT') {
        complete = true
        break
      }
      eventDepth -= 1
      continue
    }
    if (eventDepth !== 1) continue
    if (name === 'ATTENDEE') attendees.push(entry)
    else if (!fields.has(name)) fields.set(name, entry)
  }
  const uid = fields.get('UID')?.value.trim()
  const startsAt = calendarDate(fields.get('DTSTART'))
  if (!complete || !uid || !startsAt) return undefined

  const to = new Set(recipients.map((recipient) => recipient.toLowerCase()))
  const matching = attendees.filter(({ value }) => to.has(calendarAddress(value).toLowerCase()))
  const unnamedRecipient = recipients.length === 0 && attendees.length === 1
  const attendee = matching.length === 1 ? matching[0] : unnamedRecipient ? attendees[0] : undefined
  const status = attendee && statusFor(parameter(attendee, 'PARTSTAT'))
  const endsAt = calendarDate(fields.get('DTEND'))
  const location = fields.get('LOCATION')?.value
  const organizer = fields.get('ORGANIZER')?.value
  return {
    uid: calendarText(uid).slice(0, 500),
    summary: calendarText(fields.get('SUMMARY')?.value ?? '').slice(0, 500),
    startsAt,
    ...(endsAt ? { endsAt } : {}),
    ...(location ? { location: calendarText(location).slice(0, 500) } : {}),
    ...(organizer ? { organizer: calendarAddress(organizer).slice(0, 320) } : {}),
    ...(status ? { status, attendeeStatus: status } : {}),
    ...(method ? { method } : {}),
  }
}

export const graphMicrosoftCalendarInvite = (
  event: GraphMailEvent | undefined | null, meetingMessageType?: string,
): MicrosoftMailCalendarInvite | undefined => {
  const uid = event?.iCalUId || event?.id
  const start = event?.start
  const end = event?.end
  const startsAt = start?.dateTime && toUtc(start.dateTime, start.timeZone)
  if (!uid || !startsAt) return undefined
  const endsAt = end?.dateTime && toUtc(end.dateTime, end.timeZone)
  const location = event.location?.displayName
  const organizer = event.organizer?.emailAddress?.address
  const status = statusFor(event.responseStatus?.response)
  const type = meetingMessageType?.toLowerCase()
  const responseTypes = ['meetingaccepted', 'meetingtentativelyaccepted', 'meetingtenativelyaccepted', 'meetingdeclined']
  const method = type === 'meetingrequest' ? 'REQUEST' : type === 'meetingcancelled' ? 'CANCEL'
    : type && responseTypes.includes(type) ? 'REPLY' : undefined
  return {
    uid: uid.slice(0, 500),
    summary: (event.subject ?? '').slice(0, 500),
    startsAt,
    ...(endsAt ? { endsAt } : {}),
    ...(location ? { location: location.slice(0, 500) } : {}),
    ...(organizer ? { organizer: organizer.slice(0, 320) } : {}),
    ...(status ? { status, attendeeStatus: status } : {}),
    ...(method ? { method } : {}),
  }
}

import { graphJson, MICROSOFT_GRAPH_BASE, type FetchLike } from '../http.js'
import { htmlToText, isRecord, readArray, readString } from './values.js'

/**
 * Outlook Calendar through Graph, as the signed-in person. Times go in and
 * come out in UTC (`Prefer: outlook.timezone="UTC"`), so a caller never has to
 * guess a mailbox's own time zone.
 */

const UTC_PREFER = { Prefer: 'outlook.timezone="UTC"' }

export type OutlookEventSummary = {
  id: string
  subject: string
  start: string | null
  end: string | null
  isAllDay: boolean
  location: string | null
  organizer: string | null
  attendees: string[]
  showAs: string | null
  isCancelled: boolean
  teamsJoinUrl: string | null
  webLink: string | null
}

export type OutlookEventDetail = OutlookEventSummary & { bodyText: string }

const utcDateTime = (value: unknown): string | null => {
  if (!isRecord(value)) return null
  const dateTime = readString(value.dateTime)
  if (!dateTime) return null
  // Graph answers `2026-11-18T09:00:00.0000000` with the zone beside it.
  return dateTime.endsWith('Z') ? dateTime : `${dateTime.replace(/\.\d+$/, '')}Z`
}

const address = (value: unknown): string | null => {
  if (!isRecord(value) || !isRecord(value.emailAddress)) return null
  const name = readString(value.emailAddress.name)
  const mail = readString(value.emailAddress.address)
  if (name && mail && name !== mail) return `${name} <${mail}>`
  return mail ?? name ?? null
}

const toSummary = (event: Record<string, unknown>): OutlookEventSummary => ({
  id: readString(event.id) ?? '',
  subject: readString(event.subject) ?? '',
  start: utcDateTime(event.start),
  end: utcDateTime(event.end),
  isAllDay: event.isAllDay === true,
  location: isRecord(event.location) ? readString(event.location.displayName) ?? null : null,
  organizer: address(event.organizer),
  attendees: readArray(event.attendees).flatMap((attendee) => {
    const value = address(attendee)
    return value ? [value] : []
  }),
  showAs: readString(event.showAs) ?? null,
  isCancelled: event.isCancelled === true,
  teamsJoinUrl: isRecord(event.onlineMeeting) ? readString(event.onlineMeeting.joinUrl) ?? null : null,
  webLink: readString(event.webLink) ?? null,
})

const EVENT_SELECT = [
  'id', 'subject', 'start', 'end', 'isAllDay', 'location', 'organizer', 'attendees',
  'showAs', 'isCancelled', 'onlineMeeting', 'webLink',
].join(',')

/** Graph wants UTC as `yyyy-MM-ddTHH:mm:ss` beside an explicit zone. */
export const toGraphUtc = (iso: string): { dateTime: string; timeZone: 'UTC' } => {
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) throw new Error('[comms-microsoft] invalid date-time')
  return { dateTime: parsed.toISOString().replace(/\.\d{3}Z$/, ''), timeZone: 'UTC' }
}

export const listOutlookEvents = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { start: string; end: string; top: number },
): Promise<OutlookEventSummary[]> => {
  const query = new URLSearchParams({
    startDateTime: new Date(input.start).toISOString(),
    endDateTime: new Date(input.end).toISOString(),
    $select: EVENT_SELECT,
    $orderby: 'start/dateTime',
    $top: String(input.top),
  })
  const { body } = await graphJson(fetchImpl, 'calendarView.list', accessToken,
    `${MICROSOFT_GRAPH_BASE}/me/calendarView?${query.toString()}`, { headers: UTC_PREFER })
  return readArray(isRecord(body) ? body.value : undefined).filter(isRecord).map(toSummary)
}

export const readOutlookEvent = async (
  fetchImpl: FetchLike,
  accessToken: string,
  eventId: string,
): Promise<OutlookEventDetail> => {
  const { body } = await graphJson(fetchImpl, 'events.get', accessToken,
    `${MICROSOFT_GRAPH_BASE}/me/events/${encodeURIComponent(eventId)}?$select=${EVENT_SELECT},body`,
    // Never import provider HTML: the text preference makes Graph return the body as text.
    { headers: { Prefer: 'outlook.timezone="UTC", outlook.body-content-type="text"' } })
  const event = isRecord(body) ? body : {}
  const content = isRecord(event.body) ? readString(event.body.content) ?? '' : ''
  const html = isRecord(event.body) && readString(event.body.contentType)?.toLowerCase() === 'html'
  return { ...toSummary(event), bodyText: html ? htmlToText(content) : content }
}

export type OutlookAvailability = {
  who: string
  /** Busy blocks only: their status and times, never a title or place. */
  busy: Array<{ status: string; start: string | null; end: string | null }>
  error: string | null
}

/**
 * Free and busy times for the person and the people they name, in their
 * organisation. Titles and places that Graph may include are dropped here, so
 * only times leave this function.
 */
export const findOutlookFreeTimes = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { start: string; end: string; schedules: string[]; intervalMinutes: number },
): Promise<OutlookAvailability[]> => {
  const { body } = await graphJson(fetchImpl, 'calendar.getSchedule', accessToken,
    `${MICROSOFT_GRAPH_BASE}/me/calendar/getSchedule`, {
      headers: UTC_PREFER,
      body: {
        schedules: input.schedules,
        startTime: toGraphUtc(input.start),
        endTime: toGraphUtc(input.end),
        availabilityViewInterval: input.intervalMinutes,
      },
    })
  return readArray(isRecord(body) ? body.value : undefined).filter(isRecord).map((schedule) => ({
    who: readString(schedule.scheduleId) ?? '',
    busy: readArray(schedule.scheduleItems).filter(isRecord)
      .filter((item) => readString(item.status) !== 'free')
      .map((item) => ({
        status: readString(item.status) ?? 'busy',
        start: utcDateTime(item.start),
        end: utcDateTime(item.end),
      })),
    error: isRecord(schedule.error) ? readString(schedule.error.message) ?? 'unavailable' : null,
  }))
}

export type OutlookEventInput = {
  subject: string
  start: string
  end: string
  body?: string
  location?: string
  attendees?: string[]
  /** Ask Graph to add a Teams meeting to the event (work or school accounts). */
  teamsMeeting?: boolean
}

export const createOutlookEvent = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: OutlookEventInput,
): Promise<OutlookEventSummary> => {
  const { body } = await graphJson(fetchImpl, 'events.create', accessToken, `${MICROSOFT_GRAPH_BASE}/me/events`, {
    headers: UTC_PREFER,
    body: {
      subject: input.subject,
      start: toGraphUtc(input.start),
      end: toGraphUtc(input.end),
      ...(input.body ? { body: { contentType: 'text', content: input.body } } : {}),
      ...(input.location ? { location: { displayName: input.location } } : {}),
      attendees: (input.attendees ?? []).map((mail) => ({ emailAddress: { address: mail }, type: 'required' })),
      ...(input.teamsMeeting ? { isOnlineMeeting: true, onlineMeetingProvider: 'teamsForBusiness' } : {}),
    },
  })
  return toSummary(isRecord(body) ? body : {})
}

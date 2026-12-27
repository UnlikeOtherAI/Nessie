import { assertGraphPageUrl, MICROSOFT_GRAPH_BASE, requestJson, type FetchLike } from './http.js'

/**
 * Microsoft Graph calendar calls for one person's own calendar, shaped like the
 * Google calendar client so the same tools and the team calendar read can use
 * either. Every read asks Graph for UTC (`Prefer: outlook.timezone="UTC"`), so
 * an event's local times never have to be guessed. Shapes follow Microsoft's
 * documentation: List calendarView, List calendars, Create event, Update event,
 * Delete event, and accept / decline / tentativelyAccept.
 */

const UTC_PREFERENCE = 'outlook.timezone="UTC"'
const MAX_PAGES = 10
const PAGE_SIZE = 100

const headers = (accessToken: string, json = false): Record<string, string> => ({
  authorization: `Bearer ${accessToken}`,
  Prefer: UTC_PREFERENCE,
  ...(json ? { 'content-type': 'application/json' } : {}),
})

export type MicrosoftCalendarSummary = {
  id: string
  summary: string
  primary: boolean
  accessRole: string
}

export type MicrosoftCalendarEvent = {
  id: string
  title: string
  start: string
  end: string
  allDay: boolean
  location?: string
  description?: string
  attendees: { email: string; responseStatus: string }[]
  meetingUri?: string
  organizerEmail?: string
  status: string
  /** Marked free in Outlook: not time anybody is busy. */
  free: boolean
  /** Marked private or confidential: its details stay its owner's. */
  private: boolean
  /** Shown as "away" (`showAs: oof`): its owner is out of office. */
  away: boolean
  /** The meeting's own name (`iCalUId`): the same on every guest's calendar, at any provider. */
  uid?: string
  /** The calendar's owner said no to it: it is on their calendar, and not their time. */
  declined: boolean
}

type DateTimeTimeZone = { dateTime?: unknown; timeZone?: unknown }
type RawEvent = {
  id?: unknown
  subject?: unknown
  bodyPreview?: unknown
  start?: DateTimeTimeZone
  end?: DateTimeTimeZone
  isAllDay?: unknown
  isCancelled?: unknown
  showAs?: unknown
  iCalUId?: unknown
  responseStatus?: { response?: unknown }
  sensitivity?: unknown
  location?: { displayName?: unknown }
  attendees?: { emailAddress?: { address?: unknown }; status?: { response?: unknown } }[]
  organizer?: { emailAddress?: { address?: unknown } }
  onlineMeeting?: { joinUrl?: unknown } | null
}

export class MicrosoftCalendarShapeError extends Error {
  constructor(reason: string) {
    super(`[comms-microsoft] calendar answered an unexpected shape: ${reason}`)
    this.name = 'MicrosoftCalendarShapeError'
  }
}

const UTC_NAMES = new Set(['utc', 'etc/utc', 'coordinated universal time'])

/**
 * Graph's `dateTime` has no offset; its `timeZone` names one. We asked for
 * UTC, so anything else is refused rather than read in the wrong zone.
 */
const readTime = (slot: DateTimeTimeZone | undefined, allDay: boolean): string => {
  const value = typeof slot?.dateTime === 'string' ? slot.dateTime : ''
  const zone = typeof slot?.timeZone === 'string' ? slot.timeZone.toLowerCase() : ''
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value)) throw new MicrosoftCalendarShapeError('event time')
  if (allDay) return value.slice(0, 10)
  if (!UTC_NAMES.has(zone)) throw new MicrosoftCalendarShapeError('event time zone')
  const instant = `${value.slice(0, 19)}${/^\.\d+/.test(value.slice(19)) ? value.slice(19, 23) : ''}Z`
  if (!Number.isFinite(Date.parse(instant))) throw new MicrosoftCalendarShapeError('event time')
  return new Date(instant).toISOString()
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined

const toEvent = (raw: unknown): MicrosoftCalendarEvent[] => {
  const event = raw as RawEvent
  if (typeof event?.id !== 'string' || event.id.length === 0) return []
  const allDay = event.isAllDay === true
  const location = text(event.location?.displayName)
  const description = text(event.bodyPreview)
  const meetingUri = text(event.onlineMeeting?.joinUrl)
  const organizerEmail = text(event.organizer?.emailAddress?.address)
  const sensitivity = typeof event.sensitivity === 'string' ? event.sensitivity : 'normal'
  return [{
    id: event.id,
    title: text(event.subject) ?? '(no title)',
    start: readTime(event.start, allDay),
    end: readTime(event.end, allDay),
    allDay,
    ...(location ? { location } : {}),
    ...(description ? { description } : {}),
    attendees: (event.attendees ?? []).flatMap((attendee) => {
      const email = text(attendee?.emailAddress?.address)
      if (!email) return []
      return [{ email, responseStatus: text(attendee.status?.response) ?? 'none' }]
    }),
    ...(meetingUri ? { meetingUri } : {}),
    ...(organizerEmail ? { organizerEmail } : {}),
    status: event.isCancelled === true ? 'cancelled' : 'confirmed',
    free: event.showAs === 'free',
    private: sensitivity === 'private' || sensitivity === 'confidential',
    away: event.showAs === 'oof',
    ...(text(event.iCalUId) ? { uid: text(event.iCalUId) } : {}),
    declined: event.responseStatus?.response === 'declined',
  }]
}

const EVENT_SELECT = [
  'id', 'subject', 'bodyPreview', 'start', 'end', 'isAllDay', 'isCancelled', 'showAs',
  'sensitivity', 'location', 'attendees', 'organizer', 'onlineMeeting', 'iCalUId', 'responseStatus',
].join(',')

export type MicrosoftCalendarFetchLike = FetchLike<string>

const calendarPath = (calendarId: string | undefined): string =>
  calendarId ? `${MICROSOFT_GRAPH_BASE}/me/calendars/${encodeURIComponent(calendarId)}` : `${MICROSOFT_GRAPH_BASE}/me`

export const listMicrosoftCalendars = async (
  fetchImpl: FetchLike<string>, accessToken: string,
): Promise<MicrosoftCalendarSummary[]> => {
  const { body } = await requestJson(fetchImpl, 'calendars.list',
    `${MICROSOFT_GRAPH_BASE}/me/calendars?${new URLSearchParams({ '$select': 'id,name,isDefaultCalendar,canEdit', '$top': '100' })}`,
    { headers: headers(accessToken) })
  const items = (body as { value?: unknown[] }).value ?? []
  return items.flatMap((raw) => {
    const item = raw as { id?: unknown; name?: unknown; isDefaultCalendar?: unknown; canEdit?: unknown }
    if (typeof item?.id !== 'string') return []
    return [{
      id: item.id,
      summary: typeof item.name === 'string' ? item.name : item.id,
      primary: item.isDefaultCalendar === true,
      accessRole: item.canEdit === true ? 'writer' : 'reader',
    }]
  })
}

/**
 * Every occurrence between two instants, recurring events expanded. Bounded:
 * a range that needs more than ten pages of a hundred is refused, never cut
 * short, because a silently truncated week reads as free time.
 */
export const listMicrosoftEvents = async (
  fetchImpl: FetchLike<string>,
  accessToken: string,
  input: { calendarId?: string; timeMin: string; timeMax: string; query?: string; maxResults?: number },
): Promise<MicrosoftCalendarEvent[]> => {
  let url: string | undefined = `${calendarPath(input.calendarId)}/calendarView?${new URLSearchParams({
    startDateTime: new Date(input.timeMin).toISOString(),
    endDateTime: new Date(input.timeMax).toISOString(),
    '$select': EVENT_SELECT,
    '$orderby': 'start/dateTime',
    '$top': String(PAGE_SIZE),
  })}`
  const events: MicrosoftCalendarEvent[] = []
  for (let page = 0; page < MAX_PAGES && url; page += 1) {
    const { body } = await requestJson(fetchImpl, 'calendarView.list', url, { headers: headers(accessToken) })
    const value = body as { value?: unknown[]; '@odata.nextLink'?: unknown }
    events.push(...(value.value ?? []).flatMap(toEvent))
    url = typeof value['@odata.nextLink'] === 'string' ? assertGraphPageUrl(value['@odata.nextLink']) : undefined
  }
  if (url) throw new MicrosoftCalendarShapeError('too many events in the range')
  // `query` is the person's own search words, matched as a search would.
  const needle = input.query?.trim().toLowerCase()
  const found = needle
    ? events.filter((event) => [event.title, event.location ?? '', event.description ?? '']
        .some((field) => field.toLowerCase().includes(needle)))
    : events
  return input.maxResults ? found.slice(0, Math.min(Math.max(input.maxResults, 1), 100)) : found
}

/** The person's own busy time, from their events: Graph's getSchedule does not serve personal accounts. */
export const listMicrosoftBusyBlocks = async (
  fetchImpl: FetchLike<string>,
  accessToken: string,
  input: { timeMin: string; timeMax: string; email: string },
): Promise<{ email: string; start: string; end: string }[]> => {
  const events = await listMicrosoftEvents(fetchImpl, accessToken, input)
  return events
    .filter((event) => event.status !== 'cancelled' && !event.free)
    .map((event) => ({
      email: input.email,
      start: event.allDay ? new Date(`${event.start}T00:00:00Z`).toISOString() : event.start,
      end: event.allDay ? new Date(`${event.end}T00:00:00Z`).toISOString() : event.end,
    }))
}

const toGraphTime = (value: string): { dateTime: string; timeZone: string } => {
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) throw new Error('[comms-microsoft] an event time is not a date and time')
  return { dateTime: new Date(parsed).toISOString().slice(0, -1), timeZone: 'UTC' }
}

export type MicrosoftEventInput = {
  calendarId?: string
  title: string
  start: string
  end: string
  description?: string
  location?: string
  attendees?: string[]
  /** Graph's idempotency key for a create, fresh per attempt. */
  transactionId?: string
}

const eventBody = (input: Partial<MicrosoftEventInput>): Record<string, unknown> => ({
  ...(input.title !== undefined ? { subject: input.title } : {}),
  ...(input.start !== undefined ? { start: toGraphTime(input.start) } : {}),
  ...(input.end !== undefined ? { end: toGraphTime(input.end) } : {}),
  ...(input.description !== undefined ? { body: { contentType: 'text', content: input.description } } : {}),
  ...(input.location !== undefined ? { location: { displayName: input.location } } : {}),
  ...(input.attendees !== undefined
    ? { attendees: input.attendees.map((address) => ({ emailAddress: { address }, type: 'required' })) }
    : {}),
  ...(input.transactionId ? { transactionId: input.transactionId } : {}),
})

const oneEvent = (body: unknown): MicrosoftCalendarEvent => {
  const [event] = toEvent(body)
  if (!event) throw new MicrosoftCalendarShapeError('no event')
  return event
}

/** Graph sends the invitations itself when an event has attendees. */
export const createMicrosoftEvent = async (
  fetchImpl: FetchLike<string>, accessToken: string, input: MicrosoftEventInput,
): Promise<MicrosoftCalendarEvent> => {
  const { body } = await requestJson(fetchImpl, 'events.create', `${calendarPath(input.calendarId)}/events`, {
    method: 'POST', headers: headers(accessToken, true), body: JSON.stringify(eventBody(input)),
  })
  return oneEvent(body)
}

/**
 * Whether changing this event makes Microsoft tell somebody else: Graph mails
 * the attendees of an event its organizer changes, and offers no way to turn
 * that off. `selfEmail` is the account acting. A meeting somebody else
 * organizes and a repeating series (whose single occurrences may have
 * attendees of their own) count as reaching others, so they are asked about.
 */
export const microsoftEventReachesOthers = async (
  fetchImpl: FetchLike<string>, accessToken: string, input: { eventId: string; selfEmail: string },
): Promise<boolean> => {
  const { body } = await requestJson(fetchImpl, 'events.get',
    `${MICROSOFT_GRAPH_BASE}/me/events/${encodeURIComponent(input.eventId)}`
      + `?${new URLSearchParams({ '$select': 'id,attendees,isOrganizer,type' })}`,
    { headers: headers(accessToken) })
  const event = body as Pick<RawEvent, 'id' | 'attendees'> & { isOrganizer?: unknown; type?: unknown }
  if (typeof event?.id !== 'string') throw new MicrosoftCalendarShapeError('no event')
  if (event.isOrganizer !== true || event.type === 'seriesMaster') return true
  return (event.attendees ?? []).some((attendee) =>
    text(attendee?.emailAddress?.address)?.toLowerCase() !== input.selfEmail.toLowerCase())
}

export const updateMicrosoftEvent = async (
  fetchImpl: FetchLike<string>, accessToken: string, input: Partial<MicrosoftEventInput> & { eventId: string },
): Promise<MicrosoftCalendarEvent> => {
  const { body } = await requestJson(fetchImpl, 'events.update',
    `${MICROSOFT_GRAPH_BASE}/me/events/${encodeURIComponent(input.eventId)}`, {
      method: 'PATCH', headers: headers(accessToken, true),
      body: JSON.stringify(eventBody({ ...input, transactionId: undefined })),
    })
  return oneEvent(body)
}

/** On the organizer's calendar, Graph tells the attendees the event is cancelled. */
export const deleteMicrosoftEvent = async (
  fetchImpl: FetchLike<string>, accessToken: string, input: { eventId: string },
): Promise<void> => {
  await requestJson(fetchImpl, 'events.delete', `${MICROSOFT_GRAPH_BASE}/me/events/${encodeURIComponent(input.eventId)}`, {
    method: 'DELETE', headers: headers(accessToken), emptyOk: true, notFoundOk: true,
  })
}

const RESPONSE_ACTION = {
  accepted: 'accept',
  declined: 'decline',
  tentative: 'tentativelyAccept',
} as const

/** Answer an invitation; Graph sends the reply to the organizer, then the event is read back. */
export const respondToMicrosoftEvent = async (
  fetchImpl: FetchLike<string>,
  accessToken: string,
  input: { eventId: string; response: keyof typeof RESPONSE_ACTION; comment?: string },
): Promise<MicrosoftCalendarEvent> => {
  const path = `${MICROSOFT_GRAPH_BASE}/me/events/${encodeURIComponent(input.eventId)}`
  await requestJson(fetchImpl, 'events.respond', `${path}/${RESPONSE_ACTION[input.response]}`, {
    method: 'POST', headers: headers(accessToken, true), emptyOk: true,
    body: JSON.stringify({ sendResponse: true, ...(input.comment ? { comment: input.comment } : {}) }),
  })
  const { body } = await requestJson(fetchImpl, 'events.get',
    `${path}?${new URLSearchParams({ '$select': EVENT_SELECT })}`, { headers: headers(accessToken) })
  return oneEvent(body)
}

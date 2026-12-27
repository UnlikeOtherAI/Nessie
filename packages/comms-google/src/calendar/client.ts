import {
  requestJson,
  encodeForm,
  CALENDAR_API_BASE,
  type FetchLike,
} from '../http.js'

const auth = (accessToken: string): Record<string, string> => ({
  authorization: `Bearer ${accessToken}`,
})

const authJson = (accessToken: string): Record<string, string> => ({
  ...auth(accessToken),
  'content-type': 'application/json',
})

export type CalendarSummary = {
  id: string
  summary: string
  primary: boolean
  accessRole: string
}

export const listCalendars = async (
  fetchImpl: FetchLike,
  accessToken: string,
): Promise<CalendarSummary[]> => {
  const { body } = await requestJson(
    fetchImpl,
    'calendarList.list',
    `${CALENDAR_API_BASE}/users/me/calendarList`,
    { headers: auth(accessToken) },
  )
  const items = (body as { items?: unknown[] }).items ?? []
  return items.flatMap((raw) => {
    const item = raw as {
      id?: unknown
      summary?: unknown
      primary?: unknown
      accessRole?: unknown
    }
    if (typeof item?.id !== 'string') return []
    return [{
      id: item.id,
      summary: typeof item.summary === 'string' ? item.summary : item.id,
      primary: item.primary === true,
      accessRole: typeof item.accessRole === 'string' ? item.accessRole : 'reader',
    }]
  })
}

export type CalendarEvent = {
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
  /** Marked "show as free" (`transparency: transparent`): nobody is busy. */
  free?: boolean
  /** Private or confidential: its details stay its owner's. */
  private?: boolean
  /** An out-of-office event (`eventType: outOfOffice`): its owner is away. */
  away?: boolean
  /** A working-location marker (`eventType: workingLocation`): where its owner works, not an event. */
  workingLocation?: boolean
  /** The meeting's own name (`iCalUID`): the same on every guest's calendar, at any provider. */
  uid?: string
  /** The calendar's owner said no to it: it is on their calendar, and not their time. */
  declined?: boolean
}

type RawEvent = {
  id?: unknown
  summary?: unknown
  location?: unknown
  description?: unknown
  status?: unknown
  transparency?: unknown
  visibility?: unknown
  eventType?: unknown
  iCalUID?: unknown
  hangoutLink?: unknown
  start?: { dateTime?: unknown; date?: unknown }
  end?: { dateTime?: unknown; date?: unknown }
  organizer?: { email?: unknown }
  attendees?: { email?: unknown; responseStatus?: unknown; self?: unknown }[]
  conferenceData?: { entryPoints?: { uri?: unknown; entryPointType?: unknown }[] }
}

const readTime = (slot: { dateTime?: unknown; date?: unknown } | undefined): {
  value: string
  allDay: boolean
} => {
  if (typeof slot?.dateTime === 'string') {
    return { value: slot.dateTime, allDay: false }
  }
  if (typeof slot?.date === 'string') {
    return { value: slot.date, allDay: true }
  }
  return { value: '', allDay: false }
}

const readMeetingUri = (event: RawEvent): string | undefined => {
  if (typeof event.hangoutLink === 'string' && event.hangoutLink.length > 0) {
    return event.hangoutLink
  }
  for (const entry of event.conferenceData?.entryPoints ?? []) {
    if (entry?.entryPointType === 'video' && typeof entry.uri === 'string') {
      return entry.uri
    }
  }
  return undefined
}

const toEvent = (raw: unknown): CalendarEvent[] => {
  const event = raw as RawEvent
  if (typeof event?.id !== 'string') return []
  const start = readTime(event.start)
  const end = readTime(event.end)
  const meetingUri = readMeetingUri(event)
  return [{
    id: event.id,
    title: typeof event.summary === 'string' ? event.summary : '(no title)',
    start: start.value,
    end: end.value,
    allDay: start.allDay,
    ...(typeof event.location === 'string' ? { location: event.location } : {}),
    ...(typeof event.description === 'string'
      ? { description: event.description }
      : {}),
    attendees: (event.attendees ?? []).flatMap((attendee) =>
      typeof attendee?.email === 'string'
        ? [{
            email: attendee.email,
            responseStatus:
              typeof attendee.responseStatus === 'string'
                ? attendee.responseStatus
                : 'needsAction',
          }]
        : [],
    ),
    ...(meetingUri ? { meetingUri } : {}),
    ...(typeof event.organizer?.email === 'string'
      ? { organizerEmail: event.organizer.email }
      : {}),
    status: typeof event.status === 'string' ? event.status : 'confirmed',
    ...(event.transparency === 'transparent' ? { free: true } : {}),
    ...(event.visibility === 'private' || event.visibility === 'confidential' ? { private: true } : {}),
    ...(event.eventType === 'outOfOffice' ? { away: true } : {}),
    ...(event.eventType === 'workingLocation' ? { workingLocation: true } : {}),
    ...(typeof event.iCalUID === 'string' && event.iCalUID.length > 0 ? { uid: event.iCalUID } : {}),
    ...((event.attendees ?? []).some((attendee) => attendee?.self === true && attendee.responseStatus === 'declined')
      ? { declined: true } : {}),
  }]
}

export const listEvents = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: {
    calendarId?: string
    timeMin?: string
    timeMax?: string
    query?: string
    maxResults?: number
  },
): Promise<CalendarEvent[]> => {
  const params: Record<string, string> = {
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: String(Math.min(Math.max(input.maxResults ?? 25, 1), 100)),
  }
  if (input.timeMin) params.timeMin = input.timeMin
  if (input.timeMax) params.timeMax = input.timeMax
  if (input.query) params.q = input.query
  const calendarId = input.calendarId ?? 'primary'
  const { body } = await requestJson(
    fetchImpl,
    'events.list',
    `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events`
      + `?${encodeForm(params)}`,
    { headers: auth(accessToken) },
  )
  return ((body as { items?: unknown[] }).items ?? []).flatMap(toEvent)
}

const RANGE_PAGE_SIZE = 250
const RANGE_MAX_PAGES = 8

/**
 * Every occurrence between two instants, recurring events expanded, read a
 * page at a time. A range that needs more than eight pages of 250 answers null
 * instead of a cut-short list, because a silently shortened week reads as free
 * time.
 */
export const listEventsInRange = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { calendarId?: string; timeMin: string; timeMax: string },
): Promise<CalendarEvent[] | null> => {
  const calendarId = input.calendarId ?? 'primary'
  const events: CalendarEvent[] = []
  let pageToken: string | undefined
  for (let page = 0; page < RANGE_MAX_PAGES; page += 1) {
    const { body } = await requestJson(
      fetchImpl,
      'events.list',
      `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events?${encodeForm({
        singleEvents: 'true', orderBy: 'startTime', maxResults: String(RANGE_PAGE_SIZE),
        timeMin: input.timeMin, timeMax: input.timeMax, ...(pageToken ? { pageToken } : {}),
      })}`,
      { headers: auth(accessToken) },
    )
    const value = body as { items?: unknown[]; nextPageToken?: unknown }
    events.push(...(value.items ?? []).flatMap(toEvent))
    pageToken = typeof value.nextPageToken === 'string' && value.nextPageToken ? value.nextPageToken : undefined
    if (!pageToken) return events
  }
  return null
}

export type BusyBlock = { email: string; start: string; end: string }

/**
 * Free/busy for the caller and optionally other people. Returns times only —
 * never titles, guests or notes — which is why it has its own narrow scope
 * rather than riding on calendar read.
 */
export const queryFreeBusy = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { timeMin: string; timeMax: string; emails: string[] },
): Promise<BusyBlock[]> => {
  const { body } = await requestJson(
    fetchImpl,
    'freeBusy.query',
    `${CALENDAR_API_BASE}/freeBusy`,
    {
      method: 'POST',
      headers: authJson(accessToken),
      body: JSON.stringify({
        timeMin: input.timeMin,
        timeMax: input.timeMax,
        items: input.emails.map((email) => ({ id: email })),
      }),
    },
  )
  const calendars = (body as {
    calendars?: Record<string, { errors?: unknown[]; busy?: { start?: unknown; end?: unknown }[] }>
  }).calendars ?? {}
  const blocks: BusyBlock[] = []
  for (const email of input.emails) {
    const entry = calendars[email]
    if (!entry || entry.errors?.length || !Array.isArray(entry.busy)) {
      throw new Error('CALENDAR_AVAILABILITY_UNAVAILABLE')
    }
    for (const slot of entry.busy) {
      if (typeof slot?.start !== 'string' || typeof slot.end !== 'string'
        || !Number.isFinite(Date.parse(slot.start)) || !Number.isFinite(Date.parse(slot.end))
        || Date.parse(slot.end) <= Date.parse(slot.start)) throw new Error('CALENDAR_AVAILABILITY_UNAVAILABLE')
      blocks.push({ email, start: slot.start, end: slot.end })
    }
  }
  return blocks
}

export type CreateEventInput = {
  calendarId?: string
  title: string
  start: string
  end: string
  description?: string
  location?: string
  attendees?: string[]
  /** Attach a Google Meet link to the event itself. */
  addMeet?: boolean
  /** Google's async conference request id; must be unique per attempt. */
  conferenceRequestId?: string
  /** 'all' emails the guests, 'none' does not. */
  sendUpdates?: 'all' | 'externalOnly' | 'none'
}

const eventBody = (input: CreateEventInput): Record<string, unknown> => ({
  summary: input.title,
  start: { dateTime: input.start },
  end: { dateTime: input.end },
  ...(input.description ? { description: input.description } : {}),
  ...(input.location ? { location: input.location } : {}),
  ...(input.attendees && input.attendees.length > 0
    ? { attendees: input.attendees.map((email) => ({ email })) }
    : {}),
  ...(input.addMeet && input.conferenceRequestId
    ? {
        conferenceData: {
          createRequest: {
            requestId: input.conferenceRequestId,
            conferenceSolutionKey: { type: 'hangoutsMeet' },
          },
        },
      }
    : {}),
})

/**
 * Create an event, optionally with a Meet link.
 *
 * `conferenceDataVersion=1` is required or Google silently drops the
 * conference request. Google answers immediately with the conference in
 * `pending`; the link appears on a subsequent read, so callers must not treat a
 * missing `meetingUri` in this response as a failure.
 */
export const createEvent = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: CreateEventInput,
): Promise<CalendarEvent> => {
  const params: Record<string, string> = {
    sendUpdates: input.sendUpdates ?? 'all',
  }
  if (input.addMeet) params.conferenceDataVersion = '1'
  const calendarId = input.calendarId ?? 'primary'
  const { body } = await requestJson(
    fetchImpl,
    'events.insert',
    `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events`
      + `?${encodeForm(params)}`,
    {
      method: 'POST',
      headers: authJson(accessToken),
      body: JSON.stringify(eventBody(input)),
    },
  )
  const [event] = toEvent(body)
  if (!event) throw new Error('[comms-google] Calendar returned no event')
  return event
}

/**
 * Whether changing this event makes Google tell somebody else. Google mails
 * every guest when `patchEvent` runs with its default `sendUpdates: 'all'`,
 * whatever the change is, so the answer is read from the event itself and never
 * from what the caller says about it.
 *
 * `selfEmail` is the account acting: it alone does not count. Everything Google
 * does not say plainly counts as somebody else, so an uncertain event is asked
 * about: a shortened guest list, a copy of somebody else's event, and a
 * repeating series, whose single occurrences may have guests of their own.
 */
export const eventReachesOthers = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { calendarId?: string; eventId: string; selfEmail: string },
): Promise<boolean> => {
  const calendarId = input.calendarId ?? 'primary'
  const { body } = await requestJson(
    fetchImpl,
    'events.get',
    `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}`
      + `/events/${encodeURIComponent(input.eventId)}`,
    { headers: auth(accessToken) },
  )
  const event = body as RawEvent & {
    attendeesOmitted?: unknown
    organizer?: { email?: unknown; self?: unknown }
    recurrence?: unknown
  }
  if (typeof event?.id !== 'string') throw new Error('[comms-google] Calendar returned no event')
  const isSelf = (email: unknown): boolean =>
    typeof email === 'string' && email.toLowerCase() === input.selfEmail.toLowerCase()
  if (event.attendeesOmitted === true) return true
  if (Array.isArray(event.recurrence) && event.recurrence.length > 0) return true
  if (event.organizer && event.organizer.self !== true && !isSelf(event.organizer.email)) return true
  return (event.attendees ?? []).some((attendee) => !isSelf(attendee?.email))
}

export const patchEvent = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: Partial<CreateEventInput> & { eventId: string },
): Promise<CalendarEvent> => {
  const calendarId = input.calendarId ?? 'primary'
  const patch: Record<string, unknown> = {}
  if (input.title !== undefined) patch.summary = input.title
  if (input.start !== undefined) patch.start = { dateTime: input.start }
  if (input.end !== undefined) patch.end = { dateTime: input.end }
  if (input.description !== undefined) patch.description = input.description
  if (input.location !== undefined) patch.location = input.location
  if (input.attendees !== undefined) {
    patch.attendees = input.attendees.map((email) => ({ email }))
  }
  const { body } = await requestJson(
    fetchImpl,
    'events.patch',
    `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}`
      + `/events/${encodeURIComponent(input.eventId)}`
      + `?${encodeForm({ sendUpdates: input.sendUpdates ?? 'all' })}`,
    {
      method: 'PATCH',
      headers: authJson(accessToken),
      body: JSON.stringify(patch),
    },
  )
  const [event] = toEvent(body)
  if (!event) throw new Error('[comms-google] Calendar returned no event')
  return event
}

export const deleteEvent = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { calendarId?: string; eventId: string; sendUpdates?: 'all' | 'none' },
): Promise<void> => {
  const calendarId = input.calendarId ?? 'primary'
  await requestJson(
    fetchImpl,
    'events.delete',
    `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}`
      + `/events/${encodeURIComponent(input.eventId)}`
      + `?${encodeForm({ sendUpdates: input.sendUpdates ?? 'all' })}`,
    { method: 'DELETE', headers: auth(accessToken), notFoundOk: true },
  )
}

/**
 * Respond to an invitation on somebody else's event.
 *
 * Distinct from `patchEvent`: you are changing only your own attendee row, and
 * Calendar rejects a patch that tries to edit an event you do not own. Most of
 * what lands in a calendar is an invitation, so without this the tools can
 * manage your own events and do nothing about everyone else's.
 */
export const respondToEvent = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: {
    calendarId?: string
    eventId: string
    response: 'accepted' | 'declined' | 'tentative'
    selfEmail: string
    comment?: string
  },
): Promise<CalendarEvent> => {
  const calendarId = input.calendarId ?? 'primary'
  const path = `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}`
    + `/events/${encodeURIComponent(input.eventId)}`
  const { body: current } = await requestJson(
    fetchImpl,
    'events.get',
    path,
    { headers: auth(accessToken) },
  )
  const existing = (current as RawEvent).attendees ?? []
  const self = existing.find(
    (attendee) =>
      typeof attendee?.email === 'string'
      && attendee.email.toLowerCase() === input.selfEmail.toLowerCase(),
  )
  if (!self) {
    throw new Error('[comms-google] you are not an attendee of that event')
  }
  // Send back the whole attendee list with only our row changed: Calendar
  // replaces the array wholesale, so patching with just ourselves would drop
  // everybody else's responses.
  const attendees = existing.map((attendee) =>
    attendee === self
      ? {
          email: input.selfEmail,
          responseStatus: input.response,
          ...(input.comment ? { comment: input.comment } : {}),
        }
      : attendee,
  )
  const { body } = await requestJson(
    fetchImpl,
    'events.patch',
    `${path}?${encodeForm({ sendUpdates: 'all' })}`,
    {
      method: 'PATCH',
      headers: authJson(accessToken),
      body: JSON.stringify({ attendees }),
    },
  )
  const [event] = toEvent(body)
  if (!event) throw new Error('[comms-google] Calendar returned no event')
  return event
}

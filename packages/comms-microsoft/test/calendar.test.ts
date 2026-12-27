import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  createMicrosoftEvent,
  deleteMicrosoftEvent,
  listMicrosoftBusyBlocks,
  listMicrosoftCalendars,
  listMicrosoftEvents,
  MicrosoftApiError,
  microsoftEventReachesOthers,
  MicrosoftCalendarShapeError,
  respondToMicrosoftEvent,
} from '../src/index.js'
import type { FetchLike } from '../src/http.js'

/**
 * Recorded from Microsoft Graph's v1.0 documentation (microsoft-graph-docs-
 * contrib, api-reference/v1.0): "Create event" 201 body, the event resource,
 * "List calendars", "Delete event" 204 and "event: accept" 202. No real
 * Microsoft account answered these; the shapes are the documented ones.
 */
const DOCUMENTED_EVENT = {
  '@odata.etag': 'W/"ZlnW4RIAV06KYYwlrfNZvQAALfZeRQ=="',
  id: 'AAMkAGI1AAAt9AHjAAA=',
  subject: "Let's go brunch",
  bodyPreview: 'Does noon work for you?',
  importance: 'normal',
  sensitivity: 'normal',
  isAllDay: false,
  isCancelled: false,
  isOrganizer: true,
  showAs: 'busy',
  type: 'singleInstance',
  onlineMeeting: null,
  start: { dateTime: '2017-04-15T18:00:00.0000000', timeZone: 'UTC' },
  end: { dateTime: '2017-04-15T19:00:00.0000000', timeZone: 'UTC' },
  location: { displayName: "Harry's Bar", locationType: 'default', uniqueId: "Harry's Bar", uniqueIdType: 'private' },
  attendees: [{
    type: 'required',
    status: { response: 'none', time: '0001-01-01T00:00:00Z' },
    emailAddress: { name: 'Samantha Booth', address: 'samanthab@contoso.com' },
  }],
  organizer: { emailAddress: { name: 'Dana Swope', address: 'danas@contoso.com' } },
}

type Call = { url: string; method?: string; headers?: Record<string, string>; body?: string }

const recorder = (answers: Array<{ status: number; body?: unknown }>) => {
  const calls: Call[] = []
  const fetch: FetchLike = async (url, init) => {
    assert.ok(init?.body === undefined || typeof init.body === 'string')
    calls.push({ url, ...init, body: init?.body })
    const answer = answers.shift() ?? { status: 500, body: { error: { code: 'unexpected' } } }
    return {
      ok: answer.status >= 200 && answer.status < 300,
      status: answer.status,
      json: async () => {
        if (answer.body === undefined) throw new SyntaxError('Unexpected end of JSON input')
        return answer.body
      },
      text: async () => JSON.stringify(answer.body ?? ''),
    }
  }
  return { calls, fetch }
}

test('lists a range of the default calendar in UTC and reads the documented event', async () => {
  const { calls, fetch } = recorder([{ status: 200, body: { value: [DOCUMENTED_EVENT] } }])
  const events = await listMicrosoftEvents(fetch, 'token', {
    timeMin: '2017-04-15T00:00:00+02:00', timeMax: '2017-04-16T00:00:00+02:00',
  })
  const url = new URL(calls[0]!.url)
  assert.equal(url.origin + url.pathname, 'https://graph.microsoft.com/v1.0/me/calendarView')
  assert.equal(url.searchParams.get('startDateTime'), '2017-04-14T22:00:00.000Z')
  assert.equal(url.searchParams.get('endDateTime'), '2017-04-15T22:00:00.000Z')
  assert.equal(calls[0]!.headers?.Prefer, 'outlook.timezone="UTC"')
  assert.equal(calls[0]!.headers?.authorization, 'Bearer token')
  assert.deepEqual(events, [{
    id: 'AAMkAGI1AAAt9AHjAAA=',
    title: "Let's go brunch",
    start: '2017-04-15T18:00:00.000Z',
    end: '2017-04-15T19:00:00.000Z',
    allDay: false,
    location: "Harry's Bar",
    description: 'Does noon work for you?',
    attendees: [{ email: 'samanthab@contoso.com', responseStatus: 'none' }],
    organizerEmail: 'danas@contoso.com',
    status: 'confirmed',
    free: false,
    private: false,
    away: false,
    declined: false,
  }])
  assert.ok(url.searchParams.get('$select')?.split(',').includes('iCalUId'))
  assert.ok(url.searchParams.get('$select')?.split(',').includes('responseStatus'))
})

test('reads a meeting\'s own name and the owner\'s "no" to it', async () => {
  const { fetch } = recorder([{ status: 200, body: { value: [
    { ...DOCUMENTED_EVENT, id: 'going', iCalUId: '040000008200E00074C5B7101A82E008',
      responseStatus: { response: 'accepted', time: '2017-04-10T08:00:00Z' } },
    { ...DOCUMENTED_EVENT, id: 'not-going', iCalUId: '040000008200E00074C5B7101A82E009',
      responseStatus: { response: 'declined', time: '2017-04-10T08:00:00Z' } },
  ] } }])
  const events = await listMicrosoftEvents(fetch, 'token', { timeMin: '2017-04-15T00:00:00Z', timeMax: '2017-04-16T00:00:00Z' })
  assert.deepEqual(events.map((event) => [event.id, event.uid, event.declined]), [
    ['going', '040000008200E00074C5B7101A82E008', false],
    ['not-going', '040000008200E00074C5B7101A82E009', true],
  ])
})

test('reads an event shown as "away" as out of office', async () => {
  const { fetch } = recorder([{ status: 200, body: { value: [
    { ...DOCUMENTED_EVENT, id: 'oof', showAs: 'oof' },
    { ...DOCUMENTED_EVENT, id: 'elsewhere', showAs: 'workingElsewhere' },
  ] } }])
  const events = await listMicrosoftEvents(fetch, 'token', { timeMin: '2017-04-15T00:00:00Z', timeMax: '2017-04-16T00:00:00Z' })
  assert.deepEqual(events.map((event) => [event.id, event.away, event.free]), [
    ['oof', true, false],
    // Working elsewhere is still working: busy, and not away.
    ['elsewhere', false, false],
  ])
})

test('reads an all-day, private and free event for what it is', async () => {
  const { fetch } = recorder([{ status: 200, body: { value: [{
    ...DOCUMENTED_EVENT,
    id: 'all-day',
    isAllDay: true,
    showAs: 'free',
    sensitivity: 'private',
    start: { dateTime: '2017-04-15T00:00:00.0000000', timeZone: 'UTC' },
    end: { dateTime: '2017-04-16T00:00:00.0000000', timeZone: 'UTC' },
  }] } }])
  const [event] = await listMicrosoftEvents(fetch, 'token', { timeMin: '2017-04-15T00:00:00Z', timeMax: '2017-04-16T00:00:00Z' })
  assert.equal(event!.allDay, true)
  assert.equal(event!.start, '2017-04-15')
  assert.equal(event!.end, '2017-04-16')
  assert.equal(event!.free, true)
  assert.equal(event!.private, true)
})

test('follows Graph pages only on the Graph host, and refuses a range it cannot finish', async () => {
  const next = 'https://graph.microsoft.com/v1.0/me/calendarView?$skiptoken=abc'
  const paged = recorder([
    { status: 200, body: { value: [DOCUMENTED_EVENT], '@odata.nextLink': next } },
    { status: 200, body: { value: [{ ...DOCUMENTED_EVENT, id: 'second' }] } },
  ])
  const events = await listMicrosoftEvents(paged.fetch, 'token', { timeMin: '2017-04-15T00:00:00Z', timeMax: '2017-04-16T00:00:00Z' })
  assert.deepEqual(events.map((event) => event.id), ['AAMkAGI1AAAt9AHjAAA=', 'second'])
  assert.equal(paged.calls[1]!.url, next)

  const foreign = recorder([{ status: 200, body: { value: [], '@odata.nextLink': 'https://evil.example/v1.0/me' } }])
  await assert.rejects(listMicrosoftEvents(foreign.fetch, 'token', { timeMin: '2017-04-15T00:00:00Z', timeMax: '2017-04-16T00:00:00Z' }))

  const endless = recorder(Array.from({ length: 11 }, () => ({ status: 200, body: { value: [], '@odata.nextLink': next } })))
  await assert.rejects(listMicrosoftEvents(endless.fetch, 'token', { timeMin: '2017-04-15T00:00:00Z', timeMax: '2017-04-16T00:00:00Z' }),
    MicrosoftCalendarShapeError)
})

test('refuses an event in a zone it did not ask for, rather than misreading the time', async () => {
  const { fetch } = recorder([{ status: 200, body: { value: [{
    ...DOCUMENTED_EVENT, start: { dateTime: '2017-04-15T11:00:00.0000000', timeZone: 'Pacific Standard Time' },
  }] } }])
  await assert.rejects(listMicrosoftEvents(fetch, 'token', { timeMin: '2017-04-15T00:00:00Z', timeMax: '2017-04-16T00:00:00Z' }),
    MicrosoftCalendarShapeError)
})

test('a missing calendar permission is a typed Graph refusal, never an empty week', async () => {
  const { fetch } = recorder([{ status: 403, body: { error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } } }])
  await assert.rejects(
    listMicrosoftEvents(fetch, 'token', { timeMin: '2017-04-15T00:00:00Z', timeMax: '2017-04-16T00:00:00Z' }),
    (error: unknown) => error instanceof MicrosoftApiError && error.authorizationBlocked && !error.retryable,
  )
  const expired = recorder([{ status: 401, body: { error: { code: 'InvalidAuthenticationToken' } } }])
  await assert.rejects(
    listMicrosoftEvents(expired.fetch, 'token', { timeMin: '2017-04-15T00:00:00Z', timeMax: '2017-04-16T00:00:00Z' }),
    (error: unknown) => error instanceof MicrosoftApiError && error.needsReauthorization,
  )
})

test('busy time leaves out free and cancelled events', async () => {
  const { fetch } = recorder([{ status: 200, body: { value: [
    DOCUMENTED_EVENT,
    { ...DOCUMENTED_EVENT, id: 'free', showAs: 'free' },
    { ...DOCUMENTED_EVENT, id: 'gone', isCancelled: true },
  ] } }])
  const blocks = await listMicrosoftBusyBlocks(fetch, 'token', {
    timeMin: '2017-04-15T00:00:00Z', timeMax: '2017-04-16T00:00:00Z', email: 'dana@contoso.com',
  })
  assert.deepEqual(blocks, [{ email: 'dana@contoso.com', start: '2017-04-15T18:00:00.000Z', end: '2017-04-15T19:00:00.000Z' }])
})

test('lists calendars as the Google tools name them', async () => {
  const { fetch } = recorder([{ status: 200, body: { value: [
    { id: 'AAMkAGViNDU7zAAAAAGtlAAA=', name: 'Calendar', isDefaultCalendar: true, canEdit: true },
    { id: 'birthdays', name: 'Birthdays', isDefaultCalendar: false, canEdit: false },
  ] } }])
  assert.deepEqual(await listMicrosoftCalendars(fetch, 'token'), [
    { id: 'AAMkAGViNDU7zAAAAAGtlAAA=', summary: 'Calendar', primary: true, accessRole: 'writer' },
    { id: 'birthdays', summary: 'Birthdays', primary: false, accessRole: 'reader' },
  ])
})

test('creates an event in UTC with the documented body and an idempotency key', async () => {
  const { calls, fetch } = recorder([{ status: 201, body: DOCUMENTED_EVENT }])
  const event = await createMicrosoftEvent(fetch, 'token', {
    title: "Let's go brunch", start: '2017-04-15T20:00:00+02:00', end: '2017-04-15T21:00:00+02:00',
    description: 'Does noon work for you?', location: "Harry's Bar", attendees: ['samanthab@contoso.com'],
    transactionId: '7E163156-7762-4BEB-A1C6-729EA81755A7',
  })
  assert.equal(calls[0]!.method, 'POST')
  assert.equal(calls[0]!.url, 'https://graph.microsoft.com/v1.0/me/events')
  assert.deepEqual(JSON.parse(calls[0]!.body!), {
    subject: "Let's go brunch",
    start: { dateTime: '2017-04-15T18:00:00.000', timeZone: 'UTC' },
    end: { dateTime: '2017-04-15T19:00:00.000', timeZone: 'UTC' },
    body: { contentType: 'text', content: 'Does noon work for you?' },
    location: { displayName: "Harry's Bar" },
    attendees: [{ emailAddress: { address: 'samanthab@contoso.com' }, type: 'required' }],
    transactionId: '7E163156-7762-4BEB-A1C6-729EA81755A7',
  })
  assert.equal(event.id, 'AAMkAGI1AAAt9AHjAAA=')
})

test('deletes with the documented 204 and answers an invitation with the documented 202', async () => {
  const removed = recorder([{ status: 204 }])
  await deleteMicrosoftEvent(removed.fetch, 'token', { eventId: 'AAMkAGI1AAAt9AHjAAA=' })
  assert.equal(removed.calls[0]!.method, 'DELETE')

  const answered = recorder([{ status: 202 }, { status: 200, body: DOCUMENTED_EVENT }])
  await respondToMicrosoftEvent(answered.fetch, 'token', { eventId: 'AAMkAGI1AAAt9AHjAAA=', response: 'tentative', comment: 'Maybe' })
  assert.equal(answered.calls[0]!.url, 'https://graph.microsoft.com/v1.0/me/events/AAMkAGI1AAAt9AHjAAA%3D/tentativelyAccept')
  assert.deepEqual(JSON.parse(answered.calls[0]!.body!), { sendResponse: true, comment: 'Maybe' })
})

test('an event reaches others when anybody but the acting account is on it, or it is not plain that nobody is', async () => {
  const own = { emailAddress: { address: 'DanaS@contoso.com' } }
  const cases: [string, Record<string, unknown>, boolean][] = [
    ['the documented event has a guest', {}, true],
    ['no guests', { attendees: [] }, false],
    ['only the acting account', { attendees: [own] }, false],
    ['a guest without an address', { attendees: [{ emailAddress: {} }] }, true],
    ['somebody else’s meeting', { attendees: [], isOrganizer: false }, true],
    ['a repeating series', { attendees: [], type: 'seriesMaster' }, true],
  ]
  for (const [name, change, expected] of cases) {
    const { calls, fetch } = recorder([{ status: 200, body: { ...DOCUMENTED_EVENT, ...change } }])
    assert.equal(await microsoftEventReachesOthers(fetch, 'token', {
      eventId: 'AAMkAGI1AAAt9AHjAAA=', selfEmail: 'danas@contoso.com',
    }), expected, name)
    const url = new URL(calls[0]!.url)
    assert.equal(url.pathname, '/v1.0/me/events/AAMkAGI1AAAt9AHjAAA%3D')
    assert.equal(url.searchParams.get('$select'), 'id,attendees,isOrganizer,type')
  }
})

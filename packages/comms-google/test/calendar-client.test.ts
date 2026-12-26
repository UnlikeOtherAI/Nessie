import assert from 'node:assert/strict'
import test from 'node:test'

import { createEvent, eventReachesOthers, listEvents, queryFreeBusy, type FetchLike } from '../src/calendar/client.js'

test('reads out of office and a working location for what they are', async () => {
  const fetchImpl: FetchLike = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ items: [
      { id: 'meeting', summary: 'Review', status: 'confirmed',
        start: { dateTime: '2026-11-23T10:00:00+00:00' }, end: { dateTime: '2026-11-23T11:00:00+00:00' } },
      { id: 'ooo', summary: 'Out of office', status: 'confirmed', eventType: 'outOfOffice',
        start: { dateTime: '2026-11-24T09:00:00+00:00' }, end: { dateTime: '2026-11-24T17:00:00+00:00' } },
      { id: 'home', summary: 'Home', status: 'confirmed', eventType: 'workingLocation', transparency: 'transparent',
        start: { date: '2026-11-25' }, end: { date: '2026-11-26' } },
    ] }),
    text: async () => '',
  })
  const events = await listEvents(fetchImpl, 'test-access-token', {
    timeMin: '2026-11-23T00:00:00Z', timeMax: '2026-11-30T00:00:00Z',
  })
  assert.deepEqual(events.map((event) => [event.id, event.away ?? false, event.workingLocation ?? false]), [
    ['meeting', false, false],
    ['ooo', true, false],
    // Where its owner works that day: a marker, not an event.
    ['home', false, true],
  ])
})

test('reads a meeting\'s own name and the owner\'s "no" to it', async () => {
  const fetchImpl: FetchLike = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ items: [
      { id: 'accepted', iCalUID: 'demo@google.com', summary: 'Demo', status: 'confirmed',
        attendees: [{ email: 'me@example.test', self: true, responseStatus: 'accepted' },
          { email: 'other@example.test', responseStatus: 'declined' }],
        start: { dateTime: '2026-11-23T10:00:00+00:00' }, end: { dateTime: '2026-11-23T11:00:00+00:00' } },
      { id: 'declined', iCalUID: 'review@google.com', summary: 'Review', status: 'confirmed',
        attendees: [{ email: 'me@example.test', self: true, responseStatus: 'declined' }],
        start: { dateTime: '2026-11-23T12:00:00+00:00' }, end: { dateTime: '2026-11-23T13:00:00+00:00' } },
      { id: 'alone', summary: 'Focus', status: 'confirmed',
        start: { dateTime: '2026-11-23T14:00:00+00:00' }, end: { dateTime: '2026-11-23T15:00:00+00:00' } },
    ] }),
    text: async () => '',
  })
  const events = await listEvents(fetchImpl, 'test-access-token', {
    timeMin: '2026-11-23T00:00:00Z', timeMax: '2026-11-24T00:00:00Z',
  })
  assert.deepEqual(events.map((event) => [event.id, event.uid, event.declined ?? false]), [
    // Somebody else's "no" is theirs: the calendar's owner is still going.
    ['accepted', 'demo@google.com', false],
    ['declined', 'review@google.com', true],
    ['alone', undefined, false],
  ])
})

test('creates an event with Google Meet and preserves the returned schedule', async () => {
  let request: { body?: string; headers?: Record<string, string>; url: string } | undefined
  const fetchImpl: FetchLike = async (url, init) => {
    request = { body: init?.body, headers: init?.headers, url }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        attendees: [{ email: 'prospect@example.test', responseStatus: 'needsAction' }],
        conferenceData: {
          entryPoints: [{ entryPointType: 'video', uri: 'https://meet.google.com/abc-defg-hij' }],
        },
        end: { dateTime: '2026-09-15T10:30:00+01:00' },
        id: 'sales-call',
        start: { dateTime: '2026-09-15T10:00:00+01:00' },
        status: 'confirmed',
        summary: 'Prospect discovery call',
      }),
      text: async () => '',
    }
  }

  const event = await createEvent(fetchImpl, 'test-access-token', {
    addMeet: true,
    attendees: ['prospect@example.test'],
    conferenceRequestId: 'meet-request-123',
    description: 'Research findings and next steps.',
    end: '2026-09-15T10:30:00+01:00',
    start: '2026-09-15T10:00:00+01:00',
    title: 'Prospect discovery call',
  })

  assert.equal(
    request?.url,
    'https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=all&conferenceDataVersion=1',
  )
  assert.equal(request?.headers?.authorization, 'Bearer test-access-token')
  assert.deepEqual(JSON.parse(request?.body ?? ''), {
    attendees: [{ email: 'prospect@example.test' }],
    conferenceData: {
      createRequest: {
        conferenceSolutionKey: { type: 'hangoutsMeet' },
        requestId: 'meet-request-123',
      },
    },
    description: 'Research findings and next steps.',
    end: { dateTime: '2026-09-15T10:30:00+01:00' },
    start: { dateTime: '2026-09-15T10:00:00+01:00' },
    summary: 'Prospect discovery call',
  })
  assert.deepEqual(event, {
    attendees: [{ email: 'prospect@example.test', responseStatus: 'needsAction' }],
    allDay: false,
    end: '2026-09-15T10:30:00+01:00',
    id: 'sales-call',
    meetingUri: 'https://meet.google.com/abc-defg-hij',
    start: '2026-09-15T10:00:00+01:00',
    status: 'confirmed',
    title: 'Prospect discovery call',
  })
})


test('free/busy refuses missing, failed and malformed calendar evidence instead of reporting free time', async () => {
  for (const body of [{}, { calendars: { owner: { errors: [{ reason: 'notFound' }] } } },
    { calendars: { owner: { busy: [{ start: 'bad', end: 'bad' }] } } }]) {
    const fetchImpl: FetchLike = async () => ({ ok: true, status: 200, json: async () => body, text: async () => '' })
    await assert.rejects(queryFreeBusy(fetchImpl, 'fixture-token', {
      timeMin: '2026-10-22T10:00:00Z', timeMax: '2026-10-22T11:00:00Z', emails: ['owner'],
    }), /CALENDAR_AVAILABILITY_UNAVAILABLE/)
  }
})

test('free/busy accepts a confirmed empty calendar and ignores unrequested calendars', async () => {
  const fetchImpl: FetchLike = async () => ({ ok: true, status: 200,
    json: async () => ({ calendars: { owner: { busy: [] }, private: { busy: [
      { start: '2026-10-22T10:00:00Z', end: '2026-10-22T11:00:00Z' },
    ] } } }), text: async () => '' })
  assert.deepEqual(await queryFreeBusy(fetchImpl, 'fixture-token', {
    timeMin: '2026-10-22T10:00:00Z', timeMax: '2026-10-22T11:00:00Z', emails: ['owner'],
  }), [])
})

test('an event reaches others when anybody but the acting account is on it, or it is not plain that nobody is', async () => {
  const own = { email: 'me@example.test', self: true }
  const cases: [string, Record<string, unknown>, boolean][] = [
    ['no guests', { organizer: own }, false],
    ['only the acting account', { organizer: own, attendees: [{ email: 'Me@Example.test', self: true }] }, false],
    ['a guest', { organizer: own, attendees: [own, { email: 'jana@example.test' }] }, true],
    ['a guest without an address', { organizer: own, attendees: [{ responseStatus: 'accepted' }] }, true],
    ['a shortened guest list', { organizer: own, attendees: [own], attendeesOmitted: true }, true],
    ['somebody else’s event', { organizer: { email: 'jana@example.test' } }, true],
    ['a secondary calendar’s own event',
      { organizer: { email: 'x@group.calendar.google.com', self: true } }, false],
    ['a repeating series', { organizer: own, recurrence: ['RRULE:FREQ=WEEKLY'] }, true],
  ]
  for (const [name, event, expected] of cases) {
    const urls: string[] = []
    const fetchImpl: FetchLike = async (url) => {
      urls.push(url)
      return { ok: true, status: 200, json: async () => ({ id: 'e 1', ...event }), text: async () => '' }
    }
    assert.equal(await eventReachesOthers(fetchImpl, 'fixture-token', {
      calendarId: 'team@example.test', eventId: 'e 1', selfEmail: 'me@example.test',
    }), expected, name)
    assert.deepEqual(urls, ['https://www.googleapis.com/calendar/v3/calendars/team%40example.test/events/e%201'])
  }
})

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  appendTarget,
  appendWorkbookRows,
  createOutlookEvent,
  createTeamsMeeting,
  downloadDriveItem,
  findOutlookFreeTimes,
  listOutlookEvents,
  listTeamsChatMessages,
  MicrosoftApiError,
  readDriveItem,
  readWorkbookRange,
  searchOneDrive,
  sendTeamsChatMessage,
  type FetchLike,
} from '../src/index.js'

/**
 * Graph is never called here. Each stand-in answers with the response shape
 * Microsoft documents for that endpoint (Graph v1.0 reference, read
 * 2026-11-17), and records what the adapter asked for.
 */

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown }

const graph = (answer: (call: Call) => { status?: number; body?: unknown; bytes?: Uint8Array }) => {
  const calls: Call[] = []
  const fetch: FetchLike = async (url, init) => {
    const call = {
      url, method: init?.method ?? 'GET', headers: init?.headers ?? {},
      body: init?.body ? JSON.parse(init.body) : undefined,
    }
    calls.push(call)
    const { status = 200, body = {}, bytes } = answer(call)
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
      ...(bytes ? { bytes: async (max: number) => {
        if (bytes.byteLength > max) throw new Error('too large')
        return bytes
      } } : {}),
    }
  }
  return { calls, fetch }
}

test('lists calendar events in UTC, keeping times and attendees', async () => {
  const stub = graph(() => ({ body: { value: [{
    id: 'AAMk1', subject: 'Planning', isAllDay: false, showAs: 'busy', isCancelled: false,
    start: { dateTime: '2026-11-18T09:00:00.0000000', timeZone: 'UTC' },
    end: { dateTime: '2026-11-18T09:30:00.0000000', timeZone: 'UTC' },
    location: { displayName: 'Room 4' },
    organizer: { emailAddress: { name: 'Alex', address: 'alex@example.com' } },
    attendees: [{ emailAddress: { name: 'Sam', address: 'sam@example.com' }, type: 'required' }],
    onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/meetup-join/1' },
    webLink: 'https://outlook.office365.com/owa/?itemid=AAMk1',
  }] } }))
  const events = await listOutlookEvents(stub.fetch, 'token', {
    start: '2026-11-18T00:00:00+01:00', end: '2026-11-19T00:00:00+01:00', top: 50,
  })
  const url = new URL(stub.calls[0]!.url)
  assert.equal(url.pathname, '/v1.0/me/calendarView')
  assert.equal(url.searchParams.get('startDateTime'), '2026-11-17T23:00:00.000Z')
  assert.equal(stub.calls[0]!.headers.Prefer, 'outlook.timezone="UTC"')
  assert.equal(stub.calls[0]!.headers.authorization, 'Bearer token')
  assert.deepEqual(events[0], {
    id: 'AAMk1', subject: 'Planning', start: '2026-11-18T09:00:00Z', end: '2026-11-18T09:30:00Z', isAllDay: false,
    location: 'Room 4', organizer: 'Alex <alex@example.com>', attendees: ['Sam <sam@example.com>'], showAs: 'busy',
    isCancelled: false, teamsJoinUrl: 'https://teams.microsoft.com/l/meetup-join/1',
    webLink: 'https://outlook.office365.com/owa/?itemid=AAMk1',
  })
})

test('free times carry statuses and times only, never a title or place', async () => {
  const stub = graph(() => ({ body: { value: [{
    scheduleId: 'alex@example.com', availabilityView: '0220',
    scheduleItems: [
      { status: 'busy', subject: 'Board review', location: 'HQ',
        start: { dateTime: '2026-11-18T10:00:00.0000000', timeZone: 'UTC' },
        end: { dateTime: '2026-11-18T11:00:00.0000000', timeZone: 'UTC' } },
      { status: 'free', start: { dateTime: '2026-11-18T12:00:00.0000000' }, end: { dateTime: '2026-11-18T13:00:00' } },
    ],
  }] } }))
  const result = await findOutlookFreeTimes(stub.fetch, 'token', {
    start: '2026-11-18T08:00:00Z', end: '2026-11-18T18:00:00Z', schedules: ['alex@example.com'], intervalMinutes: 30,
  })
  assert.deepEqual(stub.calls[0]!.body, {
    schedules: ['alex@example.com'],
    startTime: { dateTime: '2026-11-18T08:00:00', timeZone: 'UTC' },
    endTime: { dateTime: '2026-11-18T18:00:00', timeZone: 'UTC' },
    availabilityViewInterval: 30,
  })
  assert.deepEqual(result, [{
    who: 'alex@example.com', error: null,
    busy: [{ status: 'busy', start: '2026-11-18T10:00:00Z', end: '2026-11-18T11:00:00Z' }],
  }])
  assert.doesNotMatch(JSON.stringify(result), /Board review|HQ/)
})

test('creates an event with plain-text notes, guests and an optional Teams meeting', async () => {
  const stub = graph(() => ({ status: 201, body: { id: 'AAMk2', subject: 'Kick-off' } }))
  await createOutlookEvent(stub.fetch, 'token', {
    subject: 'Kick-off', start: '2026-11-20T09:00:00Z', end: '2026-11-20T10:00:00Z', body: 'Agenda <b>',
    attendees: ['sam@example.com'], teamsMeeting: true,
  })
  assert.equal(stub.calls[0]!.method, 'POST')
  assert.deepEqual(stub.calls[0]!.body, {
    subject: 'Kick-off',
    start: { dateTime: '2026-11-20T09:00:00', timeZone: 'UTC' },
    end: { dateTime: '2026-11-20T10:00:00', timeZone: 'UTC' },
    body: { contentType: 'text', content: 'Agenda <b>' },
    attendees: [{ emailAddress: { address: 'sam@example.com' }, type: 'required' }],
    isOnlineMeeting: true,
    onlineMeetingProvider: 'teamsForBusiness',
  })
})

test('reads Teams messages as text and sends plain text', async () => {
  const read = graph(() => ({ body: { value: [{
    id: '1616', messageType: 'message', createdDateTime: '2026-11-17T08:00:00Z',
    from: { user: { displayName: 'Sam' } },
    body: { contentType: 'html', content: '<p>Ship it &amp; tell <b>Alex</b></p><p>ok</p>' },
  }] } }))
  const messages = await listTeamsChatMessages(read.fetch, 'token', { chatId: '19:abc@thread.v2', top: 20 })
  assert.equal(new URL(read.calls[0]!.url).pathname, '/v1.0/chats/19%3Aabc%40thread.v2/messages')
  assert.deepEqual(messages[0], {
    id: '1616', from: 'Sam', sentAt: '2026-11-17T08:00:00Z', text: 'Ship it & tell Alex\nok', messageType: 'message',
  })

  const send = graph(() => ({ status: 201, body: { id: '1617', createdDateTime: '2026-11-17T08:01:00Z' } }))
  await sendTeamsChatMessage(send.fetch, 'token', { chatId: '19:abc@thread.v2', text: '<script>no</script>' })
  assert.deepEqual(send.calls[0]!.body, { body: { contentType: 'text', content: '<script>no</script>' } })
})

test('a Teams meeting answers its join link, and refuses a response without one', async () => {
  const stub = graph(() => ({ status: 201, body: { joinWebUrl: 'https://teams.microsoft.com/l/meetup-join/2' } }))
  const start = new Date('2026-11-17T10:00:00Z')
  const meeting = await createTeamsMeeting(stub.fetch, 'token', { subject: 'Nessie call', start,
    end: new Date('2026-11-17T11:00:00Z') })
  assert.equal(meeting.joinUrl, 'https://teams.microsoft.com/l/meetup-join/2')
  assert.equal(new URL(stub.calls[0]!.url).pathname, '/v1.0/me/onlineMeetings')
  const empty = graph(() => ({ status: 201, body: {} }))
  await assert.rejects(createTeamsMeeting(empty.fetch, 'token', { subject: 'x', start, end: start }))
})

test('a rejected token is typed for signing in again; a policy refusal is typed as blocked', async () => {
  const expired = graph(() => ({ status: 401, body: { error: { code: 'InvalidAuthenticationToken' } } }))
  await assert.rejects(listTeamsChatMessages(expired.fetch, 'token', { chatId: 'c', top: 1 }),
    (error: unknown) => error instanceof MicrosoftApiError && error.needsReauthorization)
  const denied = graph(() => ({ status: 403, body: { error: { code: 'Authorization_RequestDenied' } } }))
  await assert.rejects(listTeamsChatMessages(denied.fetch, 'token', { chatId: 'c', top: 1 }),
    (error: unknown) => error instanceof MicrosoftApiError && error.authorizationBlocked && !error.retryable)
})

test('searches OneDrive with an escaped OData literal', async () => {
  const stub = graph(() => ({ body: { value: [{ id: '01X', name: "Q4 'plan'.xlsx", size: 2048,
    file: { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
    parentReference: { driveId: 'b!drive' } }] } }))
  const items = await searchOneDrive(stub.fetch, 'token', { query: "Q4 'plan'", top: 20 })
  // The quote is doubled inside the OData literal; the rest is URL-encoded.
  assert.match(stub.calls[0]!.url, /\/me\/drive\/root\/search\(q='Q4%20''plan'''\)\?\$top=20&/)
  assert.equal(items[0]?.kind, 'file')
  assert.equal(items[0]?.driveId, 'b!drive')
})

test('downloads through the pre-authenticated address without the bearer token', async () => {
  const meta = graph(() => ({ body: { id: '01X', name: 'notes.txt', size: 5, file: { mimeType: 'text/plain' },
    '@microsoft.graph.downloadUrl': 'https://contoso-my.sharepoint.com/personal/a/_layouts/15/download.aspx?t=1' } }))
  const item = await readDriveItem(meta.fetch, 'token', { driveId: 'b!drive', itemId: '01X' })
  assert.equal(new URL(meta.calls[0]!.url).pathname, '/v1.0/drives/b!drive/items/01X')
  const bytes = graph(() => ({ bytes: new TextEncoder().encode('hello') }))
  const content = await downloadDriveItem(bytes.fetch, item.downloadUrl as string, 10)
  assert.equal(new TextDecoder().decode(content), 'hello')
  assert.equal(bytes.calls[0]!.headers.authorization, undefined)
  await assert.rejects(downloadDriveItem(bytes.fetch, 'http://contoso.example/file', 10))
  await assert.rejects(downloadDriveItem(bytes.fetch, item.downloadUrl as string, 2))
})

test('reads a range and refuses an address that is not A1 cells', async () => {
  const stub = graph(() => ({ body: { address: 'Sheet1!A1:B2', rowCount: 2, columnCount: 2,
    values: [['Name', 'Total'], ['North', 12]] } }))
  const range = await readWorkbookRange(stub.fetch, 'token', { itemId: '01X', worksheet: 'Sheet 1', address: 'A1:B2' })
  assert.match(stub.calls[0]!.url, /\/me\/drive\/items\/01X\/workbook\/worksheets\/Sheet%201\/range\(address='A1:B2'\)/)
  assert.deepEqual(range.values, [['Name', 'Total'], ['North', 12]])
  await assert.rejects(readWorkbookRange(stub.fetch, 'token', { itemId: '01X', worksheet: 'S', address: "A1')/x" }))
})

test('appends under the used range, or at A1 on an empty sheet', async () => {
  assert.equal(appendTarget('Sheet1!B2:D10', [['x']], 2, 3), 'B11:D12')
  assert.equal(appendTarget("'Q!4'!A1:Z3", [['x']], 1, 2), 'A4:B4')
  assert.equal(appendTarget('Sheet1!A1', [['']], 1, 3), 'A1:C1')
  assert.equal(appendTarget('Sheet1!AA5:AB9', [[1]], 1, 2), 'AA10:AB10')

  const stub = graph((call) => call.method === 'GET'
    ? { body: { address: 'Sheet1!A1:C4', values: [['a', 'b', 'c']] } }
    : { body: { address: 'Sheet1!A5:C5', values: [['d', 'e', 'f']] } })
  const appended = await appendWorkbookRows(stub.fetch, 'token', { itemId: '01X', worksheet: 'Sheet1', values: [['d', 'e', 'f']] })
  assert.equal(stub.calls[1]!.method, 'PATCH')
  assert.match(stub.calls[1]!.url, /range\(address='A5:C5'\)$/)
  assert.deepEqual(stub.calls[1]!.body, { values: [['d', 'e', 'f']] })
  assert.equal(appended.address, 'Sheet1!A5:C5')

  const table = graph(() => ({ status: 201, body: { index: 7, values: [['x']] } }))
  await appendWorkbookRows(table.fetch, 'token', { itemId: '01X', table: 'Sales', values: [['x']] })
  assert.match(table.calls[0]!.url, /\/workbook\/tables\/Sales\/rows$/)
})

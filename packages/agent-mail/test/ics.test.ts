import assert from 'node:assert/strict'
import test from 'node:test'

import { isCalendarPart, parseCalendarInvite } from '../src/ics.js'
import { parseInboundEmail } from '../src/mime.js'

const calendar = (event: string[], extra: string[] = []) =>
  ['BEGIN:VCALENDAR', 'METHOD:REQUEST', ...extra, 'BEGIN:VEVENT', ...event, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')

test('an invitation keeps its facts and only the reader\'s own answer', () => {
  const source = calendar([
    'UID:abc@example.test',
    'SUMMARY:Porada\\, čtvrt',
    ' letí',
    'DTSTART;TZID=Europe/Prague:20260710T100000',
    'DTEND:20260710T090000Z',
    'LOCATION:Room 1\; floor 2',
    'ORGANIZER;CN="Doe: Jane":mailto:jane@example.test',
    'ATTENDEE;PARTSTAT=DECLINED:mailto:other@example.test',
    'ATTENDEE;PARTSTAT=ACCEPTED:MAILTO:Me@Example.test',
    'BEGIN:VALARM', 'SUMMARY:alarm', 'END:VALARM',
  ])
  assert.deepEqual(parseCalendarInvite(source, 'me@example.test'), {
    uid: 'abc@example.test',
    summary: 'Porada, čtvrtletí',
    startsAt: '2026-07-10T08:00:00.000Z',
    endsAt: '2026-07-10T09:00:00.000Z',
    location: 'Room 1; floor 2',
    organizer: 'jane@example.test',
    status: 'accepted',
  })
  assert.equal(parseCalendarInvite(source)?.status, undefined)
})

test('an Outlook zone name is resolved from the file\'s own VTIMEZONE', () => {
  const zone = [
    'BEGIN:VTIMEZONE', 'TZID:Central Europe Standard Time',
    'BEGIN:STANDARD', 'DTSTART:16010101T030000', 'TZOFFSETTO:+0100', 'RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10',
    'END:STANDARD',
    'BEGIN:DAYLIGHT', 'DTSTART:16010101T020000', 'TZOFFSETTO:+0200', 'RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3',
    'END:DAYLIGHT', 'END:VTIMEZONE',
  ]
  const at = (day: string) => parseCalendarInvite(calendar(
    ['UID:1', `DTSTART;TZID=Central Europe Standard Time:${day}T120000`], zone))?.startsAt
  assert.equal(at('20260710'), '2026-07-10T10:00:00.000Z')
  assert.equal(at('20261210'), '2026-12-10T11:00:00.000Z')
})

test('all-day events parse; unplaceable or unidentified events are dropped', () => {
  assert.equal(parseCalendarInvite(calendar(['UID:1', 'DTSTART;VALUE=DATE:20260710']))?.startsAt,
    '2026-07-10T00:00:00.000Z')
  assert.equal(parseCalendarInvite(calendar(['UID:1', 'DTSTART;TZID=Nowhere/At all:20260710T100000'])), null)
  assert.equal(parseCalendarInvite(calendar(['DTSTART:20260710T100000Z'])), null)
  assert.equal(parseCalendarInvite('not a calendar'), null)
})

test('calendar parts are recognised by type or .ics name, and parsed mail carries the invite', async () => {
  assert.equal(isCalendarPart('text/calendar; method=REQUEST'), true)
  assert.equal(isCalendarPart('application/ics'), true)
  assert.equal(isCalendarPart('application/octet-stream', 'INVITE.ICS'), true)
  assert.equal(isCalendarPart('text/plain', 'notes.txt'), false)
  const parsed = await parseInboundEmail([
    'From: jane@example.test', 'Content-Type: multipart/mixed; boundary="b"', '',
    '--b', 'Content-Type: text/plain', '', 'hi',
    '--b', 'Content-Type: text/calendar; method=REQUEST', '',
    calendar(['UID:1', 'DTSTART:20260710T100000Z']), '--b--', '',
  ].join('\r\n'))
  assert.equal(parsed.calendarInvite?.uid, '1')
})

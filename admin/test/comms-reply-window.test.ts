import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  describeReplyWindow,
  isReplyWindowClosed,
  measureReply,
} from '../src/components/features/comms/reply-window.js'

// Monday 28 September 2026, 11:30 in London (BST, UTC+1).
const now = new Date('2026-09-28T10:30:00.000Z')
const london = { locale: 'en-GB', timeZone: 'Europe/London' }
const open = (closesAt: string, extended = false) => ({ state: 'open' as const, closesAt, extended })

test('a provider without a window says nothing, and a closed window is closed', () => {
  assert.deepEqual(describeReplyWindow({ state: 'none', closesAt: null, extended: false }, now, london), { kind: 'none' })
  assert.deepEqual(describeReplyWindow({ state: 'closed', closesAt: null, extended: false }, now, london), { kind: 'closed' })
  assert.equal(isReplyWindowClosed({ state: 'none', closesAt: null, extended: false }, now), false)
  assert.equal(isReplyWindowClosed({ state: 'closed', closesAt: null, extended: false }, now), true)
})

test('an open window whose time has passed is closed, to the millisecond', () => {
  assert.equal(describeReplyWindow(open('2026-09-28T10:30:00.000Z'), now, london).kind, 'closed')
  assert.equal(describeReplyWindow(open('2026-09-28T09:00:00.000Z'), now, london).kind, 'closed')
  assert.equal(isReplyWindowClosed(open('2026-09-28T10:30:00.001Z'), now), false)
  // A malformed time never reads as open.
  assert.equal(isReplyWindowClosed(open('not a date'), now), true)
})

test('an open window without a closing time has no line to show', () => {
  assert.deepEqual(describeReplyWindow({ state: 'open', closesAt: null, extended: false }, now, london), { kind: 'none' })
})

test('inside the last hour the line counts minutes, rounded up, never below one', () => {
  const forty = describeReplyWindow(open('2026-09-28T11:10:00.000Z'), now, london)
  assert.equal(forty.kind, 'closing')
  assert.equal(forty.kind === 'closing' && forty.minutes, 40)
  const partial = describeReplyWindow(open('2026-09-28T10:30:20.000Z'), now, london)
  assert.equal(partial.kind === 'closing' && partial.minutes, 1)
  const almostHour = describeReplyWindow(open('2026-09-28T11:29:59.000Z'), now, london)
  assert.equal(almostHour.kind === 'closing' && almostHour.minutes, 60)
  // The full date is ICU's own wording; its punctuation varies by ICU version.
  assert.match(forty.kind === 'closing' ? forty.title : '', /^Monday,? 28 September 2026 at 12:10$/)
})

test('exactly an hour left is a clock time, not a countdown', () => {
  const line = describeReplyWindow(open('2026-09-28T11:30:00.000Z'), now, london)
  assert.equal(line.kind, 'open')
  assert.equal(line.kind === 'open' && line.day, 'today')
  assert.equal(line.kind === 'open' && line.time, '12:30')
})

test('the closing day is read in the reader’s own zone, across midnight', () => {
  // 23:30 UTC is 00:30 the next day in London: tomorrow, not today.
  const pastMidnight = describeReplyWindow(open('2026-09-28T23:30:00.000Z'), now, london)
  assert.equal(pastMidnight.kind === 'open' && pastMidnight.day, 'tomorrow')
  assert.equal(pastMidnight.kind === 'open' && pastMidnight.time, '00:30')
  // The same instant is still today in New York.
  const newYork = describeReplyWindow(open('2026-09-28T23:30:00.000Z'), now, { locale: 'en-US', timeZone: 'America/New_York' })
  assert.equal(newYork.kind === 'open' && newYork.day, 'today')
  assert.equal(newYork.kind === 'open' && newYork.time, '7:30 PM')
})

test('the plan’s example: tomorrow at 14:32', () => {
  const line = describeReplyWindow(open('2026-09-29T13:32:00.000Z'), now, london)
  assert.equal(line.kind, 'open')
  if (line.kind !== 'open') return
  assert.equal(line.day, 'tomorrow')
  assert.equal(line.time, '14:32')
  assert.match(line.title, /^Tuesday,? 29 September 2026 at 14:32$/)
  assert.equal(line.extended, false)
})

test('two to six days out names the weekday; seven or more names the date', () => {
  const friday = describeReplyWindow(open('2026-10-02T08:00:00.000Z', true), now, london)
  assert.equal(friday.kind === 'open' && friday.day, 'weekday')
  assert.equal(friday.kind === 'open' && friday.weekday, 'Friday')
  assert.equal(friday.kind === 'open' && friday.extended, true)
  const sunday = describeReplyWindow(open('2026-10-04T08:00:00.000Z'), now, london)
  assert.equal(sunday.kind === 'open' && sunday.day, 'weekday')
  const nextMonday = describeReplyWindow(open('2026-10-05T08:00:00.000Z'), now, london)
  assert.equal(nextMonday.kind === 'open' && nextMonday.day, 'date')
  assert.equal(nextMonday.kind === 'open' && nextMonday.date, '5 October')
})

test('the line follows the reader’s locale', () => {
  const line = describeReplyWindow(open('2026-10-02T08:00:00.000Z'), now, { locale: 'cs', timeZone: 'Europe/Prague' })
  assert.equal(line.kind === 'open' && line.weekday, 'pátek')
  assert.equal(line.kind === 'open' && line.time, '10:00')
})

test('the counter counts characters for Messenger and UTF-8 bytes for Instagram', () => {
  assert.equal(measureReply('hello', null, 'en-GB'), null)
  const messenger = { unit: 'characters' as const, max: 2000 }
  const instagram = { unit: 'utf8_bytes' as const, max: 1000 }
  // An emoji is one character to the person typing it, and four bytes.
  assert.equal(measureReply('👋', messenger, 'en-GB')?.used, 1)
  assert.equal(measureReply('👋', instagram, 'en-GB')?.used, 4)
  assert.equal(measureReply('Zoë', instagram, 'en-GB')?.used, 4)
})

test('an emoji-heavy Messenger reply counts code points, as the server does, not UTF-16 units', () => {
  const messenger = { unit: 'characters' as const, max: 2000 }
  // 1,000 emoji are 2,000 UTF-16 units, 1,000 code points and 4,000 UTF-8 bytes.
  const party = '🎉'.repeat(1000)
  assert.equal(party.length, 2000)
  const usage = measureReply(party, messenger, 'en-GB')
  assert.equal(usage?.used, 1000)
  assert.equal(usage?.over, false)
  assert.equal(usage?.visible, false)
  // A skin-tone wave is two code points; the counter says what the server will count.
  assert.equal(measureReply('👋🏽 Dana 📚', messenger, 'en-GB')?.used, 9)
  assert.equal(measureReply('🎉'.repeat(2001), messenger, 'en-GB')?.over, true)
  assert.equal(measureReply(party, { unit: 'utf8_bytes', max: 1000 }, 'en-GB')?.used, 4000)
})

test('the counter appears at 80% and marks the reply over the limit past it', () => {
  const limit = { unit: 'characters' as const, max: 2000 }
  const below = measureReply('a'.repeat(1599), limit, 'en-GB')
  assert.equal(below?.visible, false)
  const at = measureReply('a'.repeat(1600), limit, 'en-GB')
  assert.equal(at?.visible, true)
  assert.equal(at?.over, false)
  const full = measureReply('a'.repeat(2000), limit, 'en-GB')
  assert.equal(full?.over, false)
  const over = measureReply('a'.repeat(2001), limit, 'en-GB')
  assert.equal(over?.over, true)
  assert.equal(measureReply('a'.repeat(1840), limit, 'en-GB')?.usedLabel, '1,840')
  assert.equal(over?.maxLabel, '2,000')
  assert.equal(measureReply('a'.repeat(1840), limit, 'de')?.usedLabel, '1.840')
})

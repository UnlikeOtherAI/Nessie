import assert from 'node:assert/strict'
import test from 'node:test'
import { personalSmsGuestTurn } from './personal-sms-guest-turn.js'
import { personalSmsBookingToolAllowed } from './personal-sms-booking.js'
import { validatePersonalSmsWindow } from './personal-sms-guest-calendar.js'
import type { ModelMessage } from '@nessie/runtime'

const booking = { title: 'Lunch', start: '2026-10-22T12:00:00Z', end: '2026-10-22T13:00:00Z' }

test('booking confinement rejects private reads, other effects, altered fields and additional attendees', () => {
  assert.equal(personalSmsBookingToolAllowed('calendar_event_create', booking, booking), true)
  for (const name of ['calendar_events_list', 'calendar_freebusy', 'gmail_list', 'send_message', 'agent_handoff']) {
    assert.equal(personalSmsBookingToolAllowed(name, {}, booking), false)
  }
  assert.equal(personalSmsBookingToolAllowed('calendar_event_create', { ...booking, title: 'Changed' }, booking), false)
  assert.equal(personalSmsBookingToolAllowed('calendar_event_create', { ...booking, attendees: ['private@x.test'] },
    booking), false)
})

test('calendar windows reject past, reversed, excessive and timezone-free requests', () => {
  const now = Date.parse('2026-10-21T12:00:00Z')
  assert.deepEqual(validatePersonalSmsWindow({ start: booking.start, end: booking.end }, now),
    { start: booking.start, end: booking.end })
  for (const window of [
    { start: '2026-10-20T12:00:00Z', end: booking.end },
    { start: booking.end, end: booking.start },
    { start: booking.start, end: '2026-11-22T12:00:00Z' },
    { start: '2026-10-22T12:00:00', end: booking.end },
  ]) assert.throws(() => validatePersonalSmsWindow(window, now))
})

test('non-English guest requests use model action selection and only bounded server results', async () => {
  for (const text of ['Máš zítra čas?', 'tmmrw free pls?', 'Bạn có rảnh ngày mai không?']) {
    const calls: ModelMessage[][] = []
    const result = await personalSmsGuestTurn({ agentName: 'PA', messages: [{ role: 'user', content: text }],
      options: {}, modelClient: { chatResult: async messages => {
        calls.push(messages)
        return { text: calls.length === 1 ? JSON.stringify({ action: 'availability',
          window: { start: booking.start, end: booking.end } }) : 'Available after 12:30.' }
      } }, availability: async () => ({ busy: [{ start: booking.start, end: '2026-10-22T12:30:00Z' }] }),
      requestBooking: async () => { throw new Error('must not book') } })
    assert.equal(result.text, 'Available after 12:30.')
    assert.equal(calls.length, 2)
    assert.ok(calls[1]!.at(-1)!.content.includes('12:30'))
  }
})

test('provider failures disclose no owner account details and cannot be rendered as confirmed booking', async () => {
  const calls: ModelMessage[][] = []
  await personalSmsGuestTurn({ agentName: 'PA', messages: [], options: {},
    modelClient: { chatResult: async messages => {
      calls.push(messages)
      return { text: calls.length === 1 ? JSON.stringify({ action: 'request_booking', booking }) : 'Unavailable.' }
    } }, availability: async () => ({}), requestBooking: async () => {
      throw new Error('private owner account secret@example.test')
    } })
  assert.ok(!JSON.stringify(calls).includes('secret@example.test'))
  assert.match(calls[1]!.at(-1)!.content, /unavailable/)
})

import assert from 'node:assert/strict'
import test from 'node:test'

import type { CommsConversationDetail, CommsMessage } from '@nessie/schemas'

import { customerLastActiveAt } from '../src/components/features/comms/customer-activity.js'
import {
  TYPING_RENEW_MS,
  typingAllowed,
  typingStep,
} from '../src/components/features/comms/customer-typing.js'
import { sortByPresence } from '../src/lib/presence-order.js'

type Detail = Pick<CommsConversationDetail, 'conversation' | 'messages'>
type Stream = CommsConversationDetail['conversation']['streams'][number]

test('people sort online, then away, then offline, keeping their order inside each', () => {
  const people = [
    { id: 'bram', state: 'offline' as const },
    { id: 'alex', state: 'online' as const },
    { id: 'sofia', state: 'away' as const },
    { id: 'chen', state: 'online' as const },
    { id: 'dana', state: 'offline' as const },
  ]
  assert.deepEqual(sortByPresence(people, (person) => person.state).map((person) => person.id),
    ['alex', 'chen', 'sofia', 'bram', 'dana'])
  assert.deepEqual(people.map((person) => person.id), ['bram', 'alex', 'sofia', 'chen', 'dana'], 'the input is not reordered')
})

const message = (kind: CommsMessage['kind'], occurredAt: string): CommsMessage => ({
  id: crypto.randomUUID(), streamId: null, kind, body: '', occurredAt, authorLabel: null, authorUserId: null,
  deliveryState: null, replyDisposition: null, authorKind: null, attachments: [], deletedByCustomer: false,
  deliveryErrorCode: null,
})

const detail = (input: {
  messages: CommsMessage[]
  latest?: { kind: 'inbound' | 'outbound'; occurredAt: string } | null
  contactSeenAt?: string | null
}): Detail => ({
  conversation: {
    latestMessage: input.latest ? { ...input.latest, preview: '' } : null,
    contact: input.contactSeenAt ? { lastSeenAt: input.contactSeenAt } : null,
  } as Detail['conversation'],
  messages: input.messages,
})

test('a customer was last active when they last wrote, on any channel, and never when we did', () => {
  assert.equal(customerLastActiveAt(detail({
    messages: [
      message('inbound', '2026-10-11T08:00:00.000Z'),
      message('outbound', '2026-10-11T09:00:00.000Z'),
      message('note', '2026-10-11T09:30:00.000Z'),
    ],
  })), '2026-10-11T08:00:00.000Z')
  // Their contact wrote on another channel since.
  assert.equal(customerLastActiveAt(detail({
    messages: [message('inbound', '2026-10-11T08:00:00.000Z')],
    contactSeenAt: '2026-10-11T10:15:00.000Z',
  })), '2026-10-11T10:15:00.000Z')
  // The loaded page holds only our replies; the summary still knows their last message.
  assert.equal(customerLastActiveAt(detail({
    messages: [message('outbound', '2026-10-11T09:00:00.000Z')],
    latest: { kind: 'inbound', occurredAt: '2026-10-10T18:00:00.000Z' },
  })), '2026-10-10T18:00:00.000Z')
  assert.equal(customerLastActiveAt(detail({
    messages: [message('outbound', '2026-10-11T09:00:00.000Z')],
    latest: { kind: 'outbound', occurredAt: '2026-10-11T09:00:00.000Z' },
  })), null)
})

const stream = (provider: Stream['provider'], replyWindow: Stream['replyWindow']): Stream => ({
  id: crypto.randomUUID(), endpointId: crypto.randomUUID(), subject: null, customerAddress: '9001', identityId: null,
  provider, customerDisplayName: null, replyWindow, replyLimit: null,
})

test('the bubble is offered on Facebook and Instagram inside the standard window only', () => {
  const now = new Date('2026-10-11T10:00:00.000Z')
  const open = { state: 'open' as const, closesAt: '2026-10-11T20:00:00.000Z', extended: false }
  assert.equal(typingAllowed(stream('facebook', open), now), true)
  assert.equal(typingAllowed(stream('instagram', open), now), true)
  assert.equal(typingAllowed(stream('facebook', { ...open, extended: true }), now), false, 'Human Agent days')
  assert.equal(typingAllowed(stream('facebook', { ...open, closesAt: '2026-10-11T09:59:00.000Z' }), now), false)
  assert.equal(typingAllowed(stream('facebook', { state: 'closed', closesAt: null, extended: false }), now), false)
  assert.equal(typingAllowed(stream('email', { state: 'none', closesAt: null, extended: false }), now), false)
  assert.equal(typingAllowed(undefined, now), false)
})

test('typing puts the bubble up once, renews it after it would lapse, and takes it down', () => {
  const t0 = 1_000_000
  let step = typingStep(null, { streamId: 's1', hasText: true }, t0)
  assert.deepEqual(step.signals, [{ streamId: 's1', typing: true }])
  step = typingStep(step.state, { streamId: 's1', hasText: true }, t0 + 5_000)
  assert.deepEqual(step.signals, [], 'more keystrokes inside the window send nothing')
  step = typingStep(step.state, { streamId: 's1', hasText: true }, t0 + TYPING_RENEW_MS)
  assert.deepEqual(step.signals, [{ streamId: 's1', typing: true }], 'still typing renews it')
  step = typingStep(step.state, { streamId: 's1', hasText: false }, t0 + TYPING_RENEW_MS + 1_000)
  assert.deepEqual(step.signals, [{ streamId: 's1', typing: false }], 'clearing the draft takes it down')
  assert.equal(step.state, null)
  step = typingStep(step.state, { streamId: 's1', hasText: false }, t0 + TYPING_RENEW_MS + 2_000)
  assert.deepEqual(step.signals, [], 'nothing to take down twice')
})

test('another stream, sending and a lapsed bubble are handled without a wasted call', () => {
  const t0 = 2_000_000
  let step = typingStep(null, { streamId: 's1', hasText: true }, t0)
  step = typingStep(step.state, { streamId: 's2', hasText: true }, t0 + 1_000)
  assert.deepEqual(step.signals, [{ streamId: 's1', typing: false }, { streamId: 's2', typing: true }])
  // Sending ends it.
  step = typingStep(step.state, { streamId: null, hasText: false }, t0 + 2_000)
  assert.deepEqual(step.signals, [{ streamId: 's2', typing: false }])
  // A bubble Meta already dropped is not taken down again.
  step = typingStep(null, { streamId: 's1', hasText: true }, t0)
  step = typingStep(step.state, { streamId: null, hasText: false }, t0 + TYPING_RENEW_MS + 1)
  assert.deepEqual(step.signals, [])
  // No allowed stream: text alone shows nothing.
  assert.deepEqual(typingStep(null, { streamId: null, hasText: true }, t0).signals, [])
})

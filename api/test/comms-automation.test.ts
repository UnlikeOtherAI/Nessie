import assert from 'node:assert/strict'
import test from 'node:test'

import { CommsAutomationSchema } from '@nessie/schemas'

import { commsConversationAutomation, deriveCommsAutomation,
  type CommsAutomationFacts } from '../src/services/comms/automation.js'

/*
 * `automation` on a Clients conversation
 * (docs/plans/2026-09-28-comms/meta-channel-agents.md §2): each of the eight
 * states, and the order that decides between them.
 */

const AGENT = '00000000-0000-4000-8000-000000000001'
const ROOM = '00000000-0000-4000-8000-000000000002'
const THREAD = '00000000-0000-4000-8000-000000000003'
const PERSON = '00000000-0000-4000-8000-000000000004'

const facts = (overrides: {
  conversation?: Partial<CommsAutomationFacts['conversation']>
} & Partial<Omit<CommsAutomationFacts, 'conversation'>> = {}): CommsAutomationFacts => ({
  responder: { agentId: AGENT, name: 'Juno', mode: 'auto' },
  roomChannelId: ROOM,
  run: null,
  viewerCanHandle: true,
  ...overrides,
  conversation: {
    assignedUserId: null,
    automationPausedAt: null,
    automationPausedReason: null,
    automationPausedDetail: null,
    agentThreadId: THREAD,
    ...overrides.conversation,
  },
})

const paused = (reason: string | null, detail: string | null = null) =>
  ({ automationPausedAt: new Date(), automationPausedReason: reason, automationPausedDetail: detail })

const stateOf = (input: CommsAutomationFacts) => CommsAutomationSchema.parse(deriveCommsAutomation(input)).state

test('SMS one-way senders never advertise a configured endpoint responder as automatic', () => {
  for (const customerAddress of ['Apple', '12345', '+447700900456']) {
    const result = commsConversationAutomation({ ...facts().conversation, streams: [{ stream: {
      endpointId: 'endpoint', customerAddress, endpoint: { provider: 'sms', roomChannelId: ROOM },
    } }] }, { responderOf: () => facts().responder, runOf: () => null }, true)
    assert.equal(result.state, customerAddress.startsWith('+') ? 'on' : 'off')
    assert.equal(result.canResume, false)
  }
})

test('each of the eight states', () => {
  assert.equal(stateOf(facts({ responder: null })), 'off')
  assert.equal(stateOf(facts()), 'on')
  assert.equal(stateOf(facts({ run: 'in_flight' })), 'working')
  assert.equal(stateOf(facts({ run: 'waiting_approval' })), 'awaiting_approval')
  assert.equal(stateOf(facts({ conversation: paused('person') })), 'paused_by_person')
  assert.equal(stateOf(facts({ conversation: paused('agent', 'Customer wants a refund for order 1182') })),
    'paused_by_agent')
  assert.equal(stateOf(facts({ conversation: paused('limit') })), 'paused_limit')
  assert.equal(stateOf(facts({ conversation: paused('authority') })), 'paused_authority')
})

test('the order decides: no responder, then a pause, then an approval wait, then a run', () => {
  assert.equal(stateOf(facts({ responder: null, conversation: paused('agent'), run: 'waiting_approval' })), 'off')
  assert.equal(stateOf(facts({ conversation: paused('limit'), run: 'waiting_approval' })), 'paused_limit')
  // Somebody assigned is a person's pause, whatever paused it first, and even
  // with no pause recorded at all.
  assert.equal(stateOf(facts({ conversation: { ...paused('agent'), assignedUserId: PERSON } })), 'paused_by_person')
  assert.equal(stateOf(facts({ conversation: { assignedUserId: PERSON } })), 'paused_by_person')
  // A pause from before its reason was recorded is a person's.
  assert.equal(stateOf(facts({ conversation: paused(null) })), 'paused_by_person')
})

test('the agent, its words, where its work is, and who may resume', () => {
  const words = 'Zákazník chce mluvit s člověkem 🙏'
  const help = deriveCommsAutomation(facts({ conversation: paused('agent', words) }))
  assert.deepEqual(help, {
    state: 'paused_by_agent', agent: { id: AGENT, name: 'Juno' }, mode: 'auto', detail: words,
    activity: { channelId: ROOM, threadId: THREAD }, canResume: true,
  })
  assert.equal(deriveCommsAutomation(facts({ conversation: paused('limit', words) })).detail, null,
    'only a hand-over carries the agent\'s words')
  assert.equal(deriveCommsAutomation(facts({ conversation: paused('agent'), viewerCanHandle: false })).canResume, false)
  assert.equal(deriveCommsAutomation(facts()).canResume, false, 'nothing to resume while it is on')
  assert.equal(deriveCommsAutomation(facts({ conversation: { agentThreadId: null } })).activity, null)
  assert.deepEqual(deriveCommsAutomation(facts({ responder: null, conversation: paused('person') })), {
    state: 'off', agent: null, mode: null, detail: null, activity: { channelId: ROOM, threadId: THREAD }, canResume: false,
  })
})

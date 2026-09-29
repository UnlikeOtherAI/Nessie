import assert from 'node:assert/strict'
import test from 'node:test'

import { CommsAutomationSchema } from '@nessie/schemas'

import { deriveCommsAutomation, type CommsAutomationFacts } from '../src/services/comms/automation.js'

/*
 * `automation` on a Clients conversation
 * (docs/plans/2026-09-28-comms/event-triggers.md §7): each of the eight
 * states, and the order that decides between them — `trigger_paused` in place
 * of the per-conversation authority pause.
 */

const AGENT = '00000000-0000-4000-8000-000000000001'
const ROOM = '00000000-0000-4000-8000-000000000002'
const THREAD = '00000000-0000-4000-8000-000000000003'
const PERSON = '00000000-0000-4000-8000-000000000004'

const STOPPED = {
  agentId: AGENT, name: 'Juno', healthReason: 'internal_event_authority_lost',
  healthDetail: 'The person who chose this agent no longer manages this channel.',
}

const facts = (overrides: {
  conversation?: Partial<CommsAutomationFacts['conversation']>
} & Partial<Omit<CommsAutomationFacts, 'conversation'>> = {}): CommsAutomationFacts => ({
  responder: { agentId: AGENT, name: 'Juno', mode: 'automatic' },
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

test('each of the eight states', () => {
  assert.equal(stateOf(facts({ responder: null })), 'off')
  assert.equal(stateOf(facts({ responder: null, stopped: STOPPED })), 'trigger_paused')
  assert.equal(stateOf(facts()), 'on')
  assert.equal(stateOf(facts({ run: 'in_flight' })), 'working')
  assert.equal(stateOf(facts({ run: 'waiting_approval' })), 'awaiting_approval')
  assert.equal(stateOf(facts({ conversation: paused('person') })), 'paused_by_person')
  assert.equal(stateOf(facts({ conversation: paused('agent', 'Customer wants a refund for order 1182') })),
    'paused_by_agent')
  assert.equal(stateOf(facts({ conversation: paused('limit') })), 'paused_limit')
  // An older build's authority pause is a person's now: lost authority stops the trigger.
  assert.equal(stateOf(facts({ conversation: paused('authority') })), 'paused_by_person')
})

test('the order decides: no responder, then a pause, then an approval wait, then a run', () => {
  assert.equal(stateOf(facts({ responder: null, conversation: paused('agent'), run: 'waiting_approval' })), 'off')
  assert.equal(stateOf(facts({ responder: null, stopped: STOPPED, conversation: paused('agent') })), 'trigger_paused',
    'a stopped trigger is the channel\'s fact, above any one conversation\'s pause')
  assert.equal(stateOf(facts({ conversation: paused('limit'), run: 'waiting_approval' })), 'paused_limit')
  // Somebody assigned is a person's pause, whatever paused it first, and even
  // with no pause recorded at all.
  assert.equal(stateOf(facts({ conversation: { ...paused('agent'), assignedUserId: PERSON } })), 'paused_by_person')
  assert.equal(stateOf(facts({ conversation: { assignedUserId: PERSON } })), 'paused_by_person')
  // A pause from before its reason was recorded is a person's.
  assert.equal(stateOf(facts({ conversation: paused(null) })), 'paused_by_person')
})

test('the agent, its words, where its work is, who may resume, and why a trigger stopped', () => {
  const words = 'Zákazník chce mluvit s člověkem 🙏'
  const help = deriveCommsAutomation(facts({ conversation: paused('agent', words) }))
  assert.deepEqual(help, {
    state: 'paused_by_agent', agent: { id: AGENT, name: 'Juno' }, mode: 'automatic', detail: words,
    activity: { channelId: ROOM, threadId: THREAD }, canResume: true, triggerNotice: null, triggerHealthReason: null,
  })
  assert.equal(deriveCommsAutomation(facts({ conversation: paused('limit', words) })).detail, null,
    'only a hand-over carries the agent\'s words')
  assert.equal(deriveCommsAutomation(facts({ conversation: paused('agent'), viewerCanHandle: false })).canResume, false)
  assert.equal(deriveCommsAutomation(facts()).canResume, false, 'nothing to resume while it is on')
  assert.equal(deriveCommsAutomation(facts({ conversation: { agentThreadId: null } })).activity, null)
  assert.deepEqual(deriveCommsAutomation(facts({ responder: null, conversation: paused('person') })), {
    state: 'off', agent: null, mode: null, detail: null, activity: { channelId: ROOM, threadId: THREAD }, canResume: false,
    triggerNotice: null, triggerHealthReason: null,
  })
  assert.deepEqual(deriveCommsAutomation(facts({ responder: null, stopped: STOPPED })), {
    state: 'trigger_paused', agent: { id: AGENT, name: 'Juno' }, mode: null, detail: null,
    activity: { channelId: ROOM, threadId: THREAD }, canResume: false,
    triggerNotice: STOPPED.healthDetail, triggerHealthReason: STOPPED.healthReason,
  })
})

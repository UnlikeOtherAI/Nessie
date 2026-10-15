import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { CommsAutomation } from '@nessie/schemas'
import { CHANNEL_STATE_TONE, channelState } from '../src/components/features/comms/channel-state.js'
import { queueRowOwner } from '../src/components/features/comms/queue-row-owner.js'

const connection = (status: 'active' | 'needs_reauthorization' | 'disconnected') => ({
  status, lastVerifiedAt: null,
})

test('a channel’s pill names what to act on first', () => {
  // Disconnected wins over whatever its connection still says.
  assert.equal(channelState({ status: 'disconnected', connection: connection('needs_reauthorization') }), 'disconnected')
  assert.equal(channelState({ status: 'disconnected', connection: connection('active') }), 'disconnected')
  // A withdrawn access is broken whether replies were on or off.
  assert.equal(channelState({ status: 'active', connection: connection('needs_reauthorization') }), 'needs_reconnecting')
  assert.equal(channelState({ status: 'read_only', connection: connection('needs_reauthorization') }), 'needs_reconnecting')
  assert.equal(channelState({ status: 'read_only', connection: connection('active') }), 'read_only')
  assert.equal(channelState({ status: 'active', connection: connection('active') }), 'connected')
  assert.equal(channelState({ status: 'active', connection: null }), 'connected')
})

test('the pill’s tone: success when connected, warning when it needs reconnecting, quiet otherwise', () => {
  assert.equal(CHANNEL_STATE_TONE.connected, 'success')
  assert.equal(CHANNEL_STATE_TONE.needs_reconnecting, 'warning')
  assert.equal(CHANNEL_STATE_TONE.read_only, 'muted')
  assert.equal(CHANNEL_STATE_TONE.disconnected, 'muted')
})

const agent = { id: '00000000-0000-4000-8000-000000000001', name: 'Juno' }
const automation = (state: CommsAutomation['state'], withAgent = true): CommsAutomation => ({
  state, agent: withAgent ? agent : null, mode: 'auto', detail: null, activity: null, canResume: false,
})

test('the Inbox row names a person before an agent', () => {
  assert.deepEqual(queueRowOwner({ assignedUserId: agent.id, assignedUserLabel: 'Alex Example',
    automation: automation('on') }),
    { kind: 'person', name: 'Alex Example' })
  assert.deepEqual(queueRowOwner({ assignedUserId: agent.id, assignedUserLabel: 'Alex Example',
    automation: automation('paused_by_agent') }),
    { kind: 'person', name: 'Alex Example' })
})

test('a retained human assignment wins with a null canonical label in every agent state', () => {
  for (const state of ['off', 'on', 'working', 'awaiting_approval', 'paused_by_agent',
    'paused_by_person', 'paused_limit', 'paused_authority'] as const) {
    assert.deepEqual(queueRowOwner({ assignedUserId: agent.id, assignedUserLabel: null,
      automation: automation(state) }), { kind: 'person', name: null }, state)
  }
  for (const name of ['Žofie Černá 🍵', '李明', 'Local assignee']) {
    assert.deepEqual(queueRowOwner({ assignedUserId: agent.id, assignedUserLabel: name,
      automation: automation('on') }), { kind: 'person', name })
  }
})

test('a label without an assignee ID cannot turn an agent or an unassigned conversation into a person', () => {
  assert.deepEqual(queueRowOwner({ assignedUserId: null, assignedUserLabel: 'Stale retained label',
    automation: automation('on') }), { kind: 'agent', name: 'Juno' })
  assert.deepEqual(queueRowOwner({ assignedUserId: null, assignedUserLabel: 'Stale retained label',
    automation: automation('off') }), { kind: 'unassigned' })
})

test('an answering agent takes the slot; one that asked for help says so', () => {
  for (const state of ['on', 'working', 'awaiting_approval'] as const) {
    assert.deepEqual(queueRowOwner({ assignedUserId: null, assignedUserLabel: null, automation: automation(state) }),
      { kind: 'agent', name: 'Juno' }, state)
  }
  assert.deepEqual(queueRowOwner({ assignedUserId: null, assignedUserLabel: null,
    automation: automation('paused_by_agent') }),
    { kind: 'agent_needs_help', name: 'Juno' })
})

test('otherwise nobody has it', () => {
  for (const state of ['off', 'paused_by_person', 'paused_limit', 'paused_authority'] as const) {
    assert.deepEqual(queueRowOwner({ assignedUserId: null, assignedUserLabel: null, automation: automation(state) }),
      { kind: 'unassigned' }, state)
  }
  assert.deepEqual(queueRowOwner({ assignedUserId: null, assignedUserLabel: null, automation: automation('on', false) }),
    { kind: 'unassigned' })
})

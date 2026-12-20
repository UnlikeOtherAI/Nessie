import assert from 'node:assert/strict'
import test from 'node:test'

import type { AgentRecord } from '../src/lib/api-client'
import { rowsOfRead, triggerPanelReads, triggerReaderOf } from '../src/components/features/agents/trigger-reader'

/**
 * The agent Triggers panel's other reads (AgentTriggerPanel.tsx): the agent's
 * Clients email rows and its managed run sources belong to its own page, what
 * reports into a conversation to that conversation. One answer per read
 * decides its fetch and its rows, so an admin who opened the agent's page
 * first never sees its agent-wide rows inside a conversation from the cache.
 */

const agent = { agentKind: 'shared', id: 'agent', systemManaged: false } as unknown as AgentRecord
const page = {}
const conversation = { channelId: 'dm', ownConversation: true, threadId: 'thread' }
const reads = (place: typeof page | typeof conversation) =>
  triggerPanelReads(agent, triggerReaderOf(agent, true, place), place)

test('the agent page reads its email and managed sources; a conversation reads only what reports there', () => {
  assert.deepEqual(reads(page), { conversationSources: false, emailSources: true, managedSources: true })
  assert.deepEqual(reads(conversation), { conversationSources: true, emailSources: false, managedSources: false })
})

test('a read that does not run here draws none of what an earlier screen cached', () => {
  const cached = { data: [{ triggerId: 'agent-wide' }] }
  const here = reads(conversation)
  assert.deepEqual(rowsOfRead(here.emailSources, cached), [])
  assert.deepEqual(rowsOfRead(here.managedSources, cached), [])
  assert.deepEqual(rowsOfRead(reads(page).emailSources, cached), [{ triggerId: 'agent-wide' }])
  assert.deepEqual(rowsOfRead(true, {}), [])
})

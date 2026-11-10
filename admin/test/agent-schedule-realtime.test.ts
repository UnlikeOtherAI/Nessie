import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { QueryClient } from '@tanstack/react-query'

import { agentKeys } from '../src/facades/agents/keys.js'
import { triggerKeys } from '../src/facades/triggers/keys.js'
import { invalidateAgentSchedulesForRun } from '../src/facades/triggers/realtime.js'

const agentId = 'agent-1'
const otherId = 'agent-2'

/**
 * Asked for a schedule in conversation, an agent sets it up with its own tool.
 * The Schedule tab leads with that doorway, and the list a person then opened
 * was the one read before they asked: fresh for five minutes, re-read by
 * nothing. A settled run of the agent re-reads its schedule lists.
 */
for (const status of ['completed', 'failed', 'cancelled', 'waiting_input', 'waiting_approval'] as const) {
  test(`a ${status} run re-reads that agent's live triggers, their activity and its done one-offs`, async () => {
    const client = new QueryClient()
    const mine = [agentKeys.triggers(agentId), agentKeys.triggerActivity(agentId), triggerKeys.agentDone(agentId)]
    const others = [agentKeys.triggers(otherId), triggerKeys.agentDone(otherId), agentKeys.status(agentId),
      triggerKeys.detail('trigger-1')]
    try {
      for (const key of [...mine, ...others]) client.setQueryData(key, { cached: true })
      await invalidateAgentSchedulesForRun(client, agentId, status)
      assert.deepEqual(mine.map((key) => client.getQueryState(key)?.isInvalidated), [true, true, true])
      assert.deepEqual(others.map((key) => client.getQueryState(key)?.isInvalidated), [false, false, false, false])
    } finally { client.clear() }
  })
}

test('a run that is still going leaves the lists alone', async () => {
  const client = new QueryClient()
  try {
    client.setQueryData(agentKeys.triggers(agentId), { cached: true })
    client.setQueryData(triggerKeys.agentDone(agentId), { cached: true })
    for (const status of ['pending', 'running'] as const) {
      await invalidateAgentSchedulesForRun(client, agentId, status)
      assert.equal(client.getQueryState(agentKeys.triggers(agentId))?.isInvalidated, false)
      assert.equal(client.getQueryState(triggerKeys.agentDone(agentId))?.isInvalidated, false)
    }
  } finally { client.clear() }
})

test('the run event is what calls it', () => {
  const source = readFileSync(fileURLToPath(new URL('../src/facades/agents/realtime.ts', import.meta.url)), 'utf8')
  const handler = source.slice(source.indexOf("message.event === 'run.updated'"))
  assert.match(handler.slice(0, 500),
    /invalidateAgentSchedulesForRun\(queryClient, message\.data\.agentId, message\.data\.status\)/)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { loadAgentActivity, agentActivityChannelWhere } from '../src/agent-activity.js'
import type { PrismaClient } from '@prisma/client'
import { countStoppedAgentTriggers } from '../src/agent-page/attention.js'
import { agentTriggerHolderWhere } from '../src/trigger-lifecycle.js'
import type { AgentTriggerHolder } from '../src/personal-assistant-triggers.js'
import { isDoneOneOffSchedule } from '../src/trigger-done.js'

test('stopped triggers use one count under the same holder and stopped live statuses as the list', async () => {
  const holders: AgentTriggerHolder[] = [{ authorUserId: null }, { authorUserId: 'reader', teamId: 'team' }]
  for (const holder of holders) {
    let queries = 0
    const prisma = { agentTrigger: { count: async (query: unknown) => {
      queries += 1
      assert.deepEqual(query, { where: { AND: [agentTriggerHolderWhere('agent', holder),
        { status: { in: ['error', 'needs_reauthorization'] } }] } })
      return 3
    } } } as unknown as PrismaClient
    assert.equal(await countStoppedAgentTriggers(prisma, 'agent', holder), 3)
    assert.equal(queries, 1)
    for (const status of ['error', 'needs_reauthorization'] as const) {
      assert.equal(isDoneOneOffSchedule({ type: 'scheduled', status, nextRunAt: null, config: { mode: 'once' } }), false)
    }
  }
})

test('one agent activity uses three limited probes without enumerating accessible channels', async () => {
  let queries = 0
  const scope = { organizationId: 'org', teamId: 'team', userId: 'reader', includeUnbound: false }
  const now = new Date('2026-11-16T12:00:00Z')
  const prisma = {
    message: { findFirst: async (query: { where: unknown }) => {
      queries += 1
      assert.deepEqual(query.where, { agentId: 'agent', thread: { channel: agentActivityChannelWhere(scope) } })
      return { createdAt: now }
    } },
    run: { findFirst: async (query: { where: unknown }) => {
      queries += 1
      assert.deepEqual(query.where, { agentId: 'agent', thread: { channel: agentActivityChannelWhere(scope) } })
      return { id: 'run', status: 'running', createdAt: now }
    } },
    toolCall: { findFirst: async () => { queries += 1; return null } },
  } as unknown as PrismaClient
  const activity = await loadAgentActivity(prisma, ['agent'], scope)
  assert.equal(activity.get('agent')?.runs?.[0]?.id, 'run')
  assert.equal(activity.get('agent')?.messages?.[0]?.createdAt, now)
  assert.equal(queries, 3)
})

import assert from 'node:assert/strict'
import test from 'node:test'

import { runSpawnSubtaskTool } from '../src/run/subtask-tools.js'
import { temporaryWorkerFixture } from '../src/run/temporary-worker.test-support.js'
import { isPersonalAssistantPresenceRun, resolveAgentTools } from '../src/run/tool-policy.js'

const PARENT_AGENT_ID = '30000000-0000-4000-8000-000000000004'
const OWNER_USER_ID = '30000000-0000-4000-8000-00000000000a'

test('spawn_subtask preserves private ownership and queues its full source lineage', async () => {
  const fixture = temporaryWorkerFixture()
  const source = {
    sourceAuthorUserId: fixture.parent.ownerUserId,
    sourceChannelId: fixture.context.channel.id,
  }
  fixture.consumedSources.addPrivateConversationSource(source)
  await runSpawnSubtaskTool(fixture.context, { role: 'researcher', task: 'Investigate privately' })
  const child = fixture.children[0]!
  assert.equal(child['visibility'], 'private')
  assert.equal(child['ownerUserId'], fixture.parent.ownerUserId)
  assert.equal(child['parentAgentId'], fixture.parent.id)
  assert.deepEqual(fixture.assignments[0]!['briefPrivateSources'], [source])
  assert.equal(fixture.assignments[0]!['status'], 'queued')
})
test('a shared child carrying a PA-presence principal keeps the reduced toolset', () => {
  const isPresence = isPersonalAssistantPresenceRun({
    agentKind: 'shared',
    principalUserId: OWNER_USER_ID,
    systemChannelType: null,
  })
  assert.equal(isPresence, true)

  const resolved = resolveAgentTools(
    new Set(['kb_search', 'spawn_subtask']),
    [
      { description: 'Search', id: 'kb_search', parameters: {} },
      { description: 'Delegate', id: 'spawn_subtask', parameters: {} },
    ],
    null,
    PARENT_AGENT_ID,
    'shared',
    { isPersonalAssistantPresence: isPresence },
  )
  assert.equal(resolved.allowedIds.has('kb_search'), false)
  assert.equal(resolved.allowedIds.has('spawn_subtask'), true)
})

test('a missing principal is not a PA-presence run', () => {
  assert.equal(isPersonalAssistantPresenceRun({
    agentKind: 'shared',
    principalUserId: undefined,
    systemChannelType: null,
  }), false)
})

test('a PA run in a shared channel is reduced without a run principal', () => {
  assert.equal(isPersonalAssistantPresenceRun({
    agentKind: 'personal_assistant',
    principalUserId: undefined,
    systemChannelType: null,
  }), true)
})

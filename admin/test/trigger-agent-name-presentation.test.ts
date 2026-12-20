import assert from 'node:assert/strict'
import test from 'node:test'

import { formatTriggerTarget, type TriggerRegistryMaps } from '../src/components/features/triggers/trigger-presentation.js'
import { initializeTestLocalization } from './support/localization-assertions.js'

const emptyRegistry = (): TriggerRegistryMaps => ({
  agentsById: new Map(),
  channelsById: new Map(),
  workflowInstallationsById: new Map(),
  workflowTemplatesById: new Map(),
})

test('formatTriggerTarget resolves server-provided agentName for global/system agents not in agentsById', async () => {
  await initializeTestLocalization()
  const registry = emptyRegistry()
  const agentId = '88a87e86-1111-4111-8111-111111111111'

  assert.equal(
    formatTriggerTarget({ agentId, agentName: 'Agent Designer' }, registry),
    'Agent Designer',
  )

  registry.channelsById.set('ch-1', {
    id: 'ch-1',
    label: 'general',
    type: 'group',
  } as NonNullable<ReturnType<TriggerRegistryMaps['channelsById']['get']>>)
  assert.equal(
    formatTriggerTarget({ agentId, agentName: 'Agent Designer', targetChannelId: 'ch-1' }, registry),
    'Agent Designer in #general',
  )

  // Falls back to truncated id only when neither the registry nor agentName has a name.
  assert.equal(
    formatTriggerTarget({ agentId }, emptyRegistry()),
    'agent 88a87e86',
  )
})

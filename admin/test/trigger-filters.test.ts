import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  matchesTriggerFilters,
  triggerAgentOptions,
  triggerProjectId,
  triggerProjectOptions,
} from '../src/components/features/triggers/trigger-filters.js'

// Automations › Schedules and triggers narrows by agent and by project
// (`?agent=`, `?project=`); an agent's Schedule tab links to its own.

const channels = new Map([
  ['room-web', { projectId: 'project-web' }],
  ['room-ops', { projectId: 'project-ops' }],
  ['room-general', { projectId: null }],
])
const triggers = [
  { agentId: 'agent-scout', targetChannelId: 'room-web' },
  { agentId: 'agent-scout', targetChannelId: 'room-ops' },
  { agentId: 'agent-ledger', targetChannelId: 'room-general' },
  { agentId: undefined, targetChannelId: undefined },
]

test('a trigger belongs to its conversation’s project, or to none', () => {
  assert.equal(triggerProjectId({ targetChannelId: 'room-web' }, channels as never), 'project-web')
  assert.equal(triggerProjectId({ targetChannelId: 'room-general' }, channels as never), undefined)
  assert.equal(triggerProjectId({ targetChannelId: undefined }, channels as never), undefined)
})

test('the two filters narrow together, and an empty one narrows nothing', () => {
  const pick = (agent: string, project: string) =>
    triggers.filter((trigger) => matchesTriggerFilters(trigger, { agent, project }, channels as never)).length
  assert.equal(pick('', ''), 4)
  assert.equal(pick('agent-scout', ''), 2)
  assert.equal(pick('', 'project-ops'), 1)
  assert.equal(pick('agent-scout', 'project-web'), 1)
  assert.equal(pick('agent-ledger', 'project-web'), 0)
})

test('the choices are what the triggers use, by name, and the chosen one stays', () => {
  const agents = new Map([['agent-scout', { name: 'Scout' }], ['agent-ledger', { name: 'Accounts' }]])
  assert.deepEqual(triggerAgentOptions(triggers, agents as never, ''), [
    { label: 'Accounts', value: 'agent-ledger' },
    { label: 'Scout', value: 'agent-scout' },
  ])
  // A link from an agent whose triggers are all gone still shows who it names.
  assert.deepEqual(
    triggerAgentOptions([], agents as never, 'agent-scout'),
    [{ label: 'Scout', value: 'agent-scout' }],
  )
  const projects = new Map([['project-web', 'Website']])
  assert.deepEqual(triggerProjectOptions(triggers, channels as never, projects, ''), [
    { label: 'A project you cannot see', value: 'project-ops' },
    { label: 'Website', value: 'project-web' },
  ])
})

test('the filters are page state the registry declares and a tab change clears', () => {
  const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
  const surfaces = read('../src/navigation/admin-surfaces.ts')
  assert.match(surfaces, /'tab', 'status', 'search', 'type', 'agent', 'project', 'trigger'/)
  // Nothing opens the editor from the address any more: the agent's own
  // Schedule tab opens it in place.
  assert.doesNotMatch(surfaces, /consume: \['create'\],\n\s+state: \[\n\s+'tab', 'status'/)
  assert.match(read('../src/pages/admin/AutomationsPage.tsx'), /'search', 'status', 'type', 'agent', 'project', 'trigger'/)
  assert.match(
    read('../src/components/features/agents/AgentTriggerPanel.tsx'),
    /to=\{`\/admin\/automations\?agent=\$\{encodeURIComponent\(agent\.id\)\}`\}/,
  )
})

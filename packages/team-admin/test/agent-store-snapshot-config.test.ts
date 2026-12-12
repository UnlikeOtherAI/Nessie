import assert from 'node:assert/strict'
import test from 'node:test'

import { AgentSnapshotConfigSchema, type AgentSnapshotConfig } from '../src/index.js'

/**
 * Nothing in a version is authority (03-architecture.md, invariant 2): the
 * config has nowhere to put a person, an organisation, a credential or a
 * registry id, and an attempt is a schema error — never a field quietly
 * dropped on the way into a published version other organisations read.
 */

const config = (): AgentSnapshotConfig => ({
  apps: [{ catalogueKey: 'linear', name: 'Linear', toolIds: ['search_issues', 'create_issue'] }],
  avatarBackgroundColor: 'teal',
  effort: 'medium',
  contextStrategy: 'standard',
  grants: ['mailbox', 'cloud_browser'],
  model: { displayName: 'DeepSeek V4 Flash', model: 'deepseek-v4-flash', provider: 'deepseek', tier: 'medium' },
  todosEnabled: true,
  tools: [{ id: 'web_search', name: 'Web search' }],
  voiceName: 'Kore',
  worksWithTeam: false,
})

const refuses = (value: unknown, why: string): void => {
  assert.equal(AgentSnapshotConfigSchema.safeParse(value).success, false, why)
}
test('skill choices travel as names while instance IDs, duplicate choices and new authority are refused', () => {
  const portable = { mode: 'selected_only', selections: [{ slug: 'unslop', loadMode: 'available' }] }
  assert.deepEqual(AgentSnapshotConfigSchema.parse({ ...config(), skillPolicy: portable }).skillPolicy, portable)
  refuses({ ...config(), skillPolicy: { ...portable, selections: [...portable.selections, ...portable.selections] } },
    'duplicated selection')
  refuses({ ...config(), skillPolicy: { ...portable, selections: [{ skillId: '6f1c2b8e-0e57-4a4f-9a51-3b8b0f1f2d3c',
    loadMode: 'always' }] } }, 'instance-local skill pointer')
  refuses({ ...config(), skillPolicy: { ...portable, grantAllTools: true } }, 'policy cannot grant tools')
})

test('a config with exactly the plan\'s shape parses unchanged', () => {
  assert.deepEqual(AgentSnapshotConfigSchema.parse(config()), config())
  const bare = { ...config(), apps: [], grants: [], model: null, tools: [], voiceName: null, avatarBackgroundColor: null }
  assert.deepEqual(AgentSnapshotConfigSchema.parse(bare), bare)
})

test('published context strategy remains explicit and older versions default to Standard', () => {
  const managed = { ...config(), contextStrategy: 'agent_managed' as const }
  assert.deepEqual(AgentSnapshotConfigSchema.parse(managed), managed)
  const { contextStrategy: _omitted, ...older } = config()
  assert.deepEqual(AgentSnapshotConfigSchema.parse(older), config())
  refuses({ ...config(), contextStrategy: 'unrecognized' }, 'an unknown context strategy')
})

test('a field for a person, an organisation, a credential or a registry id is a schema error at every level', () => {
  refuses({ ...config(), ownerEmail: 'jana@example.test' }, 'a person beside the config')
  refuses({ ...config(), organizationId: '6f1c2b8e-0e57-4a4f-9a51-3b8b0f1f2d3c' }, 'an organisation beside the config')
  refuses({ ...config(), runLimits: { maxCostCents: 100 } }, 'spend limits are the installing side\'s')
  refuses({ ...config(), apps: [{ ...config().apps[0], credentialRef: 'mcp:secret:1' }] }, 'a credential on an app')
  refuses({ ...config(), apps: [{ ...config().apps[0], instanceId: '6f1c2b8e-0e57-4a4f-9a51-3b8b0f1f2d3c' }] }, 'a connection')
  refuses({ ...config(), tools: [{ ...config().tools[0], registryEntryId: '6f1c2b8e-0e57-4a4f-9a51-3b8b0f1f2d3c' }] },
    'a registry row id on a tool')
  refuses({ ...config(), model: { ...config().model, modelSubscriptionId: '6f1c2b8e-0e57-4a4f-9a51-3b8b0f1f2d3c' } },
    'a personal plan on the model')
})

test('a registry id cannot ride in as a value where a tool or an app is named', () => {
  const registryId = '6F1C2B8E-0E57-4A4F-9A51-3B8B0F1F2D3C'
  refuses({ ...config(), tools: [{ id: registryId, name: 'Projected tool' }] }, 'a tool id that is a uuid')
  refuses({ ...config(), apps: [{ catalogueKey: registryId, name: 'App', toolIds: [] }] }, 'an app key that is a uuid')
  refuses({ ...config(), apps: [{ catalogueKey: 'linear', name: 'Linear', toolIds: [registryId.toLowerCase()] }] },
    'an app tool that is a uuid')
  assert.equal(AgentSnapshotConfigSchema.safeParse({
    ...config(), tools: [{ id: 'not-a-uuid-6f1c2b8e', name: 'Tool' }],
  }).success, true, 'an id that merely contains hex is a name')
})

test('the closed vocabularies stay closed', () => {
  assert.equal(AgentSnapshotConfigSchema.parse({ ...config(), effort: 'max' }).effort, 'max')
  refuses({ ...config(), effort: 'ultra' }, 'an unknown effort')
  refuses({ ...config(), grants: ['root'] }, 'an unknown grant need')
  refuses({ ...config(), model: { ...config().model, tier: 'extreme' } }, 'a tier past the ladder')
  refuses({ ...config(), model: { ...config().model, tierLevel: 2 } }, 'the retired level')
  refuses({ ...config(), model: { ...config().model, provider: '' } }, 'an empty provider')
  refuses({ ...config(), tools: [{ id: '', name: 'Nameless' }] }, 'an empty tool id')
  const { worksWithTeam: _omitted, ...missing } = config()
  refuses(missing, 'a missing field is not defaulted')
  assert.equal(AgentSnapshotConfigSchema.safeParse({
    ...config(), model: { ...config().model, tier: undefined },
  }).success, true, 'a hint published before tiers')
})

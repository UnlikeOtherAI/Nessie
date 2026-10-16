import assert from 'node:assert/strict'
import test from 'node:test'
import { agentDirectorySelect, buildAgentEntitlementWhere } from '../src/agent-list.js'
import { mapAgentDirectoryRecord, mapAgentRecord } from '../src/agent-record.js'

const id = '11111111-1111-4111-8111-111111111111'
const scope = { organizationId: id, teamId: id, userId: id, includeUnbound: false, includeSystemManaged: true }
const date = new Date('2026-10-16T12:00:00Z')
const row = { id, teamId: id, name: 'Agent', role: 'Research', status: 'idle' as const, visibility: 'team' as const,
  agentKind: 'shared' as const, systemManaged: false, parentAgentId: null, ownerUserId: null,
  surfacePolicy: 'shared' as const, delegationMode: 'none' as const, todosEnabled: false,
  provider: null, model: null, modelSubscriptionId: null, avatarAttachmentId: null,
  bindings: [{ channelId: id }], createdAt: date, updatedAt: date, toolPolicy: { browser_open: true } }

test('the directory selects no instructions, bodies or unrestricted activity payloads', () => {
  const select = agentDirectorySelect(scope)
  for (const key of ['systemPrompt', 'speakingStyle', 'voiceName', 'runLimits']) {
    assert.ok(!(key in select))
  }
  assert.deepEqual(select.messages.select, { createdAt: true })
  assert.equal(select.toolPolicy, true, 'the canonical grant evaluator derives browserEnabled server-side')
  assert.equal(select.messages.take, 1)
  assert.equal(select.runs.take, 1)
  assert.deepEqual(Object.keys(select.runs.select).sort(), ['createdAt', 'id', 'status', 'toolCalls'])
  assert.ok(!('ownerMembership' in agentDirectorySelect({ ...scope, uoaMembershipVerified: true })))
})

test('full records and the compact directory share exact display, identity and placement facts', () => {
  const compact = mapAgentDirectoryRecord(row)
  const full = mapAgentRecord({ ...row, effort: 'medium', systemPrompt: 'Actual stored instructions',
    toolPolicy: { browser_open: true } })
  for (const [key, value] of Object.entries(compact)) assert.deepEqual(full[key as keyof typeof full], value)
  assert.equal(full.systemPrompt, 'Actual stored instructions')
  assert.ok(!('systemPrompt' in compact))
  assert.ok(!('toolPolicy' in compact))
})

test('the singleton mapper never reports another conversation as global operational state', () => {
  const singleton = { ...row, systemManaged: true, status: 'executing' as const,
    messages: [{ createdAt: date }], runs: [{ id, status: 'running' as const, createdAt: date,
      toolCalls: [{ startedAt: date, endedAt: null, toolName: 'PRIVATE_TOOL' }] }] }
  const compact = mapAgentDirectoryRecord(singleton)
  const full = mapAgentRecord({ ...singleton, effort: 'medium', systemPrompt: 'Vendor configuration' })
  for (const record of [compact, full]) {
    for (const field of ['status', 'lastActivityAt', 'updatedAt', 'currentRunId',
      'currentToolName', 'currentToolStartedAt']) assert.ok(!(field in record), field)
    assert.deepEqual(record.channelIds, [id], 'already-entitled placement remains a real fact')
  }
  assert.equal(full.systemPrompt, 'Vendor configuration')
  const select = agentDirectorySelect({ ...scope, includeUnbound: true })
  assert.deepEqual(select.runs.where.agent, { systemManaged: false })
  assert.deepEqual(select.messages.where.agent, { systemManaged: false })
  assert.ok('OR' in select.bindings.where.channel, 'admin placement does not bypass participant reach')
})

test('a UOA-verified reader uses the same selected-team predicate without retained local membership authority', () => {
  const verified = buildAgentEntitlementWhere({ ...scope, uoaMembershipVerified: true })
  const encoded = JSON.stringify(verified)
  assert.ok(encoded.includes(scope.teamId))
  assert.ok(!encoded.includes('ownerMembership'))
  assert.ok(JSON.stringify(buildAgentEntitlementWhere(scope)).includes('ownerMembership'))
})

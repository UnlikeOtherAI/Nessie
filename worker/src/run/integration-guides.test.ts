import assert from 'node:assert/strict'
import test from 'node:test'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'

import { executeToolSpec, BUILTIN_STUB_INPUT_SCHEMA } from './builtin-toolset-deferred.js'
import { buildIntegrationGuide, INTEGRATION_GUIDE_AREAS } from './integration-guides.js'
import { buildMcpToolset } from './mcp-toolset.js'
import { makeMcpPrisma, mcpActorContext } from './mcp-toolset-fixtures.js'
import { authorizeToolCall, resolveAgentTools } from './tool-policy.js'

test('a PA keeps even explicitly granted integration schemas deferred in a small toolset', () => {
  const ids = ['email_account_list', 'email_account_connect', 'gmail_search', 'connector_install', 'web_search']
  const definitions = BUILTIN_TOOL_DEFINITIONS.filter((tool) => ids.includes(tool.id))
  const allowed = new Set(ids)
  const policy = Object.fromEntries(ids.map((id) => [id, true]))
  const pa = resolveAgentTools(allowed, definitions, policy, null, 'personal_assistant')
  assert.equal(pa.toolSpecEnabled, true)
  for (const name of ids.filter((id) => id !== 'web_search')) {
    assert.deepEqual(pa.descriptors.find((tool) => tool.toolName === name)?.inputSchema, BUILTIN_STUB_INPUT_SCHEMA)
  }
  assert.deepEqual(pa.allowedIds, allowed, 'deferring a schema must not change authorization')
  const lookup = JSON.parse(executeToolSpec({ names: ['gmail_search'] }, definitions, pa.descriptors).output)
  assert.equal(lookup.tools.length, 1)
  assert.ok(lookup.tools[0].inputSchema.properties.query)
  assert.doesNotMatch(JSON.stringify(lookup), /connector_install|email_account_connect/)
})

test('setup discovery returns only one guide and only tools in this run, without schemas or account data', () => {
  const definitions = BUILTIN_TOOL_DEFINITIONS.filter((tool) => ['email_account_list', 'email_account_connect'].includes(tool.id))
  const view = resolveAgentTools(new Set(definitions.map((tool) => tool.id)), definitions, null, null, 'personal_assistant')
  const result = executeToolSpec({ integration: 'email' }, definitions, view.descriptors)
  assert.equal(result.success, true)
  const parsed = JSON.parse(result.output)
  assert.deepEqual(parsed.tools, [])
  assert.deepEqual(parsed.integration.availableTools, ['email_account_list', 'email_account_connect'])
  assert.doesNotMatch(result.output, /inputSchema|connector_install|model_plans|accountId=/)
  assert.match(result.output, /read-only/)
  assert.match(result.output, /secure address-first/)
  assert.equal(executeToolSpec({ integration: 'invented-provider' }, definitions, view.descriptors).success, false)
  assert.equal(executeToolSpec({}, definitions, view.descriptors).success, false)
})

test('guide discovery and schema lookup cannot expose a denied integration tool or revive raw credential capture', () => {
  // The Personal Assistant's policy removes nothing, so the tool is one the
  // organisation switched off in its registry — the bound that still holds.
  const enabled = new Set(BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id)
    .filter((id) => id !== 'email_account_connect' && id !== 'card_post'))
  const view = resolveAgentTools(enabled, BUILTIN_TOOL_DEFINITIONS, null, null, 'personal_assistant')
  const definitions = BUILTIN_TOOL_DEFINITIONS.filter((tool) => view.allowedIds.has(tool.id))
  const guide = JSON.parse(executeToolSpec({ integration: 'email' }, definitions, view.descriptors).output)
  assert.ok(!guide.integration.availableTools.includes('email_account_connect'))
  const denied = JSON.parse(executeToolSpec({ names: ['email_account_connect', 'connector_set_secret'] },
    definitions, view.descriptors).output)
  assert.deepEqual(denied.tools, [])
  assert.deepEqual(denied.unknownNames, ['email_account_connect', 'connector_set_secret'])
  assert.equal(authorizeToolCall('connector_set_secret', enabled, BUILTIN_TOOL_DEFINITIONS, null, null,
    'personal_assistant').allowed, false)
  const apps = JSON.stringify(buildIntegrationGuide('apps', view.descriptors))
  assert.match(apps, /masked secret block/)
  assert.match(apps, /Apps settings/)
})

test('the integration map has bounded, separate setup paths and offers no tools to an empty run', () => {
  for (const area of INTEGRATION_GUIDE_AREAS) {
    const guide = buildIntegrationGuide(area, [])
    assert.ok(guide)
    assert.deepEqual(guide.availableTools, [])
    assert.ok(JSON.stringify(guide).length < 3_500, `${area} guide grew beyond its context budget`)
  }
  assert.match(JSON.stringify(buildIntegrationGuide('calendar', [])), /capabilities the person selects/)
  assert.match(JSON.stringify(buildIntegrationGuide('communications', [])), /Teams messaging is not implemented/)
})

test('Google setup points at Personal → Google while mail keeps its own doorway', () => {
  assert.equal(buildIntegrationGuide('calendar', [])?.settings, '/settings/google')
  const email = buildIntegrationGuide('email', [])
  assert.equal(email?.settings, '/settings/accounts')
  assert.match(JSON.stringify(email?.steps), /Google accounts and their permissions are managed at \/settings\/google/)
  for (const area of INTEGRATION_GUIDE_AREAS) {
    assert.doesNotMatch(JSON.stringify(buildIntegrationGuide(area, [])), /Connect Calendar or Meet/)
  }
})

test('a PA defers even one connector until selected and drops its schema after use', async () => {
  const toolset = await buildMcpToolset(
    makeMcpPrisma([{ id: 'r1', toolName: 'read_inbox', scopeType: 'organization', scopeId: 'org-1' }]),
    'org-1', null, mcpActorContext(),
    { agentId: 'agent-1', agentKind: 'personal_assistant', channelId: 'channel-1' },
    { organizationId: 'org-1', actorId: 'agent-1' },
    { inlineToolLimit: 100 },
  )
  assert.equal(toolset.mode, 'deferred')
  const view = toolset.createView()
  assert.equal(view.descriptors.length, 3)
  assert.ok(!view.descriptors.some((tool) => tool.toolName === 'mcp_read_inbox'))
  await view.dispatch('mcp_load_tools', { names: ['mcp_read_inbox'] })
  assert.ok(view.descriptors.some((tool) => tool.toolName === 'mcp_read_inbox'))
  await view.dispatch('mcp_drop_tools', {})
  assert.equal(view.descriptors.length, 3)
  assert.equal(toolset.createView().descriptors.length, 3, 'another run/view inherits no loaded schemas')
})

test('Designer defers granted integration schemas and loads only the requested authorized schema', () => {
  const ids = ['agent_tool_catalog', 'account_connections_list', 'executor_list', 'web_search']
  const definitions = BUILTIN_TOOL_DEFINITIONS.filter((tool) => ids.includes(tool.id))
  const view = resolveAgentTools(new Set(ids), definitions, Object.fromEntries(ids.map((id) => [id, true])),
    null, 'shared', { identityToolIds: new Set(ids), liveRequester: true, inlineToolLimit: 100 })
  for (const name of ['account_connections_list', 'executor_list']) {
    assert.ok(view.allowedIds.has(name))
    assert.ok(view.stubbedIds.has(name))
  }
  const loaded = JSON.parse(executeToolSpec({ names: ['account_connections_list'] }, definitions, view.descriptors).output)
  assert.equal(loaded.tools.length, 1)
  assert.deepEqual(loaded.tools[0].inputSchema.properties.area.enum, ['browser', 'model_plans', 'all'])
  const guide = JSON.parse(executeToolSpec({ integration: 'browser' }, definitions, view.descriptors).output)
  assert.deepEqual(guide.integration.availableTools, ['account_connections_list'])
})

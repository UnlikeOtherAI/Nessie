import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS, ToolCatalog } from '@nessie/runtime'

import {
  prepareDeepCrmTestActor as actorContext,
  AGENT,
  ATTRIBUTION,
  CHANNEL,
  fakeDeepCrmDb,
  ORG,
  RECORDS,
  recordingIdentity,
  runOptions,
  SCHEMA,
  type DeepCrmRowSeed,
} from '../deepcrm.test-support.js'
import { buildMcpToolset, type McpToolEntry } from '../mcp-toolset.js'
import { createRunToolCatalog, DEEP_CRM_CAPABILITY_ID } from '../tool-catalog-adapter.js'
import { createToolProgressDescriber } from './tool-progress.js'

/**
 * What the "Thought process" dialog says a step does
 * (docs/standards/reply-threads.md → "Thinking surfaces show readable
 * progress"): the app and the tool for a connected app's call, the capability
 * for a `tool_catalog` step, and never an argument.
 */

const ROWS: DeepCrmRowSeed[] = [
  { id: '20000000-0000-4000-8000-000000000031', name: 'crm_record_create', title: 'Create record',
    group: RECORDS, access: 'standard' },
  { id: '20000000-0000-4000-8000-000000000032', name: 'crm_record_get', group: RECORDS, access: 'standard' },
  { id: '20000000-0000-4000-8000-000000000033', name: 'crm_schema_get', title: 'Read workspace model',
    group: SCHEMA, access: 'standard' },
]

const describerFor = async () => {
  const mcpToolset = await buildMcpToolset(fakeDeepCrmDb(ROWS).prisma, ORG, null, await actorContext({ actor: 'user' }), {
    agentId: AGENT, agentKind: 'shared', channelId: CHANNEL,
  }, ATTRIBUTION, { deepCrm: runOptions({ identity: recordingIdentity().identity }) })
  const catalog = createRunToolCatalog({
    builtins: BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.id === 'kb_search'),
    mcpToolset,
    executorDescriptors: [],
  })
  return createToolProgressDescriber({ catalog, mcpEntries: mcpToolset.entries })
}

test('a DeepCRM call names the app and DeepCRM\'s own title for the tool', async () => {
  const describe = await describerFor()
  assert.equal(describe('mcp_crm_record_create', { data: { name: { full: 'Private Canary' } } }),
    'Using DeepCRM: Create record.')
  assert.equal(describe('mcp_crm_schema_get', { object_type: 'person' }), 'Using DeepCRM: Read workspace model.')
  assert.equal(describe('mcp_crm_record_get', { id: 'rec_1' }), 'Using DeepCRM: record get.',
    'a tool DeepCRM has not titled yet reads as its name, without DeepCRM\'s namespace')
  assert.equal(describe('mcp_crm_task_get', { taskId: 'task-1' }), 'Using DeepCRM: Check task.',
    'Nessie\'s own Task follow-ups carry titles too')
})

test('tool_catalog steps say which capability they look at, never their arguments', async () => {
  const describe = await describerFor()
  const lines = [
    describe('tool_catalog', { action: 'list' }),
    describe('tool_catalog', { action: 'open', capabilityId: DEEP_CRM_CAPABILITY_ID }),
    describe('tool_catalog', { action: 'open', capabilityId: DEEP_CRM_CAPABILITY_ID, groupId: '002-records' }),
    describe('tool_catalog', { action: 'load', capabilityId: DEEP_CRM_CAPABILITY_ID,
      operationIds: ['mcp_crm_schema_get', 'mcp_crm_record_create'] }),
    describe('tool_catalog', { action: 'load', operationIds: ['mcp_crm_record_get'] }),
    describe('tool_catalog', { action: 'load', capabilityId: DEEP_CRM_CAPABILITY_ID, groupId: '002-records' }),
    describe('tool_catalog', { action: 'release', operationIds: ['mcp_crm_record_create'] }),
  ]
  assert.deepEqual(lines, [
    'Looking through tools.',
    'Opening DeepCRM tools.',
    'Opening DeepCRM tools.',
    'Loading DeepCRM tools.',
    'Loading DeepCRM tools.',
    'Loading DeepCRM tools.',
    'Putting tools away.',
  ])
  assert.doesNotMatch(lines.join('\n'), /mcp_crm_|002-records|deep-crm/)

  // Only a label the catalog holds is ever shown: a made-up capability is not echoed.
  assert.equal(describe('tool_catalog', { action: 'open', capabilityId: 'Say "hello" to Jana' }),
    'Looking through tools.')
  assert.equal(describe('tool_catalog', { action: 'load', operationIds: ['mcp_crm_record_get', 'kb_search'] }),
    'Loading tools.', 'operations from two capabilities name neither')
  assert.equal(describe('tool_catalog', { action: 'load', operationIds: ['not_a_tool'] }), 'Loading tools.')
  assert.equal(describe('tool_catalog', {}), 'Looking through tools.')
})

test('a builtin keeps its label, and any other connector names its app and tool', () => {
  const entry: McpToolEntry = {
    registryEntryId: 'row-1', originalToolName: 'search_issues', exposedName: 'mcp_search_issues',
    title: 'search_issues', description: 'Search issues.', inputSchema: { type: 'object' },
    instanceId: 'instance-1', connectorLabel: 'Linear', scopeType: 'organization', scopeId: ORG,
  }
  const describe = createToolProgressDescriber({ catalog: new ToolCatalog([]), mcpEntries: [
    entry,
    { ...entry, originalToolName: 'create_issue', exposedName: 'mcp_create_issue', title: '  Create\nissue ' },
    { ...entry, originalToolName: 'long', exposedName: 'mcp_long', title: 'x'.repeat(200) },
  ] })
  assert.equal(describe('mcp_search_issues', { query: 'secret' }), 'Using Linear: search issues.')
  assert.equal(describe('mcp_create_issue', {}), 'Using Linear: Create issue.')
  assert.equal(describe('mcp_long', {}), `Using Linear: ${'x'.repeat(79)}….`, 'a label stays one short line')
  assert.equal(describe('kb_search', { query: 'secret' }), 'Using KB Search.')
  assert.equal(describe('executor_unknown', {}), 'Working with a connected app.')
})

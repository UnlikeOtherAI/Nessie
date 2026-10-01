import assert from 'node:assert/strict'
import test from 'node:test'

import { DEFAULT_CATALOG_SCHEMA_BUDGET_BYTES } from '@nessie/runtime'

import {
  PRESENTATION_CHANNEL as CHANNEL,
  PRESENTATION_ORG as ORG,
  PRESENTATION_PERSON as PERSON,
  PRESENTATION_TEAM as TEAM,
  preparedDeepCrmCatalog,
  RECORDS,
  SCHEMA,
  SEARCH,
  type DeepCrmPresentationRow,
} from './deepcrm-catalog-presentation.fixture.js'
import { readDeepCrmAnswer } from './deepcrm-transport.js'
import { createConsumedSourceSink } from './execute/disclosure-basis.js'
import { buildDeepCrmRoutingBlock, deepCrmRoutingFacts } from './execute/deepcrm-routing.js'
import { blocksPrivateConversationWrite } from './execute/private-conversation-write-gate.js'
import type { RunContext } from './execute/types.js'
import { deepCrmResultAudienceScopes, recordMcpGuidePageSources } from './mcp-disclosure.js'
import { createRunToolCatalog, DEEP_CRM_CAPABILITY_ID } from './tool-catalog-adapter.js'

/**
 * Wave 2B verification cases 27, 28 and 30
 * (docs/plans/2026-09-28-deepcrm-agent-tools/waves-and-verification.md): what
 * the model sees of DeepCRM — its own `tool_catalog` capability in DeepCRM's
 * group order with DeepCRM's guides, a routing block naming only what the run
 * holds — and whose answer a DeepCRM result is. These cases format prepared
 * presentation facts; they do not admit a person, product or provider call.
 * The protected provider cohort needs the sanctioned descriptor installer.
 */

const COMPLIANCE = { id: 'compliance', label: 'Compliance', order: 7 }

const ROWS: DeepCrmPresentationRow[] = [
  { id: '20000000-0000-4000-8000-000000000011', name: 'crm_record_get', group: RECORDS, access: 'standard' },
  { id: '20000000-0000-4000-8000-000000000012', name: 'crm_schema_get', group: SCHEMA, access: 'standard' },
  { id: '20000000-0000-4000-8000-000000000013', name: 'crm_search', group: SEARCH, access: 'standard' },
  { id: '20000000-0000-4000-8000-000000000014', name: 'crm_suppression_check', group: COMPLIANCE, access: 'standard' },
  { id: '20000000-0000-4000-8000-000000000015', name: 'crm_merge_records', group: SEARCH, access: 'explicit' },
  { id: '20000000-0000-4000-8000-000000000016', name: 'crm_mystery', group: null, access: 'standard' },
]

const GUIDES = [
  { id: 'filtering', title: 'Filtering grammar', text: 'Use mcp_crm_records_query with a filter tree.', etag: null },
  { id: 'playbook-qualify-lead', title: 'Qualify a lead', text: 'Call mcp_crm_record_get first.', etag: null },
]

const toolsetFor = (rows: DeepCrmPresentationRow[], refusal?: string) =>
  preparedDeepCrmCatalog(rows, { guides: GUIDES, ...(refusal ? { refusal } : {}) })

const catalogFor = (rows: DeepCrmPresentationRow[]) => {
  const mcpToolset = toolsetFor(rows)
  return { mcpToolset, catalog: createRunToolCatalog({ builtins: [], mcpToolset, executorDescriptors: [] }) }
}

const open = (catalog: Awaited<ReturnType<typeof catalogFor>>['catalog'], args: Record<string, unknown>) =>
  JSON.parse(catalog.execute({ action: 'open', capabilityId: DEEP_CRM_CAPABILITY_ID, ...args }).output) as {
    operations: Array<{ id: string; summary: string; guide: string }>
  }

test('DeepCRM is its own capability, its groups in DeepCRM\'s order, then Other, then Long-running work', async () => {
  const { catalog } = await catalogFor(ROWS)
  const listed = JSON.parse(catalog.execute({ action: 'list' }).output) as {
    capabilities: Array<{ id: string; brief: string; operationCount: number }>
  }
  const deepCrm = listed.capabilities.find((capability) => capability.id === DEEP_CRM_CAPABILITY_ID)
  assert.ok(deepCrm)
  assert.equal(listed.capabilities.some((capability) => capability.id === 'connected-apps'), false,
    'a connected-apps page never lists a DeepCRM row')
  assert.ok(deepCrm.brief.length <= 600)
  assert.match(deepCrm.brief, /as the person you act for \(Ondrej\)/)
  assert.match(deepCrm.brief, /call mcp_crm_schema_get first/)
  assert.match(deepCrm.brief, /6 tools in 5 groups\./)
  assert.equal(deepCrm.operationCount, 9, 'six DeepCRM tools and the three Task follow-ups')

  const page = open(catalog, {})
  const groups = page.operations.filter((operation) => operation.id.startsWith('group:'))
  assert.deepEqual(groups.map((group) => group.summary), [
    'Schema (1 operations)',
    'Records (1 operations)',
    'Search, quality and merge (2 operations)',
    'Compliance (1 operations)',
    'Long-running work (3 operations)',
    'Other (1 operations)',
  ])
  assert.deepEqual(page.operations.filter((operation) => operation.id.startsWith('guide:')).map((entry) => entry.id),
    ['guide:filtering', 'guide:playbook-qualify-lead'])
  assert.match(page.operations.find((entry) => entry.id === 'guide:filtering')!.guide, /mcp_crm_records_query/)

  const records = open(catalog, { groupId: groups[1]!.id.slice('group:'.length) })
  assert.deepEqual(records.operations.map((operation) => operation.id), ['mcp_crm_record_get'])
})

test('open pages and load keep their budgets: a group\'s schemas load, not the product\'s', async () => {
  const many: DeepCrmPresentationRow[] = Array.from({ length: 40 }, (_, index) => ({
    id: `20000000-0000-4000-8000-0000000001${String(index).padStart(2, '0')}`,
    name: `crm_tool_${index}`, group: RECORDS, access: 'standard',
    description: `Tool ${index} ${'does a documented thing. '.repeat(12)}`,
  }))
  const { catalog } = await catalogFor(many)
  const page = catalog.execute({ action: 'open', capabilityId: DEEP_CRM_CAPABILITY_ID, groupId: '002-records' })
  assert.ok(new TextEncoder().encode(page.output).length <= 8_000)
  assert.ok(JSON.parse(page.output).nextCursor !== null, 'a long group pages')
  const load = catalog.execute({ action: 'load', operationIds: ['mcp_crm_tool_1', 'mcp_crm_tool_2'] })
  assert.equal(load.success, true)
  assert.ok(catalog.snapshot().schemaBytes <= DEFAULT_CATALOG_SCHEMA_BUDGET_BYTES)
})

test('loading a DeepCRM group loads its operations, or refuses with them as the choices', async () => {
  const { catalog } = await catalogFor(ROWS)
  const search = catalog.execute({ action: 'load', capabilityId: DEEP_CRM_CAPABILITY_ID,
    groupId: '006-search-quality' })
  assert.equal(search.success, true)
  assert.deepEqual(search.loaded, ['mcp_crm_merge_records', 'mcp_crm_search'])
  assert.deepEqual(catalog.snapshot().activeIds, ['mcp_crm_merge_records', 'mcp_crm_search'])

  const heavy: DeepCrmPresentationRow[] = Array.from({ length: 30 }, (_, index) => ({
    id: `20000000-0000-4000-8000-0000000002${String(index).padStart(2, '0')}`,
    name: `crm_heavy_${index}`, group: RECORDS, access: 'standard', description: 'x'.repeat(1_000),
  }))
  const big = (await catalogFor(heavy)).catalog
  const refusal = big.execute({ action: 'load', capabilityId: DEEP_CRM_CAPABILITY_ID, groupId: '002-records' })
  assert.equal(refusal.success, false)
  const answer = JSON.parse(refusal.output) as { reason: string; choices?: Array<{ id: string }>; choiceCount: number }
  assert.equal(answer.reason, 'schema_budget')
  assert.equal(answer.choiceCount ?? answer.choices?.length, 30, 'the group\'s operations are the choices')
  assert.deepEqual(big.snapshot().activeIds, [])
})

test('the routing block names the person and team and only the tools the run holds', async () => {
  const full = buildDeepCrmRoutingBlock(deepCrmRoutingFacts(await toolsetFor(ROWS)))
  assert.ok(full)
  assert.match(full, /^DeepCRM:\n- You act in DeepCRM as Ondrej \(Sales\)/)
  assert.match(full, /Read the workspace model first \(mcp_crm_schema_get\)/)
  assert.match(full, /Ids come from reads \(mcp_crm_record_get, mcp_crm_search\)/)
  assert.ok(full.includes('- Load DeepCRM operations directly: tool_catalog with action "load", capabilityId'
    + ' "deep-crm" and operationIds naming the ones you will call (mcp_crm_schema_get, mcp_crm_search,'
    + ' mcp_crm_record_get); do not list or open first.'), full)
  assert.ok(full.includes('- Before the first write to an object type, read its detail (mcp_crm_schema_get with'
    + ' object_type): each attribute carries an example value to copy.'), full)
  assert.doesNotMatch(full, /mcp_crm_records_query/, 'a tool the run does not hold is never named')
  assert.match(full, /this run pauses until a person\s+decides/)
  assert.match(full, /poll it with mcp_crm_task_get, read the result with mcp_crm_task_result/)

  const standardOnly = buildDeepCrmRoutingBlock(deepCrmRoutingFacts(await toolsetFor(
    ROWS.filter((row) => row.access === 'standard' && row.name !== 'crm_schema_get'),
  )))
  assert.ok(standardOnly)
  assert.doesNotMatch(standardOnly, /approval was requested/, 'no approval line without an explicit tool')
  assert.doesNotMatch(standardOnly, /mcp_crm_schema_get/)
  assert.match(standardOnly, /operationIds naming the ones you will call \(mcp_crm_search, mcp_crm_record_get\)/)
  assert.doesNotMatch(standardOnly, /object_type/, 'no schema detail advice without the schema read')

  const writer = buildDeepCrmRoutingBlock(deepCrmRoutingFacts(await toolsetFor([
    ...ROWS.filter((row) => row.name === 'crm_schema_get'),
    { id: '20000000-0000-4000-8000-000000000021', name: 'crm_record_create', group: RECORDS, access: 'standard' },
    { id: '20000000-0000-4000-8000-000000000022', name: 'crm_record_assert', group: RECORDS, access: 'standard' },
  ])))
  assert.match(writer ?? '', /\(mcp_crm_schema_get, mcp_crm_record_create, mcp_crm_record_assert\)/,
    'the writes are named when the run holds them')

  const noCore = buildDeepCrmRoutingBlock(deepCrmRoutingFacts(await toolsetFor(
    ROWS.filter((row) => row.name === 'crm_suppression_check'),
  )))
  assert.doesNotMatch(noCore ?? '', /Load DeepCRM operations directly/, 'nothing to name, no shortcut')

  assert.equal(buildDeepCrmRoutingBlock(deepCrmRoutingFacts(await toolsetFor([]))), null,
    'no DeepCRM tools in reach, no block')
  const refused = buildDeepCrmRoutingBlock(deepCrmRoutingFacts(toolsetFor([],
    'DeepCRM acts for a person, and this run has none.')))
  assert.equal(refused?.split('\n')[0], 'DeepCRM:')
  assert.match(refused ?? '', /DeepCRM acts for a person, and this run has none/)
  assert.doesNotMatch(refused ?? '', /mcp_crm_/, 'a run without the tools is never pointed at one')
})

test('a result stamps the person only when a returned record is visible to named people', () => {
  assert.deepEqual(deepCrmResultAudienceScopes({ record: { id: 'a', visibility: 'team' } }, PERSON), [])
  for (const structured of [
    { record: { visibility: 'users' } },
    { records: [{ visibility: 'team' }, { visibility: 'private' }] },
    { hits: [{ record: { visibility: 'private' } }] },
    { links: [{ related: { visibility: 'users' } }] },
    { entries: [{ record: { visibility: 'private' } }] },
    { items: [{ visibility: 'private' }] },
    { candidates: [{ records: [{ visibility: 'users' }] }] },
    { duplicates: [{ visibility: 'private' }] },
  ]) {
    assert.deepEqual(deepCrmResultAudienceScopes(structured, PERSON), [{ scopeType: 'user', scopeId: PERSON }],
      JSON.stringify(structured))
  }
  assert.deepEqual(deepCrmResultAudienceScopes({ note: { visibility: 'private' } }, PERSON), [],
    'only DeepCRM\'s record carriers are walked')
})

test('opening a DeepCRM page stamps the team scope, guides included', async () => {
  const mcpToolset = await toolsetFor(ROWS)
  const sink = createConsumedSourceSink()
  const noDatabase = new Proxy({}, { get: () => { throw new Error('Presentation must not read a database.') } })
  await recordMcpGuidePageSources(noDatabase as never, sink, mcpToolset.entries, JSON.stringify({
    capabilityId: DEEP_CRM_CAPABILITY_ID, operations: [{ id: 'guide:filtering' }],
  }), { id: CHANNEL, organizationId: ORG })
  assert.deepEqual(sink.list(), [{ scopeType: 'team', scopeId: TEAM }])
})

test('prepared catalog presentation cannot dispatch a provider', async () => {
  const prepared = toolsetFor(ROWS)
  await assert.rejects(prepared.dispatch(prepared.entries[0]!.exposedName, {}),
    /Prepared catalog presentation cannot execute a provider call/)
})

test('the private-conversation gate refuses a shared agent\'s DeepCRM read with private lineage', async () => {
  const mcpToolset = await toolsetFor(ROWS)
  const externalContentToolNames = new Set(mcpToolset.entries.map((entry) => entry.exposedName))
  const consumedSources = createConsumedSourceSink()
  consumedSources.addPrivateConversationSource({ sourceAuthorUserId: PERSON, sourceChannelId: CHANNEL })
  const context = { agent: { agentKind: 'shared' }, consumedSources } as unknown as RunContext
  assert.equal(blocksPrivateConversationWrite({
    context, isExternal: externalContentToolNames.has('mcp_crm_record_get'), toolName: 'mcp_crm_record_get',
  }), true)
  const assistant = { agent: { agentKind: 'personal_assistant' }, consumedSources } as unknown as RunContext
  assert.equal(blocksPrivateConversationWrite({
    context: assistant, isExternal: true, toolName: 'mcp_crm_record_get',
  }), false, 'the Personal Assistant in its own conversation is unaffected')
})

test('DeepCRM\'s answers are read structurally', () => {
  assert.deepEqual(readDeepCrmAnswer({ isError: false, content: [{ type: 'text', text: 'Found 1' }],
    structuredContent: { total: 1 }, resultType: 'complete' }), {
    kind: 'complete', output: '{"total":1}', structured: { total: 1 },
  })
  assert.deepEqual(readDeepCrmAnswer({ isError: false, content: [{ type: 'text', text: 'Task started' }] }), {
    kind: 'complete', output: 'Task started', structured: null,
  })
  const approval = readDeepCrmAnswer({
    isError: false, content: [], resultType: 'input_required', requestState: 'sealed',
    inputRequests: { approval: { method: 'elicitation/create', params: {
      mode: 'form', message: 'Approve crm_merge_records? Requires an admin.', requestedSchema: { type: 'object' },
    } } },
  })
  assert.deepEqual(approval, { kind: 'input_required', request: {
    kind: 'approval', message: 'Approve crm_merge_records? Requires an admin.',
    requestedSchema: { type: 'object' }, requestState: 'sealed', requiredRole: 'admin',
  } }, 'a DeepCRM that names no role asks for an admin, the floor both roles satisfy')
  const roleOf = (params: Record<string, unknown>, key = 'approval') => {
    const answer = readDeepCrmAnswer({
      isError: false, content: [], resultType: 'input_required', requestState: 'sealed',
      inputRequests: { [key]: { method: 'elicitation/create', params: { message: 'Sure?', ...params } } },
    })
    return answer.kind === 'input_required' ? answer.request.requiredRole : 'not an input request'
  }
  assert.equal(roleOf({ _meta: { 'live.deepcrm/required_role': 'owner' } }), 'owner', 'erasure is an owner\'s')
  assert.equal(roleOf({ _meta: { 'live.deepcrm/required_role': 'admin' } }), 'admin')
  assert.equal(roleOf({ _meta: { 'live.deepcrm/required_role': 'steward' } }), 'owner',
    'a role this build does not know asks for the most')
  assert.equal(roleOf({ _meta: { 'live.deepcrm/required_role': 'owner' } }, 'confirm'), null,
    'a confirmation is the person\'s alone')
  assert.equal(readDeepCrmAnswer({ isError: false, content: [], resultType: 'input_required',
    requestState: 'sealed', inputRequests: { payment: { method: 'elicitation/create', params: {} } } }).kind,
  'unsupported_input')
  assert.equal(readDeepCrmAnswer({ isError: false, content: [], resultType: 'input_required',
    inputRequests: { confirm: { method: 'elicitation/create', params: { message: 'Sure?' } } } }).kind,
  'unsupported_input', 'no request state, nothing to echo')
})

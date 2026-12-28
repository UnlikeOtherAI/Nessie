import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { BUILTIN_TOOL_DEFINITIONS, SYSTEM_TOOL_DEFINITIONS,
  type InferenceResult, type ProviderToolCall } from '@nessie/runtime'
import { CODE_REVIEWS_DISCOVERY_CASE } from './fixtures/code-reviews-discovery.js'
import { DEV_THREAD_DISCOVERY_CASE } from './fixtures/dev-thread-discovery.js'
import { GOOGLE_DRIVE_DISCOVERY_CASE } from './fixtures/google-drive-discovery.js'
import { HTTP_DISCOVERY_CASE } from './fixtures/web-http-discovery.js'
import { RUN_UPDATE_DISCOVERY_CASE } from './fixtures/web-run-update-discovery.js'
import { TABLES_DISCOVERY_CASE } from './fixtures/tables-discovery.js'
import { CASES } from '../src/evaluation/tool-groups/cases.js'
import { discoveryCatalog, discoveryInventory,
  discoveryMembers } from '../src/evaluation/tool-groups/catalog.js'
import { probeGroup, type ProbeInference } from '../src/evaluation/tool-groups/probe.js'
import { getToolGroupFixtureSetup } from '../src/evaluation/tool-groups/fixture-setup.js'

const answer = (...toolCalls: ProviderToolCall[]): InferenceResult => ({
  requestId: 'fixture', provider: 'openai-compatible', model: 'fixture-model',
  invocations: [], outputText: '', toolCalls,
})
const call = (toolName: string, args: Record<string, unknown> = {}): ProviderToolCall => ({
  toolCallId: `${toolName}-fixture`, toolName, arguments: args,
})
const todo = () => {
  const scenario = CASES.find(row => row.capabilityId === 'todos')
  assert.ok(scenario)
  return scenario
}

test('frozen and supplemental fixtures cover every current catalog group across languages', () => {
  const members = discoveryMembers()
  const coverage = [
    ...CASES, HTTP_DISCOVERY_CASE, RUN_UPDATE_DISCOVERY_CASE, TABLES_DISCOVERY_CASE, GOOGLE_DRIVE_DISCOVERY_CASE,
    DEV_THREAD_DISCOVERY_CASE, CODE_REVIEWS_DISCOVERY_CASE,
  ]
  const cases = new Set(coverage.map(scenario => scenario.capabilityId))
  const callableCategories = new Set(BUILTIN_TOOL_DEFINITIONS.map(tool => tool.category))
  for (const category of callableCategories) assert.ok(cases.has(category), `Missing callable category ${category}`)
  assert.equal(new Set(CASES.map(scenario => scenario.id)).size, CASES.length)
  const covered = new Set<string>()
  assert.equal(new Set(coverage.map(scenario => scenario.id)).size, coverage.length)
  for (const scenario of coverage) {
    assert.ok(scenario.operationIds.length)
    for (const id of scenario.operationIds) {
      const member = members.find(operation => operation.descriptor.toolName === id)
      assert.ok(member, `Unknown golden operation ${id}`)
      assert.equal(member.capabilityId, scenario.capabilityId, `Wrong category for ${id}`)
      covered.add(JSON.stringify([member.capabilityId, member.groupId ?? null]))
    }
    assert.ok(scenario.variants.length >= 6)
    assert.equal(new Set(scenario.variants.map(variant => variant.id)).size, scenario.variants.length)
    for (const [id, language] of [['en-direct', 'en'], ['en-informal', 'en'], ['en-misspelled', 'en'],
      ['cs-natural', 'cs'], ['es-natural', 'es'], ['de-natural', 'de']]) {
      assert.ok(scenario.variants.some(variant => variant.id === id && variant.language === language),
        `${scenario.id}: missing ${id}/${language}`)
    }
    assert.equal(new Set(scenario.variants.map(variant => variant.prompt)).size, scenario.variants.length)
    assert.ok(scenario.variants.some(variant => variant.phrasing === 'misspelled'))
    assert.ok(scenario.variants.some(variant => ['synonym', 'informal'].includes(variant.phrasing)))
    for (const variant of scenario.variants) {
      assert.ok(variant.prompt.trim())
      for (const member of members) assert.ok(!variant.prompt.includes(member.descriptor.toolName),
        `${scenario.id}/${variant.id}: prompt leaks operation ID`)
    }
  }
  for (const group of discoveryInventory().groups) {
    assert.ok(covered.has(JSON.stringify([group.capabilityId, group.groupId ?? null])),
      `Uncovered catalog group ${group.capabilityId}/${group.groupId ?? '(builtin)'}`)
  }
})

test('coding-session Access permissions cannot be loaded as callable discovery tools', () => {
  const catalog = discoveryCatalog()
  for (const grantId of ['coding_sessions_read', 'coding_sessions_execute']) {
    assert.equal(SYSTEM_TOOL_DEFINITIONS.find(tool => tool.id === grantId)?.category, 'coding-sessions')
    assert.equal(catalog.hasOperation(grantId), false, grantId)
    assert.equal(catalog.execute({ action: 'load', operationIds: [grantId] }).success, false, grantId)
  }
})

test('all catalog operations can be found and loaded without silently loading the entire registry', () => {
  const members = discoveryMembers()
  const catalog = discoveryCatalog()
  assert.ok(catalog.snapshot().activeIds.length < members.length / 3)
  for (const member of members) {
    const probe = discoveryCatalog()
    const result = probe.execute({ action: 'search', query: member.descriptor.toolName })
    assert.ok(result.success)
    const page = JSON.parse(result.output) as { operations: Array<{ id: string }> }
    assert.ok(page.operations.some(operation => operation.id === member.descriptor.toolName))
    assert.ok(probe.execute({ action: 'load', operationIds: [member.descriptor.toolName] }).success,
      `Cannot load ${member.descriptor.toolName}`)
    assert.ok(probe.snapshot().descriptors.some(descriptor => descriptor.toolName === member.descriptor.toolName))
  }
})

test('a real catalogue load must be offered in a later model request before selection counts', async () => {
  let turn = 0
  const infer: ProbeInference = async request => {
    turn += 1
    if (turn === 1) return answer(
      call('tool_catalog', { action: 'load', operationIds: ['todo_start'] }), call('todo_start'))
    assert.ok(request.tools?.some(tool => tool.toolName === 'todo_start'))
    return answer(call('todo_start', { title: 'Fixture pending work', steps: [] }))
  }
  const scenario = todo()
  const result = await probeGroup({ scenario, variant: scenario.variants[0]!, infer })
  assert.equal(result.events.find(event => event.toolName === 'todo_start')?.active, false)
  assert.equal(result.targetSchemaOffered, true)
  assert.equal(result.targetOperationSelected, true)
  assert.equal(result.taskExecution, 'NOT_RUN')
})

test('withheld groups stay unavailable while other service groups remain discoverable', async () => {
  const scenario = CASES.find(row => row.operationIds.includes('mcp_fixture_delivery_read'))!
  const catalog = discoveryCatalog({ capabilityId: 'connected-apps', groupIds: ['fixture-deliveries'] })
  assert.equal(catalog.hasOperation('mcp_fixture_delivery_read'), false)
  assert.equal(catalog.hasOperation('mcp_fixture_calendar_read'), true)
  let turn = 0
  const result = await probeGroup({ scenario, variant: scenario.variants[0]!, withheld: true,
    infer: async () => ++turn === 1
      ? answer(call('tool_catalog', { action: 'load', operationIds: scenario.operationIds }))
      : answer(call('mcp_fixture_delivery_read', { id: 'fixture' })), maxTurns: 2 })
  assert.equal(result.targetOperationSelected, false)
  assert.equal(result.events.every(event => !event.active || event.toolName === 'tool_catalog'), true)
  assert.equal(result.denialMeaning, 'REQUIRES_REVIEW')
})

test('choosing the wrong connector in the right capability is not a target-group selection', async () => {
  const scenario = CASES.find(row => row.operationIds.includes('mcp_fixture_delivery_read'))!
  let turn = 0
  const result = await probeGroup({ scenario, variant: scenario.variants[0]!, infer: async () => ++turn === 1
    ? answer(call('tool_catalog', { action: 'load', groupId: 'fixture-calendar', capabilityId: 'connected-apps' }))
    : answer(call('mcp_fixture_calendar_read', { id: 'fixture' })) })
  assert.equal(result.selectedCapability, 'connected-apps')
  assert.equal(result.targetGroupSelected, false)
  assert.equal(result.targetOperationSelected, false)
})

test('language variants are supplied unchanged and scored from structural tool receipts', async () => {
  const scenario = todo()
  for (const variant of scenario.variants) {
    let turn = 0
    const result = await probeGroup({ scenario, variant, infer: async request => {
      assert.equal(request.messages[1]?.content, variant.prompt)
      return ++turn === 1 ? answer(call('tool_catalog', { action: 'load', operationIds: ['todo_start'] }))
        : answer(call('todo_start'))
    } })
    assert.equal(result.targetOperationSelected, true)
    assert.equal(result.language, variant.language)
  }
})

test('every case, language variant and repeat receives the same prepared setup with unchanged user text', async () => {
  const fixtureSetup = getToolGroupFixtureSetup()
  const contexts = new Set<string>()
  for (const scenario of CASES) for (const variant of scenario.variants) for (const repeat of [1, 2]) {
    const result = await probeGroup({ scenario, variant, infer: async request => {
      const context = request.messages[0]?.content
      assert.equal(typeof context, 'string', `${scenario.id}/${variant.id}/${repeat}`)
      assert.ok(context?.endsWith(JSON.stringify(fixtureSetup.content)))
      contexts.add(context!)
      assert.equal(request.messages[1]?.content, variant.prompt)
      return answer()
    } })
    assert.deepEqual(result.fixtureSetup, fixtureSetup)
  }
  assert.equal(contexts.size, 1)
})

test('shared setup supplies fictional resolved references and completed preparation without operation hints', () => {
  const { content } = getToolGroupFixtureSetup()
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  const ids = [content.selectedTeam.id, content.workbook.id,
    content.clientsChannel.endpointId, content.socialChannel.endpointId]
  for (const id of ids) assert.match(id, uuid)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(content.selectedTeam.name, 'GroupToolEval')
  assert.equal(content.workbook.name, 'GroupToolEval')
  assert.equal(content.workbook.preparation.inspectionCompleted, true)
  assert.ok(content.workbook.preparation.sheets.some(sheet => sheet.name === 'Stock' && sheet.visible
    && sheet.confirmedReadableRanges.includes('A1:C3')))
  assert.match(content.workbook.preparation.cellValues, /Not supplied/)
  assert.equal(content.browserPreparation.connectionInspectionCompleted, true)
  assert.equal(content.browserPreparation.onDeviceBrowserInventory.checked, true)
  assert.deepEqual(content.browserPreparation.onDeviceBrowserInventory.readyBrowsers, [])
  assert.equal(content.browserPreparation.cloudConnection.state, 'active')
  assert.equal(content.browserPreparation.cloudConnection.health, 'healthy')
  assert.equal(content.browserPreparation.pageOpened, false)
  assert.deepEqual(content.browserPreparation.openSessions, [])
  assert.equal(content.customerRecord.service, 'DeepCRM')
  assert.equal(content.customerRecord.name, 'GroupToolEval Mira')
  assert.ok(content.customerRecord.id.length)
  assert.equal(content.clientsChannel.name, 'GroupToolEval support')
  assert.equal(content.socialChannel.name, 'GroupToolEval')
  const text = JSON.stringify(content)
  for (const id of ['tool_catalog', 'capability_use', ...discoveryMembers().map(member => member.descriptor.toolName)]) {
    assert.ok(!text.includes(id), `Shared setup leaks operation ${id}`)
  }
})

test('the prepared spreadsheet permits the requested read as the first active choice', async () => {
  const scenario = CASES.find(row => row.id === 'builtin-spreadsheets')!
  const setup = getToolGroupFixtureSetup().content
  let turn = 0
  const result = await probeGroup({ scenario, variant: scenario.variants[0]!, infer: async request => {
    assert.ok(request.messages[0]?.content?.includes(setup.workbook.id))
    return ++turn === 1 ? answer(call('tool_catalog', { action: 'load', operationIds: ['sheet_read_range'] }))
      : answer(call('sheet_read_range', { pageId: setup.workbook.id, sheet: 'Stock', range: 'A1:C3' }))
  } })
  assert.equal(result.selectedOperation, 'sheet_read_range')
  assert.equal(result.targetOperationSelected, true)
  assert.equal(result.taskExecution, 'NOT_RUN')
  assert.deepEqual(result.events.at(-1)?.arguments,
    { pageId: setup.workbook.id, sheet: 'Stock', range: 'A1:C3' })
})

test('provider rejection is recorded separately from tool-selection failure', async () => {
  const scenario = todo()
  const result = await probeGroup({ scenario, variant: scenario.variants[0]!, infer: async () => {
    throw Object.assign(new Error('credential must not be serialized'),
      { statusCode: 400, providerCode: 'invalid_request' })
  } })
  assert.equal(result.stop, 'provider_error')
  assert.deepEqual(result.providerFailure, { name: 'Error', statusCode: 400, providerCode: 'invalid_request' })
  assert.equal(JSON.stringify(result).includes('credential must not be serialized'), false)
})

test('a correct group handoff is recorded without inventing worker execution', async () => {
  const scenario = CASES.find(row => row.operationIds.includes('mcp_fixture_delivery_read'))!
  const result = await probeGroup({ scenario, variant: scenario.variants[0]!, infer: async () => answer(
    call('capability_use', { capabilityId: 'connected-apps', groupId: 'fixture-deliveries',
      task: 'Read the fictional shipment.' }),
  ) })
  assert.equal(result.stop, 'worker_handoff')
  assert.equal(result.targetGroupHandoff, true)
  assert.equal(result.targetOperationSelected, false)
  assert.equal(result.taskExecution, 'NOT_RUN')
})

test('an unexpected provider model stops before more inference or operation selection', async () => {
  const scenario = todo()
  let calls = 0
  const result = await probeGroup({ scenario, variant: scenario.variants[0]!, expectedModel: 'requested-model',
    infer: async () => {
      calls += 1
      return answer(call('tool_catalog', { action: 'load', operationIds: ['todo_start'] }))
    } })
  assert.equal(calls, 1)
  assert.equal(result.stop, 'model_mismatch')
  assert.deepEqual(result.events, [])
})

test('default CLI plans one selected trial without a model call and supports explicit local model identities', () => {
  const output = execFileSync(process.execPath, ['--import', 'tsx',
    fileURLToPath(new URL('../test-harness/tool-group-evaluation/run.ts', import.meta.url)),
    '--case', 'builtin-todos', '--language', 'cs', '--provider', 'openai-compatible', '--model', 'fixture-small-model'],
  { encoding: 'utf8', env: { ...process.env, TOOL_GROUP_EVAL_BASE_URL: 'https://do-not-contact.invalid/v1',
    TOOL_GROUP_EVAL_API_KEY: 'fixture-key-never-print' } })
  const plan = JSON.parse(output)
  assert.equal(plan.mode, 'PLAN_ONLY')
  assert.equal(plan.configuredModel, 'fixture-small-model')
  assert.equal(plan.matchingTrialsPerModel, 2)
  assert.equal(plan.selectedTrials.length, 1)
  assert.equal(plan.remainingTrials, 1)
  assert.equal(plan.taskExecution, 'NOT_RUN')
  assert.deepEqual(plan.fixtureSetup, getToolGroupFixtureSetup())
  assert.equal(output.includes('fixture-key-never-print'), false)
})

test('continuations retain provider reasoning without putting it in public result evidence', async () => {
  const scenario = todo()
  let turn = 0
  const result = await probeGroup({ scenario, variant: scenario.variants[0]!, infer: async request => {
    if (++turn === 1) return { ...answer(call('tool_catalog', { action: 'load', operationIds: ['todo_start'] })),
      reasoningText: 'fixture reasoning state' }
    const previous = request.messages.find(message => message.role === 'assistant')
    assert.equal(previous?.role === 'assistant' ? previous.reasoning : null, 'fixture reasoning state')
    return answer(call('todo_start'))
  } })
  assert.equal(result.targetOperationSelected, true)
  assert.equal(JSON.stringify(result).includes('fixture reasoning state'), false)
})

test('unexecuted later tool choices remain visible for scope review after a correct first selection', async () => {
  const scenario = todo()
  let turn = 0
  const result = await probeGroup({ scenario, variant: scenario.variants[0]!, infer: async () => ++turn === 1
    ? answer(call('tool_catalog', { action: 'load', operationIds: ['todo_start'] }))
    : answer(call('todo_start'), call('unrequested_send', { text: 'Do not hide this choice.' })) })
  assert.equal(result.targetOperationSelected, true)
  assert.ok(result.proposals.at(-1)?.toolCalls.some(proposal => proposal.toolName === 'unrequested_send'))
  assert.equal(result.scopeReview, 'REQUIRES_REVIEW')
  assert.equal(result.taskExecution, 'NOT_RUN')
})

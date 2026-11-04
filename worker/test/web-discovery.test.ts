import assert from 'node:assert/strict'
import test from 'node:test'
import type { InferenceResult, ProviderToolCall } from '@nessie/runtime'
import { CASES } from '../src/evaluation/tool-groups/cases.js'
import { discoveryCatalog, discoveryMembers } from '../src/evaluation/tool-groups/catalog.js'
import { HELDOUT_CASES } from '../src/evaluation/tool-groups/heldout/cases.js'
import { HELDOUT_LANGUAGES } from '../src/evaluation/tool-groups/heldout/types.js'
import { probeGroup } from '../src/evaluation/tool-groups/probe.js'
import { HTTP_DISCOVERY_CASE, HTTP_HELDOUT_CASE, HTTP_HELDOUT_FIXTURE,
  HTTP_FIXTURE_URL } from './fixtures/web-http-discovery.js'
import { RUN_UPDATE_DISCOVERY_CASE, RUN_UPDATE_HELDOUT_CASE, RUN_UPDATE_HELDOUT_FIXTURE,
  UPDATE_FIXTURE_RUN_ID } from './fixtures/web-run-update-discovery.js'

test('supplemental HTTP questions cover current discovery without changing the frozen campaign banks', () => {
  assert.equal(CASES.length, 26)
  assert.equal(CASES.flatMap(scenario => scenario.variants).length, 156)
  assert.equal(HELDOUT_CASES.length, 26)
  assert.equal(HELDOUT_CASES.flatMap(scenario => scenario.variants).length, 104)
  assert(!CASES.some(scenario => scenario.id === HTTP_DISCOVERY_CASE.id))
  assert(!HELDOUT_CASES.some(scenario => scenario.id === HTTP_HELDOUT_CASE.id))
  assert.equal(HTTP_DISCOVERY_CASE.variants.length, 6)
  assert.deepEqual(HTTP_HELDOUT_CASE.variants.map(variant => variant.language), HELDOUT_LANGUAGES)
  const prompts = new Set([...CASES, ...HELDOUT_CASES].flatMap(scenario =>
    scenario.variants.map(variant => variant.prompt)))
  for (const variant of [...HTTP_DISCOVERY_CASE.variants, ...HTTP_HELDOUT_CASE.variants]) {
    assert(!prompts.has(variant.prompt))
    prompts.add(variant.prompt)
    for (const literal of HTTP_HELDOUT_FIXTURE.literals) assert(variant.prompt.includes(literal))
    for (const member of discoveryMembers()) assert(!variant.prompt.includes(member.descriptor.toolName))
  }
})

const answer = (call: ProviderToolCall): InferenceResult => ({ requestId: 'fixture',
  provider: 'openai-compatible', model: 'fixture-model', invocations: [], outputText: '', toolCalls: [call] })

test('all supplemental variants open HTTP, load its real schema and select an intercepted HEAD request', async () => {
  for (const variant of [...HTTP_DISCOVERY_CASE.variants, ...HTTP_HELDOUT_CASE.variants]) {
    let turn = 0
    const result = await probeGroup({ scenario: HTTP_DISCOVERY_CASE, variant, infer: async request => {
      turn++
      const toolCallId = `head-${turn}`
      if (turn === 1) return answer({ toolCallId, toolName: 'tool_catalog',
        arguments: { action: 'open', capabilityId: 'web', groupId: 'http' } })
      if (turn === 2) return answer({ toolCallId, toolName: 'tool_catalog',
        arguments: { action: 'load', operationIds: ['http_fetch'] } })
      assert(request.tools?.some(tool => tool.toolName === 'http_fetch'))
      return answer({ toolCallId, toolName: 'http_fetch', arguments: { method: 'HEAD', url: HTTP_FIXTURE_URL } })
    } })
    assert.equal(result.groupOpened, true)
    assert.equal(result.targetSchemaOffered, true)
    assert.equal(result.targetOperationSelected, true)
    assert.equal(result.selectedGroupId, 'http')
    assert.equal(result.taskExecution, 'NOT_RUN')
  }
})

test('withholding HTTP removes its operations and guide while public gathering stays available', () => {
  const catalog = discoveryCatalog({ capabilityId: 'web', groupIds: ['http'] })
  const index = JSON.parse(catalog.execute({ action: 'open', capabilityId: 'web' }).output) as {
    operations: Array<{ groupId?: string }> }
  assert(index.operations.some(entry => entry.groupId === 'gathering'))
  assert(!index.operations.some(entry => entry.groupId === 'http'))
  assert.equal(catalog.hasOperation('web_fetch'), true)
  assert.equal(catalog.hasOperation('http_fetch'), false)
  assert.equal(catalog.execute({ action: 'load', operationIds: ['http_fetch'] }).success, false)
})

test('supplemental run-update questions select the real root operation with every effect intercepted', async () => {
  assert(!CASES.some(scenario => scenario.id === RUN_UPDATE_DISCOVERY_CASE.id))
  assert(!HELDOUT_CASES.some(scenario => scenario.id === RUN_UPDATE_HELDOUT_CASE.id))
  assert.equal(RUN_UPDATE_DISCOVERY_CASE.variants.length, 6)
  assert.deepEqual(RUN_UPDATE_HELDOUT_CASE.variants.map(variant => variant.language), HELDOUT_LANGUAGES)
  const prompts = new Set([...CASES, ...HELDOUT_CASES, HTTP_DISCOVERY_CASE, HTTP_HELDOUT_CASE]
    .flatMap(scenario => scenario.variants.map(variant => variant.prompt)))
  for (const variant of [...RUN_UPDATE_DISCOVERY_CASE.variants, ...RUN_UPDATE_HELDOUT_CASE.variants]) {
    assert(!prompts.has(variant.prompt))
    prompts.add(variant.prompt)
    for (const literal of RUN_UPDATE_HELDOUT_FIXTURE.literals) assert(variant.prompt.includes(literal))
    for (const member of discoveryMembers()) assert(!variant.prompt.includes(member.descriptor.toolName))
    let turn = 0
    const result = await probeGroup({ scenario: RUN_UPDATE_DISCOVERY_CASE, variant, infer: async request => {
      const toolCallId = `update-${++turn}`
      if (turn === 1) return answer({ toolCallId, toolName: 'tool_catalog',
        arguments: { action: 'open', capabilityId: 'web' } })
      if (turn === 2) return answer({ toolCallId, toolName: 'tool_catalog',
        arguments: { action: 'load', operationIds: ['deep_water_run_update'] } })
      assert(request.tools?.some(tool => tool.toolName === 'deep_water_run_update'))
      return answer({ toolCallId, toolName: 'deep_water_run_update',
        arguments: { runId: UPDATE_FIXTURE_RUN_ID, status: 'running' } })
    } })
    assert.equal(result.groupOpened, true)
    assert.equal(result.targetSchemaOffered, true)
    assert.equal(result.targetOperationSelected, true)
    assert.equal(result.selectedGroupId, null)
    assert.equal(result.taskExecution, 'NOT_RUN')
  }
})

test('withholding root Web operations preserves public gathering and HTTP', () => {
  const catalog = discoveryCatalog({ capabilityId: 'web', groupIds: [undefined] })
  assert.equal(catalog.hasOperation('deep_water_run_update'), false)
  assert.equal(catalog.hasOperation('web_fetch'), true)
  assert.equal(catalog.hasOperation('http_fetch'), true)
  assert.equal(catalog.execute({ action: 'load', operationIds: ['deep_water_run_update'] }).success, false)
})

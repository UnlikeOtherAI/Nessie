import assert from 'node:assert/strict'
import test from 'node:test'
import type { InferenceResult, ProviderToolCall } from '@nessie/runtime'
import { CASES } from '../src/evaluation/tool-groups/cases.js'
import { discoveryMembers } from '../src/evaluation/tool-groups/catalog.js'
import { HELDOUT_CASES } from '../src/evaluation/tool-groups/heldout/cases.js'
import { HELDOUT_LANGUAGES } from '../src/evaluation/tool-groups/heldout/types.js'
import { probeGroup } from '../src/evaluation/tool-groups/probe.js'
import { GOOGLE_DRIVE_DISCOVERY_CASE, GOOGLE_DRIVE_HELDOUT_CASE,
  GOOGLE_DRIVE_HELDOUT_FIXTURE } from './fixtures/google-drive-discovery.js'

const answer = (call: ProviderToolCall): InferenceResult => ({
  requestId: 'fixture', provider: 'openai-compatible', model: 'fixture-model',
  invocations: [], outputText: '', toolCalls: [call],
})

test('Drive search questions open the Google Drive group and select search, with every effect intercepted', async () => {
  assert(!CASES.some(scenario => scenario.id === GOOGLE_DRIVE_DISCOVERY_CASE.id))
  assert(!HELDOUT_CASES.some(scenario => scenario.id === GOOGLE_DRIVE_HELDOUT_CASE.id))
  assert.equal(GOOGLE_DRIVE_DISCOVERY_CASE.variants.length, 6)
  assert.deepEqual(GOOGLE_DRIVE_HELDOUT_CASE.variants.map(variant => variant.language), HELDOUT_LANGUAGES)
  const prompts = new Set([...CASES, ...HELDOUT_CASES]
    .flatMap(scenario => scenario.variants.map(variant => variant.prompt)))
  for (const variant of GOOGLE_DRIVE_HELDOUT_CASE.variants) {
    for (const literal of GOOGLE_DRIVE_HELDOUT_FIXTURE.literals) assert(variant.prompt.includes(literal))
  }
  for (const variant of [...GOOGLE_DRIVE_DISCOVERY_CASE.variants, ...GOOGLE_DRIVE_HELDOUT_CASE.variants]) {
    assert(!prompts.has(variant.prompt))
    prompts.add(variant.prompt)
    for (const member of discoveryMembers()) assert(!variant.prompt.includes(member.descriptor.toolName))
    let turn = 0
    const result = await probeGroup({ scenario: GOOGLE_DRIVE_DISCOVERY_CASE, variant, infer: async request => {
      const toolCallId = `drive-${++turn}`
      if (turn === 1) return answer({ toolCallId, toolName: 'tool_catalog',
        arguments: { action: 'open', capabilityId: 'google-drive' } })
      if (turn === 2) return answer({ toolCallId, toolName: 'tool_catalog',
        arguments: { action: 'load', operationIds: ['google_drive_search'] } })
      assert(request.tools?.some(tool => tool.toolName === 'google_drive_search'))
      return answer({ toolCallId, toolName: 'google_drive_search', arguments: { text: 'Q3 board pack' } })
    } })
    assert.equal(result.groupOpened, true)
    assert.equal(result.targetSchemaOffered, true)
    assert.equal(result.targetOperationSelected, true)
    assert.equal(result.taskExecution, 'NOT_RUN')
  }
})

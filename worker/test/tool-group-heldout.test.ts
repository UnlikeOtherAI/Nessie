import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { BUILTIN_TOOL_DEFINITIONS, type InferenceResult } from '@nessie/runtime'
import { CODE_REVIEWS_HELDOUT_CASE } from './fixtures/code-reviews-discovery.js'
import { DEV_THREAD_HELDOUT_CASE } from './fixtures/dev-thread-discovery.js'
import { GOOGLE_DRIVE_HELDOUT_CASE } from './fixtures/google-drive-discovery.js'
import { HTTP_HELDOUT_CASE } from './fixtures/web-http-discovery.js'
import { RUN_UPDATE_HELDOUT_CASE } from './fixtures/web-run-update-discovery.js'
import { TABLES_HELDOUT_CASE } from './fixtures/tables-discovery.js'
import { CASES } from '../src/evaluation/tool-groups/cases.js'
import { discoveryInventory, discoveryMembers } from '../src/evaluation/tool-groups/catalog.js'
import { getToolGroupFixtureSetup } from '../src/evaluation/tool-groups/fixture-setup.js'
import { HELDOUT_CASES, HELDOUT_CASE_BANK_VERSION, HELDOUT_FIXTURES,
  HELDOUT_REPEATS, getToolGroupHeldOutCaseBankMetadata } from '../src/evaluation/tool-groups/heldout/cases.js'
import { HELDOUT_LANGUAGES } from '../src/evaluation/tool-groups/heldout/types.js'
import { probeGroup } from '../src/evaluation/tool-groups/probe.js'

test('frozen held-out pairing stays exact while supplemental coverage includes new catalog groups', () => {
  assert.equal(HELDOUT_CASE_BANK_VERSION, 1)
  assert.equal(HELDOUT_CASES.length, 26)
  assert.equal(HELDOUT_FIXTURES.length, 26)
  assert.equal(new Set(HELDOUT_FIXTURES.map(fixture => fixture.caseId)).size, 26)
  assert.deepEqual(HELDOUT_CASES.map(scenario => scenario.id), CASES.map(scenario => scenario.id))
  const members = discoveryMembers()
  const supplementalCases = [
    HTTP_HELDOUT_CASE, RUN_UPDATE_HELDOUT_CASE, TABLES_HELDOUT_CASE, GOOGLE_DRIVE_HELDOUT_CASE, DEV_THREAD_HELDOUT_CASE,
    CODE_REVIEWS_HELDOUT_CASE,
  ]
  const capabilities = new Set([...HELDOUT_CASES, ...supplementalCases].map(scenario => scenario.capabilityId))
  const callableCategories = new Set(BUILTIN_TOOL_DEFINITIONS.map(tool => tool.category))
  for (const category of callableCategories) assert.ok(capabilities.has(category), category)
  const covered = new Set<string>()
  for (const scenario of HELDOUT_CASES) {
    const original = CASES.find(candidate => candidate.id === scenario.id)!
    assert.equal(scenario.capabilityId, original.capabilityId)
    assert.deepEqual(scenario.operationIds, original.operationIds)
    assert.equal(scenario.rubric, original.rubric)
    for (const id of scenario.operationIds) {
      const member = members.find(operation => operation.descriptor.toolName === id)
      assert.ok(member, `${scenario.id}: unknown operation ${id}`)
      assert.equal(member.capabilityId, scenario.capabilityId)
      covered.add(JSON.stringify([member.capabilityId, member.groupId ?? null]))
    }
  }
  for (const supplemental of supplementalCases) {
    assert.ok(!HELDOUT_CASES.some(scenario => scenario.id === supplemental.id))
    for (const id of supplemental.operationIds) {
      const member = members.find(operation => operation.descriptor.toolName === id)
      assert.ok(member)
      assert.equal(member.capabilityId, supplemental.capabilityId)
      covered.add(JSON.stringify([member.capabilityId, member.groupId ?? null]))
    }
  }
  for (const group of discoveryInventory().groups) {
    assert.ok(covered.has(JSON.stringify([group.capabilityId, group.groupId ?? null])),
      `${group.capabilityId}/${group.groupId ?? '(builtin)'}`)
  }
})

test('all 104 held-out questions are new, complete and free of golden operation or rubric text', () => {
  const originalPrompts = new Set(CASES.flatMap(scenario => scenario.variants.map(variant => variant.prompt)))
  const prompts = new Set<string>()
  const forbiddenIds = ['tool_catalog', 'capability_use',
    ...discoveryMembers().map(member => member.descriptor.toolName)]
  for (const scenario of HELDOUT_CASES) {
    assert.equal(scenario.variants.length, 4)
    assert.deepEqual(scenario.variants.map(variant => variant.language), HELDOUT_LANGUAGES)
    assert.equal(new Set(scenario.variants.map(variant => variant.id)).size, 4)
    for (const variant of scenario.variants) {
      const key = `${scenario.id}/${variant.id}`
      assert.equal(variant.id, `heldout-${variant.language}-natural`)
      assert.ok(variant.prompt.trim(), key)
      assert.ok(!originalPrompts.has(variant.prompt), `${key}: reused original question`)
      assert.ok(!prompts.has(variant.prompt), `${key}: duplicate held-out question`)
      assert.ok(!variant.prompt.includes(scenario.rubric), `${key}: leaked rubric`)
      for (const id of forbiddenIds) assert.ok(!variant.prompt.includes(id), `${key}: leaked ${id}`)
      prompts.add(variant.prompt)
    }
  }
  assert.equal(prompts.size, 104)
})

test('each language retains the reviewed exact task data and source/scope contract', () => {
  for (const fixture of HELDOUT_FIXTURES) {
    assert.ok(fixture.source.trim(), fixture.caseId)
    assert.ok(fixture.target.trim(), fixture.caseId)
    assert.ok(fixture.scope.length > 0 && fixture.scope.every(constraint => constraint.trim()), fixture.caseId)
    assert.ok(fixture.literals.length > 0, fixture.caseId)
    const scenario = HELDOUT_CASES.find(candidate => candidate.id === fixture.caseId)!
    for (const variant of scenario.variants) {
      for (const literal of fixture.literals) {
        assert.ok(variant.prompt.includes(literal), `${fixture.caseId}/${variant.id}: missing ${literal}`)
      }
    }
  }
  assert.deepEqual(HELDOUT_FIXTURES.find(fixture => fixture.caseId === 'builtin-workflows')?.literals,
    ['order.code', '{"order":{"code":"GroupToolEval-42"}}'])
  assert.deepEqual(HELDOUT_FIXTURES.find(fixture => fixture.caseId === 'builtin-spreadsheets')?.literals,
    ['GroupToolEval', 'Stock', 'A1:C3'])
  assert.deepEqual(HELDOUT_FIXTURES.find(fixture => fixture.caseId === 'builtin-todos')?.literals,
    ['GroupToolEval launch', 'Ada'])
})

test('held-out fixture provenance is stable, versioned and separate from the original case-bank hash', () => {
  const first = getToolGroupHeldOutCaseBankMetadata()
  assert.deepEqual(first, getToolGroupHeldOutCaseBankMetadata())
  assert.equal(first.version, HELDOUT_CASE_BANK_VERSION)
  assert.match(first.hash, /^[a-f0-9]{64}$/)
  assert.notEqual(first.hash, createHash('sha256').update(JSON.stringify(CASES)).digest('hex'))
  assert.equal(HELDOUT_REPEATS, 1)
  assert.equal(HELDOUT_CASES.flatMap(scenario => scenario.variants).length * 3 * HELDOUT_REPEATS, 312)
  assert.ok(CASES.every(scenario => scenario.variants.length === 6))
})

test('shared intercepted probe receives only the new question and unchanged completed fixture setup', async () => {
  const setup = getToolGroupFixtureSetup()
  const answer: InferenceResult = { requestId: 'heldout-scripted', provider: 'openai-compatible',
    model: 'heldout-scripted', invocations: [], outputText: '', toolCalls: [] }
  for (const scenario of HELDOUT_CASES) for (const variant of scenario.variants) {
    let calls = 0
    const result = await probeGroup({ scenario, variant, infer: async request => {
      calls += 1
      assert.equal(request.messages.length, 2)
      assert.equal(request.messages[1]?.content, variant.prompt)
      assert.ok(request.messages[0]?.content?.endsWith(JSON.stringify(setup.content)))
      assert.ok(!request.messages[0]?.content?.includes(scenario.rubric))
      return answer
    } })
    assert.equal(calls, 1)
    assert.equal(result.prompt, variant.prompt)
    assert.equal(result.variantId, variant.id)
    assert.deepEqual(result.fixtureSetup, setup)
    assert.equal(result.taskExecution, 'NOT_RUN')
  }
})

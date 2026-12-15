import assert from 'node:assert/strict'
import test from 'node:test'
import type { InferenceResult } from '@nessie/runtime'
import { CASES } from '../src/evaluation/tool-groups/cases.js'
import { discoveryInventory } from '../src/evaluation/tool-groups/catalog.js'
import { fingerprintToolGroupFixtureSetup,
  getToolGroupFixtureSetup } from '../src/evaluation/tool-groups/fixture-setup.js'
import { HELDOUT_CASES,
  getToolGroupHeldOutCaseBankMetadata } from '../src/evaluation/tool-groups/heldout/cases.js'
import { getToolGroupEvaluationManifest, TOOL_GROUP_EVALUATION_SETTINGS,
  TOOL_GROUP_MODEL_PRESETS, toolGroupEvaluationBankHash,
  type ToolGroupTrialSelector } from '../src/evaluation/tool-groups/manifest.js'
import { createToolGroupEvaluationSuite,
  type ToolGroupEvaluationSuiteInput } from '../src/evaluation/tool-groups/suite.js'

// Scripted contract metadata only; production composition supplies the independently frozen scoring rubric.
const rubric = { version: 'scripted-contract-rubric-v1', hash: 'a'.repeat(64) }
const executionId = '00000000-0000-4000-8000-000000000020'
const definition = (heldout: boolean): ToolGroupEvaluationSuiteInput => ({
  suiteId: heldout ? 'heldout-v1' : 'core-v1', version: 1,
  cases: heldout ? HELDOUT_CASES : CASES, fixtureSetup: getToolGroupFixtureSetup(),
  settings: { ...TOOL_GROUP_EVALUATION_SETTINGS, repeats: heldout ? 1 : 2 }, rubric,
  ...(heldout ? { caseBankMetadata: getToolGroupHeldOutCaseBankMetadata() } : {}),
})
const answer = (selector: ToolGroupTrialSelector): InferenceResult => ({
  requestId: 'suite-scripted', provider: TOOL_GROUP_MODEL_PRESETS[selector.modelPreset].provider,
  model: TOOL_GROUP_MODEL_PRESETS[selector.modelPreset].modelName,
  invocations: [], outputText: '', toolCalls: [],
})

test('shared factory retains the complete legacy core manifest and original hash serialization', () => {
  const suite = createToolGroupEvaluationSuite(definition(false))
  const legacy = getToolGroupEvaluationManifest()
  assert.deepEqual(suite.getManifest(), legacy)
  assert.equal(suite.manifest.bankHash, toolGroupEvaluationBankHash(legacy))
  assert.equal(suite.manifest.trials.length, 936)
  assert.equal(suite.manifest.settings.repeats, 2)
  assert.equal(suite.manifest.caseBankHash, legacy.caseBankHash)
  assert.deepEqual(suite.select(), legacy.trials.map(({ bankHash, caseId, variantId, modelPreset, repeat, trialId }) =>
    ({ bankHash, caseId, variantId, modelPreset, repeat, trialId })))
})

test('the API suite manifest is the strict projection with frozen rubric identity', () => {
  const suite = createToolGroupEvaluationSuite(definition(true))
  assert.deepEqual(Object.keys(suite.manifest).sort(), ['suiteId', 'bankHash', 'caseBankHash', 'catalogueHash',
    'rubricVersion', 'rubricHash', 'protocol', 'settings', 'models', 'trials'].sort())
  assert.equal(suite.manifest.rubricVersion, rubric.version)
  assert.equal(suite.manifest.rubricHash, rubric.hash)
  for (const trial of suite.manifest.trials) {
    assert.deepEqual(Object.keys(trial).sort(),
      ['bankHash', 'caseId', 'variantId', 'modelPreset', 'repeat', 'trialId'].sort())
  }
  assert.equal(Object.hasOwn(suite.manifest, 'fixtureSetup'), false)
  assert.equal(Object.hasOwn(suite.manifest, 'cases'), false)
})

test('held-out bank has 312 distinct stable selectors with exact routes and the current catalog hash', () => {
  const core = createToolGroupEvaluationSuite(definition(false))
  const suite = createToolGroupEvaluationSuite(definition(true))
  const second = createToolGroupEvaluationSuite(definition(true))
  assert.deepEqual(suite.manifest, second.manifest)
  assert.equal(suite.manifest.suiteId, 'heldout-v1')
  assert.equal(suite.manifest.trials.length, 312)
  assert.equal(new Set(suite.manifest.trials.map(trial => trial.trialId)).size, 312)
  assert.equal(suite.manifest.settings.repeats, 1)
  assert.ok(suite.manifest.trials.every(trial => trial.repeat === 1))
  assert.deepEqual(suite.manifest.models, TOOL_GROUP_MODEL_PRESETS)
  assert.equal(suite.manifest.catalogueHash, discoveryInventory().fingerprint)
  assert.equal(suite.manifest.catalogueHash, core.manifest.catalogueHash)
  assert.notEqual(suite.manifest.bankHash, core.manifest.bankHash)
  assert.notEqual(suite.manifest.caseBankHash, core.manifest.caseBankHash)
  const coreIds = new Set(core.manifest.trials.map(trial => trial.trialId))
  for (const selected of suite.manifest.trials) {
    assert.equal(coreIds.has(selected.trialId), false)
    assert.equal(suite.validate(selected).profile.modelName, TOOL_GROUP_MODEL_PRESETS[selected.modelPreset].modelName)
  }
  for (const modelPreset of Object.keys(TOOL_GROUP_MODEL_PRESETS)) {
    assert.equal(suite.manifest.trials.filter(trial => trial.modelPreset === modelPreset).length, 104)
  }
  for (const language of ['en', 'cs', 'es', 'de']) assert.equal(suite.select({ language }).length, 78)
  const partitions = Array.from({ length: 20 }, (_, index) => suite.select({ partition: { index, count: 20 } }))
  assert.equal(partitions.flat().length, 312)
  assert.equal(new Set(partitions.flat().map(selected => selected.trialId)).size, 312)
  assert.deepEqual(partitions.flat().map(selected => selected.trialId).sort(),
    suite.manifest.trials.map(selected => selected.trialId).sort())
})

test('cross-suite and mismatched selectors are rejected before journal or inference calls', async () => {
  const core = createToolGroupEvaluationSuite(definition(false))
  const heldout = createToolGroupEvaluationSuite(definition(true))
  let activity = 0
  const untouched = async () => { activity += 1 }
  for (const [suite, other] of [[core, heldout], [heldout, core]]) {
    const foreign = other!.manifest.trials[0]!
    const local = suite!.manifest.trials[0]!
    for (const selected of [foreign, { ...foreign, bankHash: local.bankHash },
      { ...local, trialId: foreign.trialId }, { ...local, variantId: foreign.variantId },
      { ...local, prompt: 'arbitrary input' }]) {
      assert.throws(() => suite!.validate(selected))
      await assert.rejects(suite!.evaluate({ selector: selected, executionId, recordEvent: untouched,
        infer: async () => { activity += 1; return answer(selected) } }))
    }
  }
  const selected = heldout.manifest.trials[0]!
  assert.throws(() => heldout.validate({ ...selected, repeat: 2 }))
  assert.equal(activity, 0)
})

test('bank identity binds actual questions, settings, setup and held-out provenance', () => {
  const original = definition(true)
  const suite = createToolGroupEvaluationSuite(original)
  const changedCases = original.cases.map((scenario, index) => index ? scenario : { ...scenario,
    variants: scenario.variants.map((variant, variantIndex) => variantIndex ? variant :
      { ...variant, prompt: `${variant.prompt} Please.` }) })
  const changedSetup = getToolGroupFixtureSetup()
  changedSetup.content.workbook.id = 'b2de51f8-4a44-4c54-8877-99c4fa269020'
  changedSetup.hash = fingerprintToolGroupFixtureSetup(changedSetup)
  const changes: ToolGroupEvaluationSuiteInput[] = [
    { ...original, cases: changedCases }, { ...original, fixtureSetup: changedSetup },
    { ...original, settings: { ...original.settings, repeats: 2 } }, { ...original, version: 2 },
    { ...original, caseBankMetadata: { version: 2, hash: original.caseBankMetadata!.hash } },
    { ...original, caseBankMetadata: { version: 1, hash: 'b'.repeat(64) } },
  ]
  for (const changed of changes) {
    const next = createToolGroupEvaluationSuite(changed)
    assert.notEqual(next.manifest.bankHash, suite.manifest.bankHash)
    assert.notEqual(next.manifest.trials[0]!.trialId, suite.manifest.trials[0]!.trialId)
    assert.throws(() => next.validate(suite.manifest.trials[0]!))
  }
  // Metadata can add provenance; it cannot replace a hash of the actual case content.
  assert.notEqual(createToolGroupEvaluationSuite({ ...original, cases: changedCases }).manifest.caseBankHash,
    suite.manifest.caseBankHash)
})

test('the shared evaluator supplies held-out prompts, chosen setup, settings and exact models', async () => {
  const input = definition(true)
  input.fixtureSetup.content.workbook.id = 'b2de51f8-4a44-4c54-8877-99c4fa269020'
  input.fixtureSetup.hash = fingerprintToolGroupFixtureSetup(input.fixtureSetup)
  const suite = createToolGroupEvaluationSuite(input)
  const expectedSetup = structuredClone(input.fixtureSetup)
  // Mutating caller-owned input and the public manifest cannot mutate the evaluator's compiled state.
  input.fixtureSetup.content.workbook.id = 'caller-mutated'
  suite.manifest.settings.repeats = 2
  suite.manifest.trials[0]!.bankHash = 'caller-mutated'
  for (const modelPreset of Object.keys(TOOL_GROUP_MODEL_PRESETS) as Array<keyof typeof TOOL_GROUP_MODEL_PRESETS>) {
    const selected = suite.select({ modelPreset, caseId: 'builtin-todos' })[0]!
    const variant = HELDOUT_CASES.find(scenario => scenario.id === selected.caseId)!.variants
      .find(candidate => candidate.id === selected.variantId)!
    const events: string[] = []
    const evaluated = await suite.evaluate({ selector: selected, executionId,
      recordEvent: async event => { events.push(event.type) }, infer: async request => {
        assert.equal(events.at(-1), 'inference_started')
        assert.equal(request.messages[1]?.content, variant.prompt)
        assert.ok(request.messages[0]?.content?.endsWith(JSON.stringify(expectedSetup.content)))
        assert.equal(request.maxOutputTokens, 2048)
        assert.equal(request.reasoningEffort, 'medium')
        return answer(selected)
      } })
    assert.deepEqual(events, ['inference_started', 'inference_finished'])
    assert.deepEqual(evaluated.fixtureSetup, expectedSetup)
    assert.equal(evaluated.requestedSettings.repeats, 1)
    assert.equal(evaluated.configuredService, TOOL_GROUP_MODEL_PRESETS[modelPreset].serviceId)
    assert.equal(evaluated.configuredModel, TOOL_GROUP_MODEL_PRESETS[modelPreset].modelName)
    assert.equal(evaluated.caseBankHash, suite.getManifest().caseBankHash)
    assert.equal(evaluated.fullWorkerLoop, 'NOT_RUN')
    assert.equal(evaluated.realHandlerExecution, 'NOT_RUN')
  }
})

test('held-out evaluation retains the eight-call finite bound without changing the one-repeat plan', async () => {
  const suite = createToolGroupEvaluationSuite(definition(true))
  const selected = suite.manifest.trials[0]!
  let calls = 0
  let tokens = 0
  const evaluated = await suite.evaluate({ selector: selected, executionId, recordEvent: async () => {},
    infer: async request => {
      calls += 1
      tokens += request.maxOutputTokens ?? 0
      return { ...answer(selected), toolCalls: [{ toolCallId: `catalog-${calls}`, toolName: 'tool_catalog',
        arguments: { action: 'search', query: 'scripted catalog continuation without choosing an operation' } }] }
    } })
  assert.equal(calls, 8)
  assert.equal(tokens, 16_384)
  assert.equal(evaluated.stop, 'turn_limit')
  assert.equal(evaluated.requestedSettings.repeats, 1)
  assert.equal(suite.manifest.trials.length, 312)
})

test('invalid compiled definitions fail before a suite can be admitted', () => {
  const original = definition(true)
  const invalid: ToolGroupEvaluationSuiteInput[] = [
    { ...original, version: 0 }, { ...original, cases: [] },
    { ...original, cases: [original.cases[0]!, original.cases[0]!] },
    { ...original, fixtureSetup: { ...original.fixtureSetup, hash: '0'.repeat(64) } },
    { ...original, rubric: { version: '', hash: rubric.hash } },
    { ...original, rubric: { version: rubric.version, hash: 'not-a-hash' } },
    { ...original, caseBankMetadata: { version: 0, hash: 'b'.repeat(64) } },
  ]
  for (const input of invalid) assert.throws(() => createToolGroupEvaluationSuite(input))
})

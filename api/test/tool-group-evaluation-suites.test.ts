import assert from 'node:assert/strict'
import test from 'node:test'
import { ToolGroupEvaluationSuiteSchema } from '@nessie/schemas'
import { getToolGroupEvaluationManifest, getToolGroupRubricMetadata } from '@nessie/worker/tool-groups'
import { getCompiledToolGroupEvaluationSuites } from '../src/services/tool-group-evaluation-compiled-suites.js'
import { listToolGroupEvaluationSuites } from '../src/services/tool-group-evaluation-campaigns.js'
import { evaluationFixture } from './tool-group-evaluation-fixture.js'

test('server composition exposes strict core and held-out suites with the actual versioned rubric', () => {
  const suites = getCompiledToolGroupEvaluationSuites()
  const rubric = getToolGroupRubricMetadata()
  assert.deepEqual(suites.map(suite => [suite.manifest.suiteId, suite.manifest.trials.length]),
    [['core-v1', 936], ['heldout-v1', 312]])
  const core = suites[0]!, heldout = suites[1]!
  assert.equal(core.manifest.bankHash, getToolGroupEvaluationManifest().bankHash)
  assert.notEqual(core.manifest.bankHash, heldout.manifest.bankHash)
  assert.notEqual(core.manifest.caseBankHash, heldout.manifest.caseBankHash)
  assert.equal(core.manifest.catalogueHash, heldout.manifest.catalogueHash)
  const all = suites.flatMap(suite => suite.manifest.trials)
  assert.equal(new Set(all.map(trial => trial.trialId)).size, 1248)
  for (const suite of suites) {
    assert.deepEqual(ToolGroupEvaluationSuiteSchema.parse(suite.manifest), suite.manifest)
    assert.equal(suite.manifest.rubricVersion, rubric.version)
    assert.equal(suite.manifest.rubricHash, rubric.hash)
    assert.equal(Object.hasOwn(suite.manifest, 'fixtureSetup'), false)
    assert.equal(Object.hasOwn(suite.manifest, 'cases'), false)
    for (const trial of suite.manifest.trials) assert.equal(suite.validate(trial).trialId, trial.trialId)
    for (const extra of [{ prompt: 'caller text' }, { fixtureSetup: {} }, { rubric: { version: 'caller' } }]) {
      assert.equal(ToolGroupEvaluationSuiteSchema.safeParse({ ...suite.manifest, ...extra }).success, false)
    }
  }
  assert.ok(heldout.manifest.trials.every(trial => trial.repeat === 1))
  assert.throws(() => core.validate(heldout.manifest.trials[0]!))
  assert.throws(() => heldout.validate(core.manifest.trials[0]!))
})

test('suite readback needs current authority and compiled definitions without adding spending readiness', async () => {
  const f = evaluationFixture()
  f.deps.suites = getCompiledToolGroupEvaluationSuites
  f.deps.assertCampaignSpendReady = undefined
  f.deps.sourceRevision = null
  f.deps.ledgerIdentity = null
  f.deps.budget = async () => { throw new Error('Listing suites cannot ask for paid admission') }
  const suites = await listToolGroupEvaluationSuites(f.deps, f.actor)
  assert.deepEqual(suites, getCompiledToolGroupEvaluationSuites().map(suite => suite.manifest))
  assert.equal(f.calls.length, 0)
  assert.equal(f.campaigns.length, 0)
  assert.equal(f.rows.length, 0)
  f.unavailable()
  await assert.rejects(listToolGroupEvaluationSuites(f.deps, f.actor), { code: 'EVALUATION_AUTHORITY_UNAVAILABLE' })
})

test('mutating a returned manifest cannot alter later compiled definitions', () => {
  const first = getCompiledToolGroupEvaluationSuites()
  const expected = structuredClone(first.map(suite => suite.manifest))
  first[0]!.manifest.trials[0]!.bankHash = '0'.repeat(64)
  first[1]!.manifest.rubricHash = '0'.repeat(64)
  assert.deepEqual(getCompiledToolGroupEvaluationSuites().map(suite => suite.manifest), expected)
})

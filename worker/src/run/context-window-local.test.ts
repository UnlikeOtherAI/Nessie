import assert from 'node:assert/strict'
import test from 'node:test'
import { buildContextPlan, createCompactionGovernor } from './context-window.js'

test('an executor window drives compaction independently of an unknown model name and reserves its output', () => {
  const plan = buildContextPlan({
    model: 'custom-local-model', contextWindowTokens: 262144, outputReserveTokens: 8192, toolSchemaTokens: 2048,
  })
  const available = Math.floor(262144 * 0.85) - 8192 - 2048
  assert.equal(plan.availableTokens, available)
  const governor = createCompactionGovernor(plan)
  assert.equal(governor.shouldAttempt({ iteration: 1, transcriptTokens: plan.triggerTokens - 1 }), false)
  assert.equal(governor.shouldAttempt({ iteration: 1, transcriptTokens: plan.triggerTokens + 1 }), true)
  const small = buildContextPlan({
    model: 'same-custom-model', contextWindowTokens: 8192, outputReserveTokens: 1024, toolSchemaTokens: 2048,
  })
  assert.ok(small.triggerTokens < plan.triggerTokens)
})

test('a generous output ceiling cannot consume the transcript floor of another model window', () => {
  const plan = buildContextPlan({
    model: 'local', contextWindowTokens: 32000, outputReserveTokens: 16000, toolSchemaTokens: 50000,
  })
  assert.ok(plan.availableTokens > 0)
  assert.ok(plan.availableTokens + 16000 < 32000)
})

test('long runs can compact beyond six attempts while adjacent iterations stay paced', () => {
  const plan = buildContextPlan({ model: 'local', contextWindowTokens: 8192, toolSchemaTokens: 0 })
  const governor = createCompactionGovernor(plan)
  for (let iteration = 1; iteration <= 21; iteration += 2) {
    const transcriptTokens = plan.triggerTokens + 1
    assert.equal(governor.shouldAttempt({ iteration, transcriptTokens }), true)
    governor.recordAttempt(iteration)
    assert.equal(governor.shouldAttempt({ iteration: iteration + 1, transcriptTokens }), false)
  }
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { buildContextPlan, createCompactionGovernor, inputCapacityTokens } from './context-window.js'
import { saveNoticeTokens } from './context-pressure.js'

test('an executor window drives the save line independently of an unknown model name and reserves its output', () => {
  const plan = buildContextPlan({
    model: 'custom-local-model', contextWindowTokens: 262144, outputReserveTokens: 8192, toolSchemaTokens: 2048,
  })
  const available = Math.floor(262144 * 0.85) - 8192 - 2048
  assert.equal(plan.availableTokens, available)
  assert.equal(plan.windowTokens, 262144)
  // A local lane's reported output counts toward the answer room up to 8,000.
  assert.equal(plan.answerReserveTokens, 8_000)
  assert.equal(saveNoticeTokens(plan), Math.floor(262144 * 0.9))
  assert.equal(inputCapacityTokens(plan), 262144 - 8_000)
  const small = buildContextPlan({
    model: 'same-custom-model', contextWindowTokens: 8192, outputReserveTokens: 1024, toolSchemaTokens: 2048,
  })
  assert.equal(small.answerReserveTokens, 1024)
  assert.ok(saveNoticeTokens(small) < saveNoticeTokens(plan))
})

test('a hosted run keeps a fixed answer room, since it reports no output limit', () => {
  const plan = buildContextPlan({ model: 'gpt-6.1-sol', toolSchemaTokens: 30_000 })
  assert.equal(plan.answerReserveTokens, 4_000)
  assert.equal(inputCapacityTokens(plan), 1_046_000)
})

test('a generous output ceiling cannot consume the transcript floor of another model window', () => {
  const plan = buildContextPlan({
    model: 'local', contextWindowTokens: 32000, outputReserveTokens: 16000, toolSchemaTokens: 50000,
  })
  assert.ok(plan.availableTokens > 0)
  assert.ok(plan.availableTokens + 16000 < 32000)
})

test('long runs can condense any number of times while adjacent iterations stay paced', () => {
  const governor = createCompactionGovernor()
  for (let iteration = 1; iteration <= 21; iteration += 2) {
    assert.equal(governor.cooledDown(iteration), true)
    governor.recordAttempt(iteration)
    assert.equal(governor.cooledDown(iteration + 1), false)
  }
})

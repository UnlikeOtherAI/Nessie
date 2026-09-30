import assert from 'node:assert/strict'
import test from 'node:test'
import { buildContextPlan } from '../src/run/context-window.js'
import { resolveOutputAdmission } from '../src/run/output-admission.js'

test('whole learned units reserve context and cannot hide from the remaining run envelope', () => {
  const baseline = buildContextPlan({ model: null, toolSchemaTokens: 100 })
  const withGuidance = buildContextPlan({ model: null, toolSchemaTokens: 100, additionalInputTokens: 4_000 })
  assert.equal(baseline.availableTokens - withGuidance.availableTokens, 4_000)
  const admission = resolveOutputAdmission({ contextPlan: withGuidance, effectiveTokensUsed: 0,
    maxRunTokens: 2_000, maxOutputTokens: 1_000,
    messages: [{ role: 'user', content: 'Continue the browser task.' }],
    toolSchemaTokens: 100, additionalInputTokens: 4_000 })
  assert.ok(admission.projectedInputTokens > 4_100)
  assert.equal(admission.requestedOutputTokens, 0)
  assert.equal(admission.requiresCompaction, false, 'compaction cannot recover a fixed unit larger than the allowance')
})

import assert from 'node:assert/strict'
import test from 'node:test'

import { buildContextPlan } from '@deep/agent'
import type { ProviderMessage } from '@nessie/runtime'

import { estimateMessagesTokens } from './context-management.js'
import { resolveOutputAdmission } from './output-admission.js'

/**
 * Output admission over the three budgets
 * (docs/plans/2026-09-29-prepared-runs/prompt-layout.md → "The window"): the
 * answer's room is the reserve R plus what the transcript left of A, and R is
 * counted once — the plan took it out of the window before A was cut, so the
 * admission never subtracts it again.
 */

const turn = (chars: number): ProviderMessage => ({ content: 'x'.repeat(chars), role: 'user' })

test('the reserve is spendable by the answer on top of what the transcript left', () => {
  // W 100k: U 85,000 · R 8,000 · I 77,000 · A 67,000.
  const plan = buildContextPlan({ model: null, toolSchemaTokens: 10_000 })
  assert.equal(plan.outputReserveTokens, 8_000)
  assert.equal(plan.availableTokens, 67_000)
  const messages = [turn(4 * 60_000)]
  const transcript = estimateMessagesTokens(messages)
  const admission = resolveOutputAdmission({
    contextPlan: plan, effectiveTokensUsed: 0, maxOutputTokens: 20_000, messages, toolSchemaTokens: 10_000,
  })
  // R + (A − transcript), not (A − transcript) alone and not (A − R − transcript).
  assert.equal(admission.requestedOutputTokens, 8_000 + (67_000 - transcript))
  assert.equal(admission.requiresCompaction, true, 'the answer wants more than the room left')
  assert.equal(admission.projectedInputTokens, transcript + 10_000)
})

test('a transcript at the whole of A still leaves exactly the reserve for the answer', () => {
  const plan = buildContextPlan({ model: null, toolSchemaTokens: 10_000 })
  const messages = [turn(4 * plan.availableTokens)]
  const admission = resolveOutputAdmission({
    contextPlan: plan, effectiveTokensUsed: 0, maxOutputTokens: 4_000, messages, toolSchemaTokens: 10_000,
  })
  assert.equal(admission.requestedOutputTokens, 4_000)
  assert.equal(admission.requiresCompaction, false, 'the reserve alone holds the answer')
})

test('a plan of thresholds alone reserves nothing, as a pinned plan did before', () => {
  const messages = [turn(4 * 400)]
  const transcript = estimateMessagesTokens(messages)
  const admission = resolveOutputAdmission({
    contextPlan: { availableTokens: 1_000, targetTokens: 500, triggerTokens: 750 },
    effectiveTokensUsed: 0, maxOutputTokens: 900, messages, toolSchemaTokens: 0,
  })
  assert.equal(admission.requestedOutputTokens, 1_000 - transcript)
  assert.equal(admission.requiresCompaction, true)
})

test('the calibration ratio scales the estimate the admission measures', () => {
  const plan = buildContextPlan({ model: null, toolSchemaTokens: 0 })
  const messages = [turn(4 * 10_000)]
  const transcript = estimateMessagesTokens(messages)
  const plain = resolveOutputAdmission({
    contextPlan: plan, effectiveTokensUsed: 0, maxOutputTokens: 1_000, messages, toolSchemaTokens: 0,
  })
  const scaled = resolveOutputAdmission({
    contextPlan: plan, effectiveTokensUsed: 0, maxOutputTokens: 1_000, messages, tokenRatio: 1.5, toolSchemaTokens: 0,
  })
  assert.equal(plain.projectedInputTokens, transcript)
  assert.equal(scaled.projectedInputTokens, Math.round(transcript * 1.5))
})

test('a run envelope that leaves no output is recovered by compacting to half of what is left after schemas', () => {
  const plan = buildContextPlan({ model: null, toolSchemaTokens: 1_000 })
  const admission = resolveOutputAdmission({
    contextPlan: plan, effectiveTokensUsed: 4_000, maxOutputTokens: 500, maxRunTokens: 9_000,
    messages: [turn(4 * 4_000)], toolSchemaTokens: 1_000,
  })
  assert.equal(admission.requestedOutputTokens, 0)
  assert.equal(admission.requiresCompaction, true)
  assert.equal(admission.compactionTargetTokens, 2_000)
})

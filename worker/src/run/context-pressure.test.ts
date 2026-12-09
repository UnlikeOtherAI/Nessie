import assert from 'node:assert/strict'
import test from 'node:test'
import type { InvocationRecord, ProviderMessage } from '@nessie/runtime'
import { buildContextPlan } from './context-window.js'
import { estimateMessagesTokens } from './context-management.js'
import {
  measureRequestTokens, mustCondenseFirst, reportedInputTokens, saveNoticeTokens,
} from './context-pressure.js'

const usage = (inputTokens: number, cacheReadTokens?: number, cacheWriteTokens?: number) =>
  ({ usage: { inputTokens, cacheReadTokens, cacheWriteTokens } }) as unknown as InvocationRecord

test('on a 128k window the save line leaves the answer room and the save turn', () => {
  const plan = buildContextPlan({ model: 'custom-128k', toolSchemaTokens: 32_000 })
  assert.equal(plan.windowTokens, 128_000)
  // min(90% = 115,200, 128,000 − 4,000 answer room − 6,000 save room = 118,000)
  assert.equal(saveNoticeTokens(plan), 115_200)
  // Schemas are inside the measured request, not subtracted from the line a second time.
  assert.equal(saveNoticeTokens(buildContextPlan({ model: 'custom-128k', toolSchemaTokens: 0 })), 115_200)
  assert.equal(mustCondenseFirst(plan, 124_000), false)
  assert.equal(mustCondenseFirst(plan, 124_001), true)
})

test('on a 1.05M window the save line is at 945,000, not near 100k', () => {
  const plan = buildContextPlan({ model: 'gpt-6.1-sol', toolSchemaTokens: 40_000 })
  assert.equal(plan.windowTokens, 1_050_000)
  assert.equal(saveNoticeTokens(plan), 945_000)
  assert.equal(mustCondenseFirst(plan, 1_046_000), false)
})

test('a small local window keeps its reported answer room and the save room', () => {
  const plan = buildContextPlan({ model: 'local', contextWindowTokens: 32_768, outputReserveTokens: 16_384,
    toolSchemaTokens: 4_000 })
  // min(29,491, 32,768 − min(16,384, 8,000) − 6,000 = 18,768)
  assert.equal(saveNoticeTokens(plan), 18_768)
})

test('the provider count is uncached plus cache-read plus cache-written input, once', () => {
  assert.equal(reportedInputTokens([usage(1_000, 90_000, 500)]), 91_500)
  assert.equal(reportedInputTokens([usage(10), { usage: {} } as unknown as InvocationRecord]), 10,
    'the newest call that reported input')
  assert.equal(reportedInputTokens([]), null)
})

test('the first call is estimated with its margin; later ones add only what was appended', () => {
  const messages: ProviderMessage[] = [{ role: 'user', content: 'x'.repeat(40_000) }]
  const first = measureRequestTokens({ last: null, messages, schemaTokens: 2_000, reservedInstructionTokens: 640 })
  assert.equal(first, Math.ceil((estimateMessagesTokens(messages) + 2_640) / 0.85))
  const estimatedTokens = estimateMessagesTokens(messages) + 2_640
  const appended = [...messages, { role: 'tool' as const, toolCallId: 'c', content: 'y'.repeat(8_000) }]
  const later = measureRequestTokens({ last: { reportedTokens: 13_000, estimatedTokens }, messages: appended,
    schemaTokens: 2_000, reservedInstructionTokens: 640 })
  assert.equal(later, 13_000 + Math.ceil((estimateMessagesTokens(appended) - estimateMessagesTokens(messages)) / 0.85))
  // A newly loaded schema is the only schema change counted.
  const loaded = measureRequestTokens({ last: { reportedTokens: 13_000, estimatedTokens }, messages,
    schemaTokens: 2_850, reservedInstructionTokens: 640 })
  assert.equal(loaded, 13_000 + 1_000)
})

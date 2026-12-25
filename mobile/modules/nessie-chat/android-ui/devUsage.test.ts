import assert from 'node:assert/strict'
import test from 'node:test'
import { usageText } from './dev/devModel'

const palette = { language: 'en' }
const row = { role: 'implementer', models: ['model-a'], effort: 'high', runs: 3, failedRuns: 1, restarts: 0,
  incompleteRuns: 0, inputTokens: 2_500_000, cacheReadTokens: 0, outputTokens: 18_000 }

test('a token count that is zero, a minimum and not reported read differently', () => {
  assert.deepEqual(usageText(palette, row), {
    title: 'model-a · high', runs: 'Main session · Runs: 3 · Failed: 1',
    tokens: 'Input: 2.5M · From cache: 0 · Output: 18K',
  })
  assert.equal(usageText(palette, { ...row, incompleteRuns: 1, cacheReadTokens: null }).tokens,
    'Input: at least 2.5M · From cache: Not reported · Output: at least 18K')
  assert.equal(usageText(palette, { ...row, models: [], effort: null }).title, 'Unknown model')
})

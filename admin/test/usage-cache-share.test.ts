import assert from 'node:assert/strict'
import test from 'node:test'

import {
  cacheReadShare,
  formatCacheShare,
  formatBytes,
  formatEstimate,
  formatTokens,
  formatUsd,
} from '../src/components/features/usage/usage-format'
import i18n from '../src/i18n/i18n.js'
import { loadAllTestLanguages } from './support/localization-assertions.js'

await loadAllTestLanguages()
await i18n.changeLanguage('en-GB')

test('the share is of everything read: input afresh and input from the cache', () => {
  assert.equal(cacheReadShare({ cacheReadTokens: 3000, inputTokens: 1000 }), 0.75)
  assert.equal(formatCacheShare({ cacheReadTokens: 3000, inputTokens: 1000 }), '75%')
})

test('a cache that was asked and missed reads 0%', () => {
  assert.equal(cacheReadShare({ cacheReadTokens: 0, inputTokens: 1200 }), 0)
  assert.equal(formatCacheShare({ cacheReadTokens: 0, inputTokens: 1200 }), '0%')
})

test('when nothing was read there is no share to state', () => {
  assert.equal(cacheReadShare({ cacheReadTokens: 0, inputTokens: 0 }), null)
  assert.equal(formatCacheShare({ cacheReadTokens: 0, inputTokens: 0 }), '—')
})

test('usage number and price formatting follows the selected language', async () => {
  try {
    const englishTokens = formatTokens(120_000)
    const englishUsd = formatUsd(12.5)
    assert.equal(formatEstimate({ estimatedCost: 0, totalTokens: 20, unpricedTokens: 20 }), 'No price')

    await i18n.changeLanguage('cs')
    assert.notEqual(formatTokens(120_000), englishTokens)
    assert.notEqual(formatUsd(12.5), englishUsd)
    assert.equal(formatEstimate({ estimatedCost: 0, totalTokens: 20, unpricedTokens: 20 }), 'Bez ceny')
    assert.equal(
      formatCacheShare({ cacheReadTokens: 3, inputTokens: 1 }),
      new Intl.NumberFormat('cs', { maximumFractionDigits: 0, style: 'percent' }).format(0.75),
    )
    assert.equal(formatBytes(1024), '1 kB')
  } finally {
    await i18n.changeLanguage('en-GB')
  }
})

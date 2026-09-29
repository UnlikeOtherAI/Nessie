import assert from 'node:assert/strict'
import test from 'node:test'

import { cacheReadShare, formatCacheShare } from '../src/components/features/usage/usage-format'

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

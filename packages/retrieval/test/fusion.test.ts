import assert from 'node:assert/strict'
import test from 'node:test'
import {
  calculateRecencyScore,
  calculateUsePrior,
  fuseHybridCandidates,
  HYBRID_FUSION_CONFIG,
  reciprocalRankScore,
  type RetrievalCandidateBase,
} from '../src/index.js'

const closeTo = (actual: number, expected: number): void => {
  assert.ok(
    Math.abs(actual - expected) < 0.000000000001,
    `${actual} should be close to ${expected}`,
  )
}

test('fusion constants match the SQL hybrid retrieval formula', () => {
  assert.deepEqual(HYBRID_FUSION_CONFIG, {
    recencyDecayPerDay: 0.01,
    recencyWeight: 0.01,
    reciprocalRankK: 60,
    useWeight: 0.05,
  })
})

test('reciprocal rank and recency scoring match match_thoughts_hybrid', () => {
  closeTo(reciprocalRankScore(1), 1 / 61)
  closeTo(reciprocalRankScore(3), 1 / 63)
  closeTo(
    calculateRecencyScore(
      {
        createdAt: '2026-04-08T00:00:00.000Z',
        lastAccessedAt: '2026-04-09T00:00:00.000Z',
      },
      '2026-04-10T00:00:00.000Z',
    ),
    1 / (1 + (1 * 0.01)),
  )
})

test('the use prior matches remember.ninja and stays within five percent', () => {
  assert.equal(calculateUsePrior(null), 1)
  assert.equal(calculateUsePrior({ applied: 0, failed: 0, passed: 0 }), 1)
  closeTo(calculateUsePrior({ applied: 2, failed: 0, passed: 2 }), 1 + 0.05 * (Math.log(5) / Math.log(11)))
  closeTo(calculateUsePrior({ applied: 1, failed: 1, passed: 0 }), 1 + 0.05 * (Math.log(2) / Math.log(11)) - 0.05 / 3)
  closeTo(calculateUsePrior({ applied: 50, failed: 0, passed: 50 }), 1.05)
  assert.ok(calculateUsePrior({ applied: 0, failed: 1000, passed: 0 }) > 0.95)
})

test('hybrid fusion orders by RRF plus weighted recency, then created_at desc', () => {
  const candidates: Record<string, RetrievalCandidateBase> = {
    a: {
      createdAt: '2026-04-08T00:00:00.000Z',
      id: 'a',
      lastAccessedAt: '2026-04-09T00:00:00.000Z',
    },
    b: {
      createdAt: '2026-04-10T00:00:00.000Z',
      id: 'b',
      lastAccessedAt: null,
    },
    c: {
      createdAt: '2026-03-11T00:00:00.000Z',
      id: 'c',
      lastAccessedAt: null,
    },
  }

  const fused = fuseHybridCandidates({
    lexicalCandidates: [
      { candidate: candidates.a, rank: 3 },
      { candidate: candidates.c, rank: 1 },
    ],
    now: '2026-04-10T00:00:00.000Z',
    semanticCandidates: [
      { candidate: candidates.a, rank: 1 },
      { candidate: candidates.b, rank: 2 },
    ],
  })

  assert.deepEqual(
    fused.map((result) => result.candidate.id),
    ['a', 'b', 'c'],
  )
  closeTo(
    fused[0]?.similarity ?? 0,
    (1 / 61) + (1 / 63) + ((1 / 1.01) * 0.01),
  )
  closeTo(
    fused[1]?.similarity ?? 0,
    (1 / 62) + (1 * 0.01),
  )
  closeTo(
    fused[2]?.similarity ?? 0,
    (1 / 61) + ((1 / 1.3) * 0.01),
  )
})

test('hybrid fusion multiplies the fused similarity by the use prior', () => {
  const fused = fuseHybridCandidates({
    now: '2026-04-10T00:00:00.000Z',
    semanticCandidates: [
      {
        candidate: {
          createdAt: '2026-04-10T00:00:00.000Z',
          id: 'failed',
          useCounts: { applied: 1, failed: 1, passed: 0 },
        },
        rank: 1,
      },
      {
        candidate: {
          createdAt: '2026-04-10T00:00:00.000Z',
          id: 'successful',
          useCounts: { applied: 2, failed: 0, passed: 2 },
        },
        rank: 1,
      },
    ],
  })

  assert.deepEqual(
    fused.map((result) => result.candidate.id),
    ['successful', 'failed'],
  )
})

test('hybrid fusion uses created_at descending as the stable SQL tie-breaker', () => {
  const fused = fuseHybridCandidates({
    now: '2026-04-10T00:00:00.000Z',
    semanticCandidates: [
      {
        candidate: { createdAt: '2026-04-09T00:00:00.000Z', id: 'older' },
        rank: 1,
      },
      {
        candidate: { createdAt: '2026-04-10T00:00:00.000Z', id: 'newer' },
        rank: 1,
      },
    ],
  })

  assert.deepEqual(
    fused.map((result) => result.candidate.id),
    ['newer', 'older'],
  )
})

test('hybrid fusion breaks equal-score, equal-timestamp ties by id ascending regardless of arm order', () => {
  const now = '2026-04-10T00:00:00.000Z'
  const at = '2026-04-08T00:00:00.000Z'
  const lexical = [
    { candidate: { createdAt: at, id: 'b-id' }, rank: 1 },
    { candidate: { createdAt: at, id: 'a-id' }, rank: 2 },
  ]
  const semantic = [
    { candidate: { createdAt: at, id: 'c-id' }, rank: 1 },
    { candidate: { createdAt: at, id: 'a-id' }, rank: 1 },
  ]
  const forward = fuseHybridCandidates({ lexicalCandidates: lexical, semanticCandidates: semantic, now })
  const reversed = fuseHybridCandidates({
    lexicalCandidates: [...lexical].reverse(),
    semanticCandidates: [...semantic].reverse(),
    now,
  })
  assert.deepEqual(forward.map((entry) => entry.candidate.id), ['a-id', 'b-id', 'c-id'])
  assert.deepEqual(reversed.map((entry) => entry.candidate.id), ['a-id', 'b-id', 'c-id'])
})

import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma, PrismaClient } from '@prisma/client'

import { getLocalUsage } from '../src/services/local-usage.js'
import {
  effectiveTotalTokensSql,
  getRunOutcomeUsageSummary,
  getTokenUsageSummary,
} from '../src/services/token-ledger.js'

const ORG_ID = '8f3a5a00-0e64-4d10-a517-0d0b69c1d401'
const TEAM_ID = '8f3a5a00-0e64-4d10-a517-0d0b69c1d501'
const USER_ID = '8f3a5a00-0e64-4d10-a517-0d0b69c1d301'

test('effectiveTotalTokensSql falls back to input + output when total_tokens is null or zero', () => {
  assert.equal(
    effectiveTotalTokensSql(),
    'COALESCE(NULLIF(total_tokens, 0), COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0))',
  )
  assert.equal(
    effectiveTotalTokensSql('e.'),
    'COALESCE(NULLIF(e.total_tokens, 0), COALESCE(e.input_tokens, 0) + COALESCE(e.output_tokens, 0))',
  )
})

test('getTokenUsageSummary uses effective total tokens in totals, breakdowns, and unpriced counts', async () => {
  const statements: string[] = []
  const prisma = {
    $queryRawUnsafe: async (statement: string) => {
      statements.push(statement)
      if (statements.length === 1) {
        return [{
          total_cache_read: 0n,
          total_estimated: 0.01,
          total_input: 2_326_571n,
          total_output: 53_941n,
          total_provider: 0,
          total_tokens: 2_380_512n,
          total_unpriced: 2_051_377n,
        }]
      }
      return [{
        cache_read_tokens: 0n,
        estimated_cost: 0,
        input_tokens: 2_015_220n,
        key: 'qwen3.8-flash-next-gsq-rco-iq3_s',
        output_tokens: 36_157n,
        provider_cost: 0,
        total_tokens: 2_051_377n,
        unpriced_tokens: 2_051_377n,
      }]
    },
  } as unknown as PrismaClient

  const summary = await getTokenUsageSummary(prisma, ORG_ID, {
    groupBy: 'model',
    teamId: TEAM_ID,
  })

  assert.equal(summary.totalTokens, 2_380_512)
  assert.equal(summary.totalUnpricedTokens, 2_051_377)
  assert.equal(summary.breakdowns[0]?.totalTokens, 2_051_377)
  assert.equal(statements.length, 2)
  const expected = effectiveTotalTokensSql()
  for (const statement of statements) {
    assert.ok(statement.includes(`COALESCE(SUM(${expected}), 0) as total_tokens`), statement)
    assert.ok(statement.includes(`THEN ${expected}`), statement)
    assert.doesNotMatch(statement, /COALESCE\(SUM\(total_tokens\), 0\)/)
    assert.doesNotMatch(statement, /THEN total_tokens\b/)
  }
})

test('getRunOutcomeUsageSummary uses effective total tokens for historical rows', async () => {
  const statements: string[] = []
  const prisma = {
    $queryRawUnsafe: async (statement: string) => {
      statements.push(statement)
      return [{
        estimated_cost: 0.01,
        event_count: 10n,
        outcome: 'completed',
        run_count: 3n,
        total_tokens: 329_135n,
      }]
    },
  } as unknown as PrismaClient

  const summary = await getRunOutcomeUsageSummary(prisma, ORG_ID, { teamId: TEAM_ID })

  assert.equal(summary.outcomes[0]?.totalTokens, 329_135)
  assert.equal(statements.length, 1)
  assert.ok(
    statements[0]!.includes(`COALESCE(SUM(${effectiveTotalTokensSql('e.')}), 0) as total_tokens`),
    statements[0],
  )
  assert.doesNotMatch(statements[0]!, /COALESCE\(SUM\(e\.total_tokens\), 0\)/)
})

test('getLocalUsage uses effective total tokens for totals and unpriced counts', async () => {
  let capturedSql = ''
  const prisma = {
    organization: {
      findUnique: async () => ({ externalOrgId: null }),
    },
    $queryRaw: async (query: Prisma.Sql) => {
      capturedSql = query.sql
      return []
    },
  } as unknown as PrismaClient

  await getLocalUsage(prisma, {
    by: 'agent',
    organizationId: ORG_ID,
    period: 'month',
    teamId: TEAM_ID,
    viewerUserId: USER_ID,
  })

  const expected = effectiveTotalTokensSql()
  assert.ok(capturedSql.includes(`COALESCE(SUM(${expected}), 0) AS total_tokens`), capturedSql)
  assert.ok(capturedSql.includes(`THEN ${expected}`), capturedSql)
  assert.doesNotMatch(capturedSql, /COALESCE\(SUM\(total_tokens\), 0\)/)
  assert.doesNotMatch(capturedSql, /THEN total_tokens\b/)
})

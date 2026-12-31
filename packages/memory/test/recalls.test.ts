import assert from 'node:assert/strict'
import test from 'node:test'

import {
  lockRecallApply,
  logRecalls,
  markRecallApplied,
  markRecallsInjected,
  markRecallsReferenced,
  recallLedgerDbOf,
  recordRecallOutcome,
} from '../src/index.js'

/**
 * The recall ledger's writers (docs/standards/agent-memories.md → "Use"): what
 * each sends, so the run id, the run scoping and the evidence source cannot
 * drift. The database behaviour itself is proven in the worker's
 * `memory-outcomes` suite.
 */

const RUN = '00000000-0000-4000-8000-000000000001'
const THOUGHT = '00000000-0000-4000-8000-000000000002'
const ORG = '00000000-0000-4000-8000-000000000003'

const recorder = (rows: unknown[] = []) => {
  const calls: Array<{ text: string; values: unknown[] }> = []
  return {
    calls,
    db: {
      query: async (text: string, values: unknown[] = []) => {
        calls.push({ text, values })
        return { rowCount: rows.length, rows }
      },
    },
  }
}

test('a logged recall carries its run id', async () => {
  const { calls, db } = recorder([{ id: 'r1', rankPosition: 1, retrievalMode: 'hybrid', thoughtId: THOUGHT }])
  await logRecalls([{
    outputAudienceId: null, outputAudienceType: null, queryEmbedding: null, queryText: 'q', rankPosition: 1,
    requesterUserId: null, retrievalMode: 'hybrid', runId: RUN, similarity: 0.4, thoughtId: THOUGHT,
  }], db as never)
  assert.match(calls[0]!.text, /run_id/)
  assert.deepEqual(calls[0]!.values.at(-1), [RUN])
})

test('injected and referenced marks touch only the named run’s rows', async () => {
  const { calls, db } = recorder()
  await markRecallsInjected(['r1'], RUN, db as never)
  await markRecallsReferenced(['r1'], null, db as never)
  assert.match(calls[0]!.text, /run_id IS NOT DISTINCT FROM \$2::uuid/)
  assert.match(calls[0]!.text, /ORDER BY thought_id, id\s+FOR NO KEY UPDATE/)
  assert.deepEqual(calls.map((call) => call.values), [[['r1'], RUN], [['r1'], null]])
})

test('applied and outcome writes name the run, the organisation and the evidence', async () => {
  const applied = recorder([{ fresh: true, id: 'r1' }])
  assert.deepEqual(await markRecallApplied({
    learned: { bundleHash: 'b'.repeat(64), revisionId: 'rev-1' }, organizationId: ORG, runId: RUN, thoughtId: THOUGHT,
  }, applied.db), { fresh: true, recallId: 'r1' })
  assert.deepEqual(applied.calls[0]!.values, [RUN, THOUGHT, ORG, 'rev-1', 'b'.repeat(64), null, null, null])

  const outcome = recorder()
  await recordRecallOutcome({ organizationId: ORG, outcome: 'fail', source: 'terminal', target: { runId: RUN } },
    outcome.db)
  await recordRecallOutcome({ organizationId: ORG, outcome: 'pass', source: 'verifier', target: { recallId: 'r1' } },
    outcome.db)
  assert.deepEqual(outcome.calls.map((call) => call.values), [
    [null, RUN, ORG, 'fail', 'terminal'],
    ['r1', null, ORG, 'pass', 'verifier'],
  ])
  // Only applied rows take outcomes; a later failure may replace a pass.
  assert.match(outcome.calls[0]!.text, /applied_at IS NOT NULL/)
  assert.match(outcome.calls[0]!.text, /outcome IS NULL OR tr\.outcome = 'unknown'/)
})

test('a Prisma client is a ledger through its raw query', async () => {
  const seen: unknown[][] = []
  const db = recallLedgerDbOf({
    $queryRawUnsafe: async <T>(...args: unknown[]) => {
      seen.push(args)
      return [{ id: 'x' }] as T
    },
  })
  assert.deepEqual(await db.query('SELECT $1', ['a']), { rows: [{ id: 'x' }] })
  assert.deepEqual(seen, [['SELECT $1', 'a']])
})

test('lockRecallApply scopes its transaction advisory lock to organization, run, and thought', async () => {
  const { calls, db } = recorder()
  await lockRecallApply({ organizationId: ORG, runId: RUN, thoughtId: THOUGHT }, db)
  assert.match(calls[0]!.text, /pg_advisory_xact_lock\(hashtextextended\(\$1::text, 0\)\)/)
  assert.deepEqual(calls[0]!.values, [`thought-recall-apply:${ORG}:${RUN}:${THOUGHT}`])
})

test('markRecallApplied resolves concurrent races via fresh read and keeps withdrawn null', async () => {
  const responses: Array<unknown[] | Error> = [
    [],
    [{ id: 'r-concurrent' }],
    Object.assign(new Error('duplicate key'), { code: '23505', constraint: 'thought_recalls_run_applied_once_idx' }),
    [{ id: 'r-unique' }],
    Object.assign(new Error('raw query failed'), {
      code: 'P2010',
      meta: {
        code: '23505',
        message: 'duplicate key value violates unique constraint "thought_recalls_run_applied_once_idx"',
      },
    }),
    [{ id: 'r-prisma' }],
    [],
    [],
  ]
  const db = {
    query: async () => {
      const next = responses.shift()
      if (next instanceof Error) throw next
      return { rows: next ?? [] }
    },
  }
  const input = { organizationId: ORG, runId: RUN, thoughtId: THOUGHT }
  assert.deepEqual(await markRecallApplied(input, db), { fresh: false, recallId: 'r-concurrent' })
  assert.deepEqual(await markRecallApplied(input, db), { fresh: false, recallId: 'r-unique' })
  assert.deepEqual(await markRecallApplied(input, db), { fresh: false, recallId: 'r-prisma' })
  assert.equal(await markRecallApplied(input, db), null)

  const otherErr = Object.assign(new Error('other unique'), { code: '23505', constraint: 'some_other_idx' })
  await assert.rejects(markRecallApplied(input, { query: async () => { throw otherErr } }), /other unique/)
  const otherPrisma = Object.assign(new Error('other prisma'), {
    code: 'P2010', meta: { code: '23505', message: 'duplicate key value violates unique constraint "other_idx"' },
  })
  await assert.rejects(markRecallApplied(input, { query: async () => { throw otherPrisma } }), /other prisma/)
})

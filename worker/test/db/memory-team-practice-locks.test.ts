import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import type { Pool, PoolClient } from 'pg'
import { lockPracticeMemory } from '@nessie/memory'
import { consolidationCheckpoint } from '../../src/run/memory-consolidation-progress.js'
import { discardUnsealed, savePracticeBatch } from '../../src/run/team-practice-batch.js'
import { sweepExpiredPracticeReviews } from '../../src/run/team-practice-lease.js'
import { runDatabaseTest } from './support.js'
import { withSeed } from './memory-gating-fixture.js'
import { scenario, revised } from './memory-team-practice-fixture.js'

const waitForBlock = async (pool: Pool, owner: number, statement: string) => {
  for (let i = 0; i < 120; i++) {
    const { rows } = await pool.query<{ pid: number }>(`SELECT pid FROM pg_stat_activity
      WHERE $1=ANY(pg_blocking_pids(pid)) AND query LIKE $2`, [owner, '%' + statement + '%'])
    if (rows[0]) return rows[0].pid
    await delay(10)
  }
  assert.fail('Expected a blocked ' + statement)
}

const begin = async (lock: PoolClient) => {
  await lock.query('BEGIN')
  return (await lock.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid
}

const observe = <T>(task: Promise<T>) => {
  void task.catch(() => undefined)
  return task
}

runDatabaseTest('reservation cannot extend a draft expiring during its receipt lock wait', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await f.nominate()
    const [draft] = await f.reviews()
    assert.ok(draft)
    const lock = await pool.connect()
    let work: Promise<void> | undefined
    try {
      await lock.query(`UPDATE team_practice_reviews SET expires_at=clock_timestamp()+interval '2 seconds'
        WHERE id=$1`, [draft.id])
      const pid = await begin(lock)
      await lock.query('SELECT id FROM team_practice_reviews WHERE id=$1 FOR UPDATE', [draft.id])
      work = observe(f.execute(['share']))
      await waitForBlock(pool, pid, 'team_practice_reviews')
      const live = async () => (await lock.query(`SELECT expires_at > clock_timestamp() AS live
        FROM team_practice_reviews WHERE id=$1`, [draft.id])).rows[0].live
      assert.equal(await live(), true)
      await lock.query('SELECT pg_sleep(2.1)')
      assert.equal(await live(), false)
      await lock.query('COMMIT')
      await work
      assert.deepEqual(await f.reviews(), [])
      assert.deepEqual(f.states, [])
      assert.deepEqual(f.embeddings, [])
      assert.deepEqual(await f.shared(), [])
      const next = await scenario(prisma, pool, s)
      await next.nominate()
      assert.equal((await next.reviews()).length, 1)
    } finally {
      await lock.query('ROLLBACK')
      lock.release()
      await work?.catch(() => undefined)
    }
  })
})

for (const first of ['discard', 'rebuild']) {
  runDatabaseTest('rebuild and discard serialize with progress before receipts, first ' + first, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      await f.nominate()
      const [draft] = await f.reviews()
      assert.ok(draft)
      const checkpoint = consolidationCheckpoint(pool, f.payload)
      await checkpoint.select([], async () => [])
      const messages = [{ ...f.message, created_at: f.message.createdAt, edited_at: f.message.editedAt,
        agent_id: f.message.agentId, user_id: f.message.userId }]
      const discard = () => discardUnsealed(prisma, f.payload)
      const rebuild = () => checkpoint.select(messages, async () => [])
      const lock = await pool.connect()
      const work: Promise<unknown>[] = []
      try {
        const pid = await begin(lock)
        await lock.query('SELECT id FROM team_practice_reviews WHERE id=$1 FOR UPDATE', [draft.id])
        work.push(first === 'discard' ? observe(discard()) : observe(rebuild()))
        const writer = await waitForBlock(pool, pid, 'team_practice_reviews')
        // The receipt waiter must already own the progress row.
        await assert.rejects(pool.query(`SELECT run_id FROM memory_consolidation_progress
          WHERE run_id=$1 FOR UPDATE NOWAIT`, [f.run.id]), { code: '55P03' })
        work.push(first === 'discard' ? observe(rebuild()) : observe(discard()))
        await waitForBlock(pool, writer, 'pg_advisory_xact_lock')
        await lock.query('COMMIT')
        await Promise.all(work)
        const progress = await prisma.memoryConsolidationProgress.findUniqueOrThrow({ where: { runId: f.run.id } })
        assert.deepEqual([progress.teamId, progress.stage, progress.candidates], [s.teamId, 'complete', null])
        assert.deepEqual(await f.reviews(), [])
        assert.deepEqual(await f.shared(), [])
      } finally {
        await lock.query('ROLLBACK')
        lock.release()
        await Promise.allSettled(work)
      }
    })
  })
}

for (const phase of ['reservation', 'seal', 'sweep']) {
  runDatabaseTest('the team fence precedes ' + phase, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      await f.nominate()
      const checkpoint = consolidationCheckpoint(pool, f.payload)
      const where = { runId: f.run.id }
      const state = () => prisma.memoryConsolidationProgress.findUnique({ where })
      if (phase !== 'reservation') {
        await checkpoint.select([], async () => [])
        await checkpoint.file([], async () => ({ candidateCount: 0, captured: [], duplicateCount: 0 }))
      }
      if (phase === 'sweep') {
        await prisma.teamPracticeReview.updateMany({ where, data: { expiresAt: new Date(0) } })
        await prisma.memoryConsolidationProgress.update({ where, data: { startedAt: new Date(0) } })
        await prisma.queueJob.create({ data: { status: 'dead', payload: {}, topic: 'memory.run.consolidate',
          idempotencyKey: 'memory-run-consolidate:' + f.run.id } })
      }
      const lock = await pool.connect()
      let work: Promise<unknown> | undefined
      try {
        const pid = await begin(lock)
        await lockPracticeMemory(lock, s.teamId)
        if (phase === 'sweep') {
          await sweepExpiredPracticeReviews(prisma)
          assert.equal((await state())?.stage, 'filed')
          assert.equal((await f.reviews()).length, 1)
        } else {
          work = phase === 'seal' ? observe(savePracticeBatch(prisma, f.payload)([], [], true))
            : observe(checkpoint.select([], async () => []))
          await waitForBlock(pool, pid, 'pg_advisory_xact_lock')
          assert.equal((await state())?.stage, phase === 'seal' ? 'filed' : undefined)
          await pool.query('SELECT id FROM team_practice_reviews WHERE run_id=$1 FOR UPDATE NOWAIT', [f.run.id])
        }
        await lock.query('COMMIT')
        await work
        if (phase === 'sweep') {
          await sweepExpiredPracticeReviews(prisma)
          assert.equal((await state())?.stage, 'complete')
          assert.deepEqual(await f.reviews(), [])
        } else assert.equal((await state())?.stage, phase === 'seal' ? 'sealed' : 'reserved')
      } finally {
        await lock.query('ROLLBACK')
        lock.release()
        await work?.catch(() => undefined)
      }
    })
  })
}

for (const phase of ['rebuild', 'seal']) {
  runDatabaseTest('unsealed cleanup preserves a revision during ' + phase, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      await f.nominate()
      const checkpoint = consolidationCheckpoint(pool, f.payload)
      await checkpoint.select([], async () => [])
      // Even a malformed revision missing its digest must never be treated as a new nomination.
      await prisma.teamPracticeReview.updateMany({ where: { runId: f.run.id },
        data: { attempt: 1, expiresAt: new Date(0) } })
      const before = await f.reviews()
      assert.equal(before.length, 1)
      if (phase === 'rebuild') {
        await checkpoint.select([{ ...f.message, created_at: f.message.createdAt, edited_at: f.message.editedAt,
          agent_id: f.message.agentId, user_id: f.message.userId }], async () => [])
      } else {
        await checkpoint.file([], async () => ({ candidateCount: 0, captured: [], duplicateCount: 0 }))
        await savePracticeBatch(prisma, f.payload)([], [], true)
      }
      assert.deepEqual(await f.reviews(), before)
    })
  })
}

runDatabaseTest('fallback after the grace period cannot publish a late selector answer', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    const work = f.execute(['share'], { automatic: revised, beforeExtraction: async () => {
      await prisma.memoryConsolidationProgress.update({ where: { runId: f.run.id },
        data: { startedAt: new Date(Date.now() - 31_000) } })
      await f.execute([])
    } })
    await assert.rejects(work, /advanced during selection/)
    await f.execute([])
    assert.equal(f.stages.extracted, 1)
    assert.deepEqual(f.states, [])
    assert.deepEqual(await f.reviews(), [])
    assert.deepEqual(await f.shared(), [])
  })
})

runDatabaseTest('the sweep waits for progress before touching an expired receipt', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await f.nominate()
    await consolidationCheckpoint(pool, f.payload).select([], async () => [])
    await prisma.teamPracticeReview.updateMany({ where: { runId: f.run.id }, data: { expiresAt: new Date(0) } })
    const lock = await pool.connect()
    let work: Promise<number> | undefined
    try {
      const pid = await begin(lock)
      await lock.query('SELECT run_id FROM memory_consolidation_progress WHERE run_id=$1 FOR UPDATE', [f.run.id])
      work = observe(sweepExpiredPracticeReviews(prisma))
      await waitForBlock(pool, pid, 'memory_consolidation_progress')
      const available = await pool.query('SELECT id FROM team_practice_reviews WHERE run_id=$1 FOR UPDATE NOWAIT',
        [f.run.id])
      assert.equal(available.rowCount, 1)
      await lock.query('COMMIT')
      await work
      assert.deepEqual(await f.reviews(), [])
    } finally {
      await lock.query('ROLLBACK')
      lock.release()
      await work?.catch(() => undefined)
    }
  })
})

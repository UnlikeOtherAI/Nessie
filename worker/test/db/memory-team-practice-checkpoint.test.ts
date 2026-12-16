import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import type { PrismaClient } from '@prisma/client'
import { consolidationCheckpoint } from '../../src/run/memory-consolidation-progress.js'
import { savePracticeBatch } from '../../src/run/team-practice-batch.js'
import { renewPracticeClaim, sweepExpiredPracticeReviews } from '../../src/run/team-practice-lease.js'
import { runDatabaseTest } from './support.js'
import { withSeed } from './memory-gating-fixture.js'
import { scenario, revised } from './memory-team-practice-fixture.js'

runDatabaseTest('editing a reserved snapshot rebuilds only the current episode, exactly once', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await f.nominate()
    await prisma.message.create({ data: { threadId: f.run.threadId, agentId: s.agentId, role: 'assistant',
      content: 'I checked the form.', clientMessageId: 'run-reply:' + f.run.id } })
    let failures = 0
    const seen = new WeakSet()
    pool.on('acquire', db => {
      if (seen.has(db)) return
      seen.add(db)
      const query = db.query.bind(db)
      db.query = ((sql: string, ...args: unknown[]) => {
        if (typeof sql === 'string' && sql.includes('INSERT INTO thoughts') && failures < 2) {
          failures++
          throw new Error('interrupted filing')
        }
        return Reflect.apply(query, db, [sql, ...args])
      }) as typeof db.query
    })
    const options = { phase: 'consolidate', automatic: revised } as const
    const state = () => prisma.memoryConsolidationProgress.findUniqueOrThrow({ where: { runId: f.run.id } })
    await assert.rejects(f.execute([], options), /interrupted filing/)
    const old = await state()
    assert.equal(old.stage, 'reserved')
    const content = 'Corrected source text'
    await prisma.message.update({ where: { id: f.message.id }, data: { content, editedAt: new Date() } })
    await assert.rejects(f.execute([], options), /interrupted filing/)
    assert.equal((await state()).stage, 'reserved')
    assert.notEqual((await state()).sourceDigest, old.sourceDigest)
    assert.deepEqual(await f.reviews(), [])
    await f.execute([], options)
    await f.execute([], options)
    assert.equal((await state()).stage, 'complete')
    const room = await prisma.thought.findMany({ where: { organizationId: s.organizationId, audienceType: 'channel',
      metadata: { path: ['source_run_id'], equals: f.run.id } } })
    assert.equal(room.length, 1)
    assert.equal(room[0]?.memoryType, 'episodic')
    assert.ok(room[0]?.content.includes(content))
    assert.ok(!room[0]?.content.includes(f.message.content))
    assert.equal(f.stages.extracted, 1)
    assert.deepEqual(await f.reviews(), [])
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: 'memory-practice-review:' + f.run.id } }), 0)
  })
})

runDatabaseTest('selection releases the pool before inference and fences a late plan', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    const checkpoint = consolidationCheckpoint(pool, f.payload)
    await assert.rejects(checkpoint.select([], async (db, extract) => {
      assert.equal(extract, true)
      assert.equal(db, pool)
      assert.equal(pool.totalCount, pool.idleCount)
      await prisma.memoryConsolidationProgress.update({ where: { runId: f.run.id }, data: { stage: 'complete' } })
      return []
    }), /advanced during selection/)
    assert.equal((await prisma.memoryConsolidationProgress.findUniqueOrThrow({
      where: { runId: f.run.id },
    })).candidates, null)
  })
})

for (const phase of ['selection', 'filing']) {
  runDatabaseTest('the source is rechecked after inference during ' + phase, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      const checkpoint = consolidationCheckpoint(pool, f.payload)
      const messages = [{ ...f.message, created_at: f.message.createdAt, edited_at: f.message.editedAt,
        agent_id: f.message.agentId, user_id: f.message.userId }]
      const edit = () => prisma.message.update({ where: { id: f.message.id }, data: { content: 'Updated' } })
      if (phase === 'selection') {
        await assert.rejects(checkpoint.select(messages, async () => {
          await edit()
          return []
        }), /source changed/)
      } else {
        await checkpoint.select(messages, async () => [])
        await edit()
        await assert.rejects(checkpoint.file(messages, async () => assert.fail('stale filing')), /source changed/)
      }
      const state = await prisma.memoryConsolidationProgress.findUniqueOrThrow({ where: { runId: f.run.id } })
      assert.equal(state.stage, 'reserved')
      if (phase === 'selection') assert.equal(state.candidates, null)
    })
  })
}

runDatabaseTest('a duplicate waits for live selection without consuming a connection', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    const checkpoint = consolidationCheckpoint(pool, f.payload)
    let enter!: () => void
    let resume!: () => void
    const entered = new Promise<void>(resolve => { enter = resolve })
    const release = new Promise<void>(resolve => { resume = resolve })
    const selecting = checkpoint.select([], async () => {
      enter()
      await release
      return []
    })
    await entered
    let fallback = false
    const duplicate = checkpoint.select([], async () => { fallback = true; return [] })
    try {
      await delay(250)
      assert.equal(fallback, false)
    } finally {
      resume()
      await Promise.all([selecting, duplicate])
    }
    assert.equal(fallback, false)
  })
})

runDatabaseTest('selection disconnect rejects the job and redelivery can file', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await f.nominate()
    let killed = false
    const seen = new WeakSet()
    pool.on('acquire', db => {
      if (seen.has(db)) return
      seen.add(db)
      const query = db.query.bind(db)
      db.query = ((sql: string, ...args: unknown[]) => {
        if (!killed && typeof sql === 'string' && sql.includes('SELECT stage, candidates')) {
          killed = true
          return (async () => {
            const { rows: [client] } = await query('SELECT pg_backend_pid() AS pid')
            const result = await pool.query('SELECT pg_terminate_backend($1) AS terminated', [client.pid])
            assert.equal(result.rows[0].terminated, true)
            await delay(100)
            return Reflect.apply(query, db, [sql, ...args])
          })()
        }
        return Reflect.apply(query, db, [sql, ...args])
      }) as typeof db.query
    })
    await assert.rejects(f.execute([], { phase: 'consolidate' }), /connect|terminat/i)
    assert.equal(killed, true)
    // Simulate the new delivery arriving after a lost selector's grace period.
    await prisma.memoryConsolidationProgress.update({ where: { runId: f.run.id }, data: { startedAt: new Date(0) } })
    await f.execute(['share'])
    assert.equal((await f.shared()).length, 1)
    assert.equal(f.stages.durable, 0)
  })
})

runDatabaseTest('a forgotten source never exposes a filed marker to a concurrent sealer', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await f.nominate()
    const checkpoint = consolidationCheckpoint(pool, f.payload)
    await checkpoint.select([], async () => [])
    await prisma.thought.update({ where: { id: s.thoughts.financeRoom }, data: {
      metadata: { memory_source_forgotten: true, source_run_id: f.run.id }, deletedAt: new Date(),
    } })
    const result = await checkpoint.file([], async () => assert.fail('forgotten run filed'))
    assert.equal(result.skippedReason, 'memory_source_forgotten')
    await savePracticeBatch(prisma, f.payload)([], [], true)
    assert.equal((await f.reviews())[0]?.sourceDigest, null)
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: 'memory-practice-review:' + f.run.id } }), 0)
    await f.execute([])
    assert.deepEqual(await f.reviews(), [])
  })
})

for (const path of ['sweep', 'late consolidation']) {
  runDatabaseTest('unsealed expiry releases only unassessed keys through ' + path, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      await f.nominate()
      const [row] = await f.reviews()
      assert.ok(row?.expiresAt && row.expiresAt > row.createdAt)
      assert.ok(row.expiresAt.getTime() - row.createdAt.getTime() < 25 * 3600_000)
      if (path === 'sweep') {
        await prisma.run.update({ where: { id: f.run.id }, data: { status: 'cancelled', finishedAt: new Date(0) } })
      }
      assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: 'memory-run-consolidate:' + f.run.id } }), 0)
      await prisma.teamPracticeReview.update({ where: { id: row.id }, data: { expiresAt: new Date(0) } })
      if (path === 'sweep') await Promise.all([sweepExpiredPracticeReviews(prisma), sweepExpiredPracticeReviews(prisma)])
      else await f.execute(['share'])
      assert.deepEqual(await f.reviews(), [])
      const next = await scenario(prisma, pool, s)
      await next.nominate()
      await next.execute(['private'])
      assert.equal(next.states.length, 1)
      await prisma.teamPracticeReview.updateMany({ where: { runId: next.run.id }, data: { expiresAt: new Date(0) } })
      await sweepExpiredPracticeReviews(prisma)
      const replay = await scenario(prisma, pool, s)
      await replay.nominate()
      assert.deepEqual(await replay.reviews(), [])
      assert.equal((await next.reviews())[0]?.decision, 'private')
    })
  })
}

for (const phase of ['publication', 'renewal', 'acquisition']) {
  runDatabaseTest('deadline is checked after the row lock wait during ' + phase, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      await f.nominate()
      await f.execute([], { phase: 'consolidate' })
      const [row] = await f.reviews()
      assert.ok(row)
      const lock = await pool.connect()
      let release: Promise<void> | undefined
      const block = async () => {
        await lock.query(`UPDATE team_practice_reviews SET expires_at=clock_timestamp()+interval '1.5 seconds'
          WHERE id=$1`, [row.id])
        await lock.query('BEGIN')
        const { rows: [owner] } = await lock.query('SELECT pg_backend_pid() AS pid')
        await lock.query('SELECT id FROM team_practice_reviews WHERE id=$1 FOR UPDATE', [row.id])
        release = (async () => {
          try {
            let blocked = false
            for (let i = 0; i < 50; i++) {
              const { rowCount } = await pool.query(`SELECT 1 FROM pg_stat_activity
                WHERE $1=ANY(pg_blocking_pids(pid)) AND query LIKE '%team_practice_reviews%'`, [owner.pid])
              if (rowCount) { blocked = true; break }
              await delay(20)
            }
            assert.ok(blocked)
            const { rows: [status] } = await lock.query(`SELECT expires_at > clock_timestamp() AS live
              FROM team_practice_reviews WHERE id=$1`, [row.id])
            assert.ok(status.live)
            await lock.query('SELECT pg_sleep(1.6)')
          } finally { await lock.query('COMMIT') }
        })()
        void release.catch(() => undefined)
      }
      try {
        if (phase === 'publication') {
          const client = prisma.$extends({ query: { thought: { async create({ args, query }) {
            const thought = await query(args)
            await block()
            return thought
          } } } }) as unknown as PrismaClient
          await f.execute(['share'], { phase: 'review', client })
          await release
          assert.ok(release)
          assert.equal((await f.reviews())[0]?.decision, 'private')
          assert.deepEqual(await f.shared(), [])
          assert.deepEqual(f.embeddings, [])
        } else if (phase === 'acquisition') {
          const client = prisma.$extends({ query: { teamPracticeReview: { async findMany({ args, query }) {
            const rows = await query(args)
            await block()
            return rows
          } } } }) as unknown as PrismaClient
          await assert.rejects(f.execute(['share'], { phase: 'review', client }), /deferred/)
          await release
          assert.ok(release)
          assert.equal((await f.reviews())[0]?.claimOwner, null)
          assert.deepEqual(f.states, [])
          await sweepExpiredPracticeReviews(prisma)
          assert.equal((await f.reviews())[0]?.reason, 'deadline_elapsed')
        } else {
          const owned = await prisma.teamPracticeReview.update({ where: { id: row.id },
            data: { claimedAt: new Date(), claimOwner: f.run.id } })
          await block()
          const renewed = await renewPracticeClaim(prisma, owned)
          await release
          assert.equal(renewed, 0)
        }
      } finally {
        await release?.catch(() => undefined)
        await lock.query('ROLLBACK')
        lock.release()
      }
    })
  })
}

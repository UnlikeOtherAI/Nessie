import assert from 'node:assert/strict'
import { PgQueueProvider } from '@nessie/runtime'
import { forgetThoughtOfRecord, thoughtRecordId, rememberRequestHash } from '@nessie/memory'
import type { PrismaClient } from '@prisma/client'
import { practiceSourceDigest } from '../../src/run/team-practice-source.js'
import { renewPracticeClaim, sweepExpiredPracticeReviews } from '../../src/run/team-practice-lease.js'
import { runDatabaseTest } from './support.js'
import { withSeed } from './memory-gating-fixture.js'
import { scenario, initial, revised, method } from './memory-team-practice-fixture.js'

const conflict = () => Object.assign(new Error('serialization failure'), { code: 'P2034' })

for (const stop of ['reserved', 'filing', 'filed', 'sealed']) {
  runDatabaseTest('consolidation resumes after interruption at ' + stop, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      await f.nominate()
      await prisma.message.create({ data: { threadId: f.run.threadId, agentId: s.agentId, role: 'assistant',
        content: 'I checked the form.', clientMessageId: 'run-reply:' + f.run.id } })
      let failures = 0
      let inserts = 0
      const client = prisma.$extends({ query: {
        teamPracticeReview: { async updateMany({ args, query }) {
          if (stop === 'filed' && args.data.sourceDigest) { failures++; throw conflict() }
          return query(args)
        } },
        memoryConsolidationProgress: { async updateMany({ args, query }) {
          if (stop === 'sealed' && args.data.stage === 'complete') { failures++; throw conflict() }
          return query(args)
        } },
      } }) as unknown as PrismaClient
      const seen = new WeakSet()
      pool.on('acquire', db => {
        if (seen.has(db)) return
        seen.add(db)
        const query = db.query.bind(db)
        db.query = ((sql: string, ...params: unknown[]) => {
          if (!failures && typeof sql === 'string' && (
            (stop === 'reserved' && sql.includes('SELECT stage, candidates')) ||
            (stop === 'filing' && sql.includes('INSERT INTO thoughts') && ++inserts === 2))) {
            failures++
            throw conflict()
          }
          return Reflect.apply(query, db, [sql, ...params])
        }) as typeof db.query
      })
      const room = () => prisma.thought.findMany({ where: { organizationId: s.organizationId,
        audienceType: 'channel', metadata: { path: ['source_run_id'], equals: f.run.id } }, orderBy: { id: 'asc' } })
      const state = () => prisma.memoryConsolidationProgress.findUniqueOrThrow({ where: { runId: f.run.id } })
      const options = { phase: 'consolidate', automatic: revised } as const
      await assert.rejects(f.execute([], { ...options, client }), /serialization failure/)
      assert.equal(failures, stop === 'filed' ? 3 : 1)
      assert.equal((await state()).stage, stop === 'filing' ? 'reserved' : stop)
      if (stop === 'reserved') await prisma.memoryConsolidationProgress.update({
        where: { runId: f.run.id }, data: { startedAt: new Date(0) },
      })
      const receipt = (await f.reviews())[0]
      assert.ok(receipt?.expiresAt, 'even an interrupted reservation must give explicit nominations a deadline')
      if (stop !== 'sealed') {
        await f.execute([], { phase: 'review' })
        assert.deepEqual(f.states, [])
        assert.equal((await f.reviews())[0]?.decision, 'pending')
      }
      const before = await room()
      assert.equal(before.length, ['reserved', 'filing'].includes(stop) ? 0 : 2)
      await f.execute([], { ...options, automatic: { ...initial, title: 'A fresh extraction would be wrong' } })
      const saved = await room()
      assert.equal(saved.length, stop === 'reserved' ? 1 : 2)
      assert.ok(saved.some(row => row.memoryType === 'episodic'))
      if (stop !== 'reserved') assert.ok(saved.some(row => row.content === revised.body))
      if (before.length) assert.deepEqual(saved, before)
      const complete = await state()
      assert.deepEqual([complete.stage, complete.candidates], ['complete', null])
      await f.execute([], options)
      assert.deepEqual(await room(), saved)
      assert.equal(f.stages.extracted, stop === 'reserved' ? 0 : 1)
      const rows = await f.reviews()
      assert.equal(rows.length, saved.length)
      assert.ok(rows.every(row => row.expiresAt && row.sourceDigest))
      assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: 'memory-practice-review:' + f.run.id } }), 1)
      await f.execute(['share', 'share'], { phase: 'review' })
      assert.equal((await f.shared()).length, rows.length)
    })
  })
}

for (const skip of ['failed', 'cancelled', 'disabled', 'withheld'] as const) {
  runDatabaseTest('unassessed explicit draft releases its key when ' + skip, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      await f.nominate()
      if (skip === 'withheld') await prisma.safeguardingCase.create({ data: {
        organizationId: s.organizationId, teamId: s.teamId, threadId: f.run.threadId, channelId: s.financeRoomId,
        memberUserId: s.ceoId, reason: 'test', openedByRunId: f.run.id, withheld: true,
      } })
      else if (skip === 'disabled') await prisma.agent.update({ where: { id: s.agentId }, data: { memoryEnabled: false } })
      else await prisma.run.update({ where: { id: f.run.id }, data: { status: skip } })
      await f.execute([])
      assert.deepEqual(await f.reviews(), [])
      const next = await scenario(prisma, pool, s)
      await next.nominate()
      await next.execute(['share'])
      assert.equal((await next.shared()).length, 1)
    })
  })
}

runDatabaseTest('dead queue delivery is reconciled by concurrent sweeps', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await f.nominate()
    await f.execute([], { phase: 'consolidate' })
    const queue = new PgQueueProvider(pool, { listener: {} as never })
    // Isolate this claim loop from jobs left by unrelated fixtures.
    const topic = 'memory.practice.review.' + f.run.id
    const where = { idempotencyKey: 'memory-practice-review:' + f.run.id }
    await prisma.queueJob.update({ where, data: { topic } })
    const client = prisma.$extends({ query: { agent: { async findUnique() {
      throw Object.assign(new Error('temporary connection fault'), { code: 'P2024' })
    } } } }) as unknown as PrismaClient
    for (let i = 0; i < 3; i++) {
      const job = await queue['claimNextJob'](topic)
      assert.ok(job)
      await assert.rejects(f.execute([], { phase: 'review', client }), /temporary connection fault/)
      assert.equal(await queue.nack(job, 'temporary connection fault'), true)
    }
    assert.equal(await queue['claimNextJob'](topic), null)
    assert.equal((await prisma.queueJob.findUniqueOrThrow({ where })).status, 'dead')
    await sweepExpiredPracticeReviews(prisma)
    assert.equal((await f.reviews())[0]?.decision, 'pending')
    await prisma.teamPracticeReview.updateMany({ where: { runId: f.run.id }, data: { expiresAt: new Date(0) } })
    await Promise.all([sweepExpiredPracticeReviews(prisma), sweepExpiredPracticeReviews(prisma)])
    const [row] = await f.reviews()
    assert.deepEqual([row?.decision, row?.reason, row?.retries], ['private', 'deadline_elapsed', 0])
    assert.deepEqual(await f.shared(), [])
  })
})

for (const phase of ['heartbeat', 'verdict', 'revision', 'publication']) {
  runDatabaseTest('an expired lease cannot authorize ' + phase, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      await f.nominate()
      const expire = async () => {
        const [row] = await f.reviews()
        assert.ok(row?.claimOwner)
        await prisma.teamPracticeReview.update({ where: { id: row.id }, data: { claimedAt: new Date(0) } })
        if (phase === 'heartbeat') await renewPracticeClaim(prisma, row)
      }
      const client = prisma.$extends({ query: { thought: { async create({ args, query }) {
        const thought = await query(args)
        if (phase === 'publication') await expire()
        return thought
      } } } }) as unknown as PrismaClient
      await f.execute(phase === 'revision' ? ['revise', 'share'] : ['share'], { client,
        beforeSave: ['heartbeat', 'verdict'].includes(phase) ? expire : undefined,
        infer: async (_, data) => {
          if (!Object.hasOwn(data as object, 'reason')) return method
          await expire()
          return revised
        } })
      const rows = await f.reviews()
      assert.deepEqual(rows.map(row => row.decision), ['private'])
      if (phase === 'publication') assert.ok(rows[0]?.approvedBinding)
      else assert.equal(rows[0]?.approvedBinding, null)
      assert.deepEqual(await f.shared(), [])
      assert.deepEqual(f.embeddings, [])
    })
  })
}

runDatabaseTest('legacy project attribution reaches stamped derivatives only in the selected team', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await f.nominate()
    await f.execute(['share'])
    const root = await prisma.thought.create({ data: {
      organizationId: s.organizationId, projectId: s.financeProjectId, teamId: null,
      audienceType: 'channel', audienceId: s.financeRoomId, ownerType: 'agent', ownerId: s.agentId,
      content: 'Legacy private source', contentHash: f.run.id, metadata: { source_message_id: f.message.id,
        remember_admission: 'admitted', remember_agent_id: s.agentId },
    } })
    const other = await prisma.thought.findUniqueOrThrow({ where: { id: s.thoughts.otherTeam } })
    await prisma.thought.update({ where: { id: other.id }, data: { projectId: s.financeProjectId,
      metadata: { memory_origin: 'post_run_consolidation', source_message_ids: [f.message.id] } } })
    assert.equal(await forgetThoughtOfRecord({ cohortAgentId: s.agentId, organizationId: s.organizationId,
      teamId: s.teamId, userId: null, recordId: thoughtRecordId(root.id) }, pool), 1)
    assert.deepEqual(await f.shared(), [])
    assert.equal((await prisma.thought.findUniqueOrThrow({ where: { id: other.id } })).deletedAt, null)
  })
})

runDatabaseTest('snapshot order is independent of locale', () => {
  const entries = ['a', 'Z'].map(id => ({ id, content: 'sample' }))
  assert.equal(practiceSourceDigest(entries), rememberRequestHash([['Z', 'sample', null], ['a', 'sample', null]]))
})

runDatabaseTest('a dead consolidation cannot strand private plans or unbounded explicit drafts', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    for (const reserved of [false, true]) {
      const f = await scenario(prisma, pool, s)
      await f.nominate(reserved ? revised : initial)
      const runId = f.run.id
      if (reserved) {
        const client = prisma.$extends({ query: { teamPracticeReview: { async updateMany() {
          throw conflict()
        } } } }) as unknown as PrismaClient
        await assert.rejects(f.execute([], { phase: 'consolidate', client }), /serialization failure/)
        await prisma.memoryConsolidationProgress.update({ where: { runId }, data: { startedAt: new Date(0) } })
        await prisma.teamPracticeReview.updateMany({ where: { runId }, data: { expiresAt: new Date(0) } })
      }
      await prisma.queueJob.create({ data: { status: 'dead', payload: {}, topic: 'memory.run.consolidate',
        idempotencyKey: 'memory-run-consolidate:' + runId } })
      await sweepExpiredPracticeReviews(prisma)
      assert.deepEqual(await f.reviews(), [])
      if (reserved) {
        const state = await prisma.memoryConsolidationProgress.findUniqueOrThrow({ where: { runId } })
        assert.deepEqual([state.stage, state.candidates], ['complete', null])
      }
    }
  })
})

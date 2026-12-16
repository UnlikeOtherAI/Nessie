import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { learningMetadataOf } from '@nessie/memory'
import type { PrismaClient } from '@prisma/client'
import { decideMemoryMerge, refreshRepeatedMemory } from '../../../packages/memory/src/consolidation-filing.js'
import { runDatabaseTest } from './support.js'
import { withSeed } from './memory-gating-fixture.js'
import { scenario, body, initial, revised, vector } from './memory-team-practice-fixture.js'

const conflict = () => Object.assign(new Error('serialization'), { code: 'P2034' })

runDatabaseTest('only the persisted batch drains, without replaying extraction or room filing', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await f.nominate(initial)
    const additional = [{ ...initial, title: 'Count effects', body: body('Count the records after retrying.') }]
    const options = { phase: 'consolidate', automatic: revised, additional } as const
    await Promise.all([f.execute([], options), f.execute([], options)])
    const rows = await f.reviews()
    assert.equal(rows.length, 3)
    assert.ok(rows.every(row => row.decision === 'pending' && row.sourceDigest && row.expiresAt))
    assert.deepEqual(f.states, [])
    const jobs = await prisma.queueJob.findMany({ where: { topic: 'memory.practice.review',
      idempotencyKey: 'memory-practice-review:' + f.run.id } })
    assert.deepEqual(jobs.map(job => job.payload), [JSON.parse(JSON.stringify(f.payload))])
    const room = () => prisma.thought.findMany({ where: { organizationId: s.organizationId,
      audienceType: 'channel' }, orderBy: { id: 'asc' } })
    const saved = await room()
    assert.ok(saved.length >= 2)
    const client = prisma.$extends({ query: { thought: {
      async create() { throw conflict() },
    } } }) as unknown as PrismaClient
    await assert.rejects(f.execute(['share', 'private', 'private'], { phase: 'review', client }), /deferred/)
    await f.execute([], { phase: 'consolidate', automatic: { ...initial, title: 'A paraphrase' } })
    await f.execute([], { phase: 'review' })
    assert.deepEqual(f.stages, { durable: 1, extracted: 1 })
    assert.deepEqual(await room(), saved)
    assert.equal((await f.reviews()).length, 3)
    assert.equal(f.states.length, 3)
    assert.equal((await f.shared()).length, 1)
  })
})

for (const kind of ['procedure', 'template', 'example'] as const) {
  runDatabaseTest('memory_save preserves method kind and counts each distinct repeat once: ' + kind, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      await f.save(kind, initial.body)
      const saved = await prisma.thought.findFirstOrThrow({ where: { organizationId: s.organizationId,
        content: initial.body } })
      assert.equal((saved.metadata as Record<string, unknown>).kind, kind)
      for (const runId of [f.run.id, 'a', 'a', 'b', 'a']) {
        await refreshRepeatedMemory(pool, { thoughtId: saved.id, runId, importance: 0.8 })
      }
      const row = await prisma.thought.findUniqueOrThrow({ where: { id: saved.id } })
      assert.equal((row.metadata as Record<string, unknown>).repeat_count, 3)
      await pool.query(`UPDATE thoughts SET embedding=$2::vector, embedding_model='test',
        metadata=(metadata - 'kind') || jsonb_build_object('learning', jsonb_build_object('kind',$3::text))
        WHERE id=$1`, [saved.id, JSON.stringify(vector), kind])
      const merge = await decideMemoryMerge(pool, { kind, about: null, audienceId: saved.audienceId!,
        audienceType: saved.audienceType!, cardSlot: null, embedding: vector, embeddingModel: 'test',
        teamId: s.teamId, organizationId: s.organizationId })
      assert.deepEqual(merge, { action: 'update', thoughtId: saved.id })
      await pool.query("UPDATE thoughts SET metadata=metadata - 'learning' WHERE id=$1", [saved.id])
      const unstamped = await decideMemoryMerge(pool, { kind, about: null, audienceId: saved.audienceId!,
        audienceType: saved.audienceType!, cardSlot: null, embedding: vector, embeddingModel: 'test',
        teamId: s.teamId, organizationId: s.organizationId })
      assert.deepEqual(unstamped, kind === 'procedure' ? merge : { action: 'insert' })
    })
  })
}

runDatabaseTest('a duplicate delivery cannot take over a live reviewer', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await f.nominate()
    t.mock.timers.enable({ apis: ['setInterval'] })
    let owner: string | null = null
    await f.execute(['share'], { beforeSave: async () => {
      const [row] = await f.reviews()
      assert.ok(row?.claimOwner && row.claimedAt)
      // A still-live claim can renew. An expired claim cannot be revived.
      const previous = new Date(Date.now() - 240_000)
      await prisma.teamPracticeReview.update({ where: { id: row.id }, data: { claimedAt: previous } })
      t.mock.timers.tick(60_000)
      for (let i = 0; i < 100; ++i) {
        if ((await f.reviews())[0]?.claimedAt?.getTime() !== previous.getTime()) break
        await delay(10)
      }
      assert.ok((await f.reviews())[0]!.claimedAt! > previous)
      await assert.rejects(f.execute([], { phase: 'review' }), /deferred/)
      assert.equal((await f.reviews())[0]?.claimOwner, row.claimOwner)
      owner = row.claimOwner
    } })
    assert.ok(owner)
    assert.equal((await f.reviews())[0]?.decision, 'share')
    assert.deepEqual(f.states, [initial])
  })
})

for (const failures of [1, 3]) {
  runDatabaseTest('rewrite insert interruption is bounded and never repeats inference: ' + failures, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      await f.nominate()
      const drafts: unknown[] = []
      const client = prisma.$extends({ query: { teamPracticeReview: { async createMany({ args, query }) {
        const row = [args.data].flat()[0]
        if (row?.attempt === 1) {
          drafts.push(row.draft)
          if (drafts.length <= failures) throw conflict()
        }
        return query(args)
      } } } }) as unknown as PrismaClient
      await f.execute(['revise', 'share'], { client })
      await f.execute([], { phase: 'review' })
      assert.equal(f.rewrites.length, 1)
      assert.deepEqual(drafts, Array(Math.min(failures + 1, 3)).fill(revised))
      const rows = await f.reviews()
      assert.ok(rows.every(row => !row.claimedAt && !row.claimOwner))
      assert.deepEqual(rows.map(row => row.decision), failures === 1 ? ['revise', 'share'] : ['private'])
      if (failures === 3) assert.equal(rows[0]?.reason, 'rewrite_interrupted')
    })
  })
}

for (const code of ['40001', '40P01', 'retry_limit', 'deadline_elapsed']) {
  runDatabaseTest('publication conflicts respect the durable budget: ' + code, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      await f.nominate()
      await f.execute([], { phase: 'consolidate' })
      let calls = 0
      const client = prisma.$extends({ query: { thought: { async create({ args, query }) {
        calls++
        if (code === 'retry_limit') throw conflict()
        if (calls < 2) throw Object.assign(new Error('wrapped'), { code: 'P2010', meta: { code } })
        return query(args)
      } } } }) as unknown as PrismaClient
      const review = () => f.execute(['share'], { phase: 'review', client })
      if (code === 'deadline_elapsed') {
        await prisma.teamPracticeReview.updateMany({ where: { runId: f.run.id }, data: { expiresAt: new Date(0) } })
      } else if (code === 'retry_limit') {
        for (const count of [1, 2]) {
          await assert.rejects(review(), /deferred/)
          assert.equal((await f.reviews())[0]?.retries, count)
        }
      }
      await review()
      await review()
      const [row] = await f.reviews()
      if (code.startsWith('4')) {
        assert.equal(row?.decision, 'share')
        assert.equal(calls, 2)
      } else {
        assert.equal(row?.decision, 'private')
        assert.equal(row.reason, code)
        assert.equal(calls, code === 'retry_limit' ? 9 : 0)
        assert.deepEqual(await f.shared(), [])
      }
    })
  })
}

for (const unobserved of [false, true]) {
  runDatabaseTest('a dependency rewrite may drop an observed tool, unobserved replacement: ' + unobserved, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      const toolName = 'ledger.v2_read'
      await prisma.toolCall.create({ data: { runId: f.run.id, agentId: s.agentId, toolName,
        inputSummary: '', success: true, startedAt: new Date() } })
      const automatic = { ...initial, body: body('Use `ledger.v2_read({})` to count records.') }
      const revision = unobserved ? { ...revised, body: body('Use `new_tool({})` to count records.') } : revised
      await f.execute(['revise_dependency', 'share'], { automatic, automaticTools: [toolName], revision })
      assert.equal(f.rewrites.length, 1)
      assert.deepEqual(f.states, unobserved ? [automatic] : [automatic, revised])
      const shared = await f.shared()
      if (unobserved) assert.deepEqual(shared, [])
      else assert.deepEqual(learningMetadataOf(shared[0]?.metadata)?.toolNames, [])
    })
  })
}

runDatabaseTest('a translated Steps heading with whitespace masks only verified calls', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await prisma.toolCall.create({ data: { runId: f.run.id, agentId: s.agentId, toolName: 'ledger.v2_read',
      inputSummary: '', success: true, startedAt: new Date() } })
    const entry = { ...initial, body: body('Use `ledger.v2_read({})`.').replace('## Steps\n', '## Kroky  \n\n') }
    assert.match(entry.body, /Kroky/)
    await f.nominate(entry)
    await f.execute(['share'])
    assert.deepEqual(f.states, [entry])
    assert.equal((await f.shared()).length, 1)
  })
})

runDatabaseTest('an unavailable extractor still queues explicit nominations exactly once', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await f.nominate()
    await f.execute(['share'], { automatic: revised, extractionFailure: true })
    await f.execute([], { automatic: revised })
    assert.deepEqual(f.states, [initial])
    assert.equal(f.stages.extracted, 1)
    assert.equal((await f.reviews()).length, 1)
    assert.equal((await f.shared()).length, 1)
  })
})

runDatabaseTest('a batch insert conflict reuses exactly the extracted proposals', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    let inserts = 0
    const client = prisma.$extends({ query: { teamPracticeReview: { async createMany({ args, query }) {
      if (++inserts === 2) throw conflict()
      return query(args)
    } } } }) as unknown as PrismaClient
    await f.execute([], { phase: 'consolidate', automatic: initial, additional: [revised], client })
    const rows = await f.reviews()
    assert.equal(rows.length, 2)
    assert.equal(inserts, 4)
    assert.equal(f.stages.extracted, 1)
    await f.execute(['private', 'private'], { phase: 'review' })
    assert.equal(f.states.length, 2)
  })
})

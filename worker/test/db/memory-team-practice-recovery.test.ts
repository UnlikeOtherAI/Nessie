import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { retireMemoryDerivations } from '@nessie/memory'
import { captureActorAuthorityReference } from '@nessie/schemas'
import { createUoaHumanAdmission } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import type { Pool } from 'pg'
import { createCanonicalUoaAuthorityFixture } from '../../../api/test/fixtures/canonical-uoa-authority.js'
import { subscribeMemoryConsolidation } from '../../src/run/memory-consolidation.js'
import { practiceVersion } from '../../src/run/team-practice-entry.js'
import { runDatabaseTest } from './support.js'
import { withSeed } from './memory-gating-fixture.js'
import { scenario, initial, revised, method, vector } from './memory-team-practice-fixture.js'

const waitForLock = async (pool: Pool) => {
  for (let i = 0; i < 100; i++) {
    const locks = await pool.query(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
      AND cardinality(pg_blocking_pids(pid)) > 0 AND query LIKE '%FROM teams%FOR NO KEY UPDATE%'`)
    if (locks.rowCount) return true
    await delay(10)
  }
  return false
}

for (const first of ['publication', 'forget']) {
  runDatabaseTest('Forget serializes with a concurrent practice, first commit: ' + first, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      await f.nominate()
      const root = await prisma.thought.create({ data: { organizationId: s.organizationId, teamId: s.teamId,
        audienceType: 'channel', audienceId: s.financeRoomId, ownerType: 'agent', ownerId: s.agentId,
        content: 'Private root', contentHash: f.run.id, metadata: { source_message_id: f.message.id } } })
      const conn = await pool.connect()
      const forget = async () => {
        await conn.query('BEGIN')
        await conn.query('UPDATE thoughts SET deleted_at=now() WHERE id=$1', [root.id])
        await retireMemoryDerivations(conn, root.id)
      }
      let waited = false
      let retirement: Promise<void> | undefined
      const client = prisma.$extends({ query: { thought: { async create({ args, query }) {
        const thought = await query(args)
        if (first === 'publication') {
          // Forget commits as soon as its own work is done. It must never wait
          // for the publisher's post-commit vector write, which needs this row.
          retirement = forget().then(async () => { await conn.query('COMMIT') })
          waited = await waitForLock(pool)
        }
        return thought
      } } } }) as unknown as PrismaClient
      try {
        let ready!: () => void
        const held = new Promise<void>(resolve => { ready = resolve })
        const publish = f.execute(['share'], { client, beforeEmbed: async () => { await retirement },
          beforeSave: async () => {
            if (first === 'forget') await forget()
            ready()
          } })
        await Promise.race([held, publish])
        if (first === 'forget') {
          waited = await waitForLock(pool)
          await conn.query('COMMIT')
        }
        await publish
        await retirement
        assert.deepEqual(f.embeddings, first === 'publication' ? [initial.body] : [])
        assert.deepEqual(await f.shared(), [])
        assert.equal(waited, true, 'the other writer waited on the common fence')
        assert.equal((await f.reviews())[0]?.decision, first === 'publication' ? 'share' : 'private')
        assert.equal((await pool.query(`SELECT id FROM thoughts WHERE team_id=$1 AND audience_type='team'
          AND embedding IS NOT NULL`, [s.teamId])).rowCount, 0)
      } finally {
        await conn.query('ROLLBACK')
        conn.release()
      }
    })
  })
}

runDatabaseTest('Forget follows a recalled source into a downstream practice', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    const root = await prisma.thought.create({ data: { organizationId: s.organizationId, teamId: s.teamId,
      audienceType: 'channel', audienceId: s.financeRoomId, ownerType: 'agent', ownerId: s.agentId,
      content: 'Different run and message', contentHash: f.run.id } })
    await prisma.thoughtRecall.create({ data: { thoughtId: root.id, requesterUserId: s.ceoId,
      channelId: s.financeRoomId, runId: f.run.id, queryText: 'test', rankPosition: 1, wasReferenced: true } })
    await f.nominate()
    await f.execute(['share'])
    assert.equal((await f.shared()).length, 1)
    await prisma.thought.update({ where: { id: root.id }, data: { deletedAt: new Date() } })
    await retireMemoryDerivations(pool, root.id)
    assert.deepEqual(await f.shared(), [])
  })
})

runDatabaseTest('hosted subscription defers unavailable custody then uses the original UOA credential', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s, true)
    await f.nominate()
    const externalOrgId = 'org-' + s.organizationId
    const externalTeamId = 'team-' + s.teamId
    await prisma.organization.update({ where: { id: s.organizationId }, data: { externalOrgId } })
    await prisma.team.update({ where: { id: s.teamId }, data: { externalOrgId, externalTeamId } })
    await prisma.user.update({ where: { id: s.ceoId }, data: { uoaSub: 'uoa-' + s.ceoId } })
    const hosted = await createCanonicalUoaAuthorityFixture(prisma, { externalOrgId,
      teams: [{ externalTeamId, name: 'Reviewers' }] }, [{ id: s.ceoId, name: 'Reviewer', role: 'owner' }])
    try {
      const uoaIdentity = hosted.identityFor(s.ceoId, externalTeamId)
      const actor = { ...f.actor, actionContext: { ...f.actor.actionContext, uoaIdentity } }
      const prepared = await hosted.prepare(actor)
      assert.ok(prepared.actorContext)
      await prisma.run.update({ where: { id: f.run.id },
        data: { authorityCapturePending: false,
          authorizationOrigin: captureActorAuthorityReference(prepared.actorContext) } })
      const deliver = async (available: boolean) => {
        let handler!: (job: unknown) => Promise<void>
        const humanAuthorityAdmission = available ? hosted.humanAuthority :
          createUoaHumanAdmission(prisma, { ...hosted.deps, assuranceResolver: undefined })
        subscribeMemoryConsolidation({ prisma, pool, personDisplays: hosted.personDisplays,
          subscribe: (_topic: string, fn: typeof handler) => { handler = fn },
          humanAuthorityAdmission, uoaAssuranceResolver: available ? hosted.deps.assuranceResolver : undefined,
          modelClient: { embeddingModel: 'test', embed: async () => vector, embedMany: async () => [vector] },
        } as never, null, { evaluate: async ({ questions }) => questions.practice
          ? { practice: { type: 'choice', choice: 'share', probabilities: Object.fromEntries(
            Object.keys(questions.practice.criteria).map(key => [key, key === 'share' ? 1 : 0])) } }
          : { durable: { type: 'choice', choice: 'nothing', probabilities: { durable: 0, nothing: 1 } } } },
        async () => method)
        await handler({ payload: { ...f.payload, uoaIdentity } })
      }
      await assert.rejects(deliver(false), /unavailable|deferred/)
      assert.equal((await f.reviews())[0]?.decision, 'pending')
      await deliver(true)
      assert.equal((await f.reviews())[0]?.decision, 'share')
      assert.equal((await f.shared()).length, 1)
    } finally { await hosted.close() }
  })
})

runDatabaseTest('pending revision and expired claim recover without a second rewrite', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await f.nominate()
    // Lose the delivery just after persisting the rewrite, before its final review.
    const client = prisma.$extends({ query: { teamPracticeReview: { async findFirst({ args, query }) {
      if (args.where?.attempt === 1) throw Object.assign(new Error('serialization'), { code: 'P2034' })
      return query(args)
    } } } }) as unknown as PrismaClient
    await assert.rejects(f.execute(['revise'], { client }), /deferred/)
    const [first, next] = await f.reviews()
    assert.ok(first && next)
    assert.deepEqual([first.decision, next.decision], ['revise', 'pending'])
    await f.execute(['share'])
    assert.equal(f.rewrites.length, 1)
    assert.deepEqual(f.states, [initial, revised])
    assert.equal((await f.shared()).length, 1)
    await f.nominate({ ...initial, title: 'Interrupted check' })
    await prisma.teamPracticeReview.updateMany({ where: { runId: f.run.id, decision: 'pending' },
      data: { decision: 'checking', claimedAt: new Date() } })
    await assert.rejects(f.execute(['share']), /deferred/)
    await prisma.teamPracticeReview.updateMany({ where: { runId: f.run.id, decision: 'checking' },
      data: { claimedAt: new Date(0) } })
    await f.execute(['share'])
    assert.equal((await f.reviews()).find(row => row.id !== first.id && row.id !== next.id)?.decision, 'private')
    assert.equal(f.states.length, 2)
  })
})

for (const failures of [1, 3]) {
  runDatabaseTest('persisted share survives serialization conflicts: ' + failures, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      await f.nominate()
      let count = 0
      const receipts: string[] = []
      const client = prisma.$extends({ query: { thought: { async create({ args, query }) {
        receipts.push((await f.reviews())[0]!.decision)
        if (++count <= failures) throw Object.assign(new Error('serialization'), { code: 'P2034' })
        return query(args)
      } } } }) as unknown as PrismaClient
      const first = f.execute(['share'], { client })
      if (failures === 3) {
        await assert.rejects(first, /deferred/)
        assert.equal((await f.reviews())[0]?.decision, 'approved')
        await f.execute([], { client })
      } else await first
      assert.deepEqual(receipts, Array(failures + 1).fill('approved'))
      assert.deepEqual(f.states, [initial])
      assert.equal((await f.shared()).length, 1)
      assert.deepEqual(f.embeddings, [initial.body])
    })
  })
}

for (const changed of ['approval binding', 'room membership']) {
  runDatabaseTest('approval recovery rechecks ' + changed, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      await f.nominate()
      const client = prisma.$extends({ query: { thought: { async create() {
        throw Object.assign(new Error('serialization'), { code: 'P2034' })
      } } } }) as unknown as PrismaClient
      await assert.rejects(f.execute(['share'], { client }), /deferred/)
      const [review] = await f.reviews()
      assert.equal(review?.decision, 'approved')
      if (changed === 'approval binding') {
        await prisma.teamPracticeReview.update({ where: { id: review.id },
          data: { draft: revised, version: practiceVersion(revised) } })
      } else {
        await prisma.channelMember.deleteMany({ where: { channelId: s.financeRoomId, userId: s.ceoId } })
      }
      await f.execute(['share'])
      assert.deepEqual(f.states, [initial])
      assert.equal((await f.reviews())[0]?.decision, 'private')
      assert.deepEqual(await f.shared(), [])
      assert.deepEqual(f.embeddings, [])
    })
  })
}

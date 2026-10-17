import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import type { ConsolidationExtractionInput } from '@nessie/memory'
import { Pool } from 'pg'
import { retrieveRelevantMemories } from '../../src/run/execute/memory.js'
import { loadLearnedMemoryService } from '../../src/run/learned-memory.js'
import { buildRunMemoryConsolidationJobPayload, executeRunMemoryConsolidationJob } from '../../src/run/memory-consolidation.js'
import { createRememberStandIn } from './remember-fixture.js'
import { runDatabaseTest } from './support.js'
import { actorContext, insertRoomThought, liveEntitlementsFor, personal, recallIn, roomContext, sameVector, shared, subjectOf, vectorFor, withSeed, type LearnedMemoryService, type Seed } from './memory-learned-fixture.js'

type Candidate = Record<string, unknown>

/** A completed run in team A's room asked by the CEO, consolidated with one scripted answer. */
const consolidatedRun = async (
  prisma: PrismaClient,
  pool: Pool,
  s: Seed,
  input: { candidates: (messageId: string) => Candidate[]; learnedMemory: LearnedMemoryService | null; text: string },
) => {
  const thread = await prisma.thread.create({ data: { channelId: s.a.roomId, title: 'learned' } })
  const asked = await prisma.message.create({
    data: { content: input.text, createdAt: new Date(Date.now() - 60_000), role: 'user', threadId: thread.id, userId: s.ceoId },
  })
  const run = await prisma.run.create({
    data: {
      agentId: s.a.agentId,
      finishedAt: new Date(),
      status: 'completed',
      threadId: thread.id,
      triggerMessageId: asked.id,
    },
  })
  // The reply is committed after finishedAt was captured, as in completion.ts.
  // Its run key and agent author prove that this episode belongs to this run.
  await prisma.message.create({
    data: {
      agentId: s.a.agentId,
      clientMessageId: `run-reply:${run.id}`,
      content: 'Noted.',
      role: 'assistant',
      threadId: thread.id,
    },
  })
  const task = await prisma.task.create({
    data: { agentId: s.a.agentId, organizationId: s.organizationId, projectId: s.a.projectId, runId: run.id, title: 'learned' },
  })
  const context = actorContext(s, s.ceoId, s.a)
  const payload = buildRunMemoryConsolidationJobPayload({
    actorContext: { ...context, actionContext: { ...context.actionContext, threadId: thread.id } },
    agentId: s.a.agentId,
    runId: run.id,
    taskId: task.id,
    threadId: thread.id,
  } as never)
  await executeRunMemoryConsolidationJob({
    candidateExtractor: async (_input: ConsolidationExtractionInput) => ({ candidates: input.candidates(asked.id) }),
    captureConfig: {
      modelClient: {
        embed: async (text: string) => vectorFor(text),
        embedMany: async (texts: string[]) => texts.map(vectorFor),
        embeddingModel: 'test-embedding',
      } as never,
      pool,
    },
    learnedMemory: input.learnedMemory,
    prisma,
  }, payload)
  return { runId: run.id }
}

type FiledThought = { audience_id: string; audience_type: string; id: string; metadata: Record<string, unknown> }
const filed = async (pool: Pool, s: Seed): Promise<FiledThought[]> => (await pool.query<FiledThought>(
  `SELECT id, audience_type::text AS audience_type, audience_id, metadata FROM thoughts
   WHERE organization_id = $1 AND metadata->>'memory_origin' = 'post_run_consolidation' ORDER BY created_at`,
  [s.organizationId],
)).rows

const ADDRESS = (messageId: string): Candidate => ({
  about: 'form of address', cardSlot: 'form_of_address', content: 'Call Petra by her first name.', importance: 0.9,
  kind: 'preference', sourceMessageIds: [messageId], subject: 'person',
})
const DEPLOYS = (messageId: string): Candidate => ({
  about: 'deploys', content: 'The developers deploy on Thursdays.', importance: 0.8, kind: 'procedure', namesPrivate: false,
  sourceMessageIds: [messageId], subject: 'other', usableInFrontOfOthers: true,
})

runDatabaseTest('admission sends each memory\'s scope keys and a preference\'s card slot, as the asker, behind a fence', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const remember = createRememberStandIn()
    const { runId } = await consolidatedRun(prisma, pool, s, {
      candidates: (id) => [ADDRESS(id), DEPLOYS(id)],
      learnedMemory: remember.service,
      text: 'Call me Petra, please. We deploy on Thursdays.',
    })
    // The preference, the procedure and the run's own experience: each admitted.
    const thoughts = await filed(pool, s)
    assert.deepEqual(thoughts.map((thought) => thought.metadata['kind']).sort(), ['experience', 'preference', 'procedure'])
    const admits = remember.requests.filter((request) => request.endpoint === 'admit')
    assert.equal(admits.length, thoughts.length)
    for (const thought of thoughts) {
      const admit = admits.find((request) => request.body.idempotencyKey === `nessie-thought:${thought.id}`)
      assert.ok(admit, `admitted ${thought.id}`)
      const sources = admit.body.sources as { source: { scopeKey: string } }[]
      assert.ok(sources.length > 0)
      assert.ok(sources.every((item) => item.source.scopeKey === `${thought.audience_type}:${thought.audience_id}`))
      assert.equal(admit.binding?.runId, runId)
      assert.equal(admit.binding?.subject, subjectOf(s.ceoId))
      assert.equal(admit.binding?.teamId, s.a.uoaTeamId)
      assert.match(String(admit.binding?.grantId), /^learn\./u)
      const fence = remember.requests.find((request) => request.endpoint === 'fence'
        && request.body.reviewId === admit.body.reviewId)
      assert.ok(fence)
      assert.equal(fence.maintenance?.teamId, s.a.uoaTeamId)
      assert.equal(fence.maintenance?.organizationId, admit.binding?.organizationId)
      assert.deepEqual(fence.body.cohort, admit.body.cohort)
      assert.deepEqual(fence.body.window, admit.body.window)
      assert.equal(thought.metadata['remember_admission'], 'admitted')
      assert.equal(typeof thought.metadata['remember_revision_id'], 'string')
    }
    const preference = admits.find((request) => (request.body.proposal as { role: string }).role === 'preference')
    assert.equal((preference?.body.proposal as { cardSlot?: string }).cardSlot, 'form_of_address')
    assert.deepEqual(preference?.body.cohort, personal(s, s.ceoId, s.a))
    assert.deepEqual((preference?.body.sources as { source: { scopeKey: string } }[])[0]?.source.scopeKey, `user:${s.ceoId}`)
    const procedure = admits.find((request) => (request.body.proposal as { role: string }).role === 'procedure')
    assert.equal((procedure?.body.proposal as { cardSlot?: string }).cardSlot, undefined)
    assert.deepEqual(procedure?.body.cohort, shared(s, s.a))
  })
})

runDatabaseTest('a failed admission waits with its thought, and the asker\'s next run admits it', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    let down = true
    const remember = createRememberStandIn({ failAdmit: () => down })
    await consolidatedRun(prisma, pool, s, {
      candidates: (id) => [DEPLOYS(id)], learnedMemory: remember.service, text: 'We deploy on Thursdays.',
    })
    const waiting = await filed(pool, s)
    assert.ok(waiting.length > 0)
    assert.ok(waiting.every((thought) => thought.metadata['remember_admission'] === 'pending'), 'the thought stays the record')
    // The service is down: the first refusal is counted and the rest waits for the next run.
    assert.deepEqual(waiting.map((thought) => thought.metadata['remember_attempts'] ?? 0).sort(), [0, 1])
    assert.equal(remember.memories.length, 0)

    down = false
    await consolidatedRun(prisma, pool, s, {
      candidates: (id) => [ADDRESS(id)], learnedMemory: remember.service, text: 'Call me Petra, please.',
    })
    const thoughts = await filed(pool, s)
    assert.equal(thoughts.length, waiting.length + 2)
    assert.ok(thoughts.every((thought) => thought.metadata['remember_admission'] === 'admitted'))
    assert.deepEqual(
      remember.memories.map((memory) => memory.recordId).sort(),
      thoughts.map((thought) => `nessie-thought:${thought.id}`).sort(),
    )
  })
})

runDatabaseTest('without NESSIE_REMEMBER_URL, or with the agent\'s memory off, everything is as it was', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    assert.equal(loadLearnedMemoryService(prisma, { env: {} }), null)
    const thoughtId = await insertRoomThought(pool, s, s.a, 'Stand-ups are at nine.')
    const recall = await recallIn(prisma, pool, s, { team: s.a, userId: s.devId })
    assert.equal(recall.learnedContext, null)
    // The recall run setup made before this step, with no service to hand.
    const before = await retrieveRelevantMemories(
      { prisma, searchConfig: { modelClient: { embed: async () => sameVector() }, pool } } as never,
      roomContext(s, s.a),
      { actorContext: actorContext(s, s.devId, s.a) } as never,
      'how do we work',
      await liveEntitlementsFor(prisma, s, s.devId, s.a),
    )
    assert.deepEqual(recall.memories.map((memory) => memory.id), before.map((memory) => memory.id))
    assert.ok(recall.memories.some((memory) => memory.id === thoughtId))

    // A service set up, but the agent's memory is off: nothing is asked or marked.
    await prisma.agent.update({ data: { memoryEnabled: false }, where: { id: s.a.agentId } })
    const remember = createRememberStandIn()
    const off = await recallIn(prisma, pool, s, { learnedMemory: remember.service, team: s.a, userId: s.devId })
    assert.equal(off.learnedContext, null)
    await consolidatedRun(prisma, pool, s, {
      candidates: (id) => [DEPLOYS(id)], learnedMemory: remember.service, text: 'We deploy on Thursdays.',
    })
    assert.equal(remember.requests.length, 0)
    assert.ok((await filed(pool, s)).every((thought) => thought.metadata['remember_admission'] === undefined))
  })
})

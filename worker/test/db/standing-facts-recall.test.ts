import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import type { Pool } from 'pg'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { buildMemoryContext, recallMemories, retrieveRunRecall } from '../../src/run/execute/memory.js'
import { isStandingFact } from '../../src/run/execute/standing-facts.js'
import { buildRunMemoryConsolidationJobPayload, executeRunMemoryConsolidationJob }
  from '../../src/run/memory-consolidation.js'
import { askerPayload, devRoom, paHome, roomRun, vector, withSeed, type Room, type Seed } from './memory-gating-fixture.js'
import { runDatabaseTest } from './support.js'

/**
 * A person's standing facts at the one place recalled content enters a run
 * (docs/standards/agent-memories.md → "Standing facts"). The question is
 * always "spend", which no fact here resembles, in a room that holds more
 * memories about spend than recall keeps: a fact that comes back was read by
 * key.
 */

/** Unrelated to every question: along a direction no question is embedded on. */
const elsewhere = (): number[] => [0, 0, 1, ...Array<number>(EMBEDDING_DIMENSIONS - 3).fill(0)]

/** A direction of the text's own, never the question's: what the consolidation job embeds its memories along. */
const apart = (text: string): number[] => {
  const vector = Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  vector[3 + (createHash('sha256').update(text).digest().readUInt32BE(0) % (EMBEDDING_DIMENSIONS - 3))] = 1
  return vector
}

const fileFact = async (pool: Pool, s: Seed, input: {
  about: string
  audience?: { id: string; type: 'channel' | 'user' }
  content: string
  embedding?: number[]
  metadata?: Record<string, unknown>
  /** Another team's project and team, for a fact that is not this team's. */
  owner?: { projectId: string; teamId: string }
  roomId?: string
}): Promise<string> => {
  const id = randomUUID()
  const audience = input.audience ?? { id: s.devRoomId, type: 'channel' as const }
  await pool.query(
    `INSERT INTO thoughts (
       id, content, content_hash, embedding, owner_id, owner_type, audience_type, audience_id, organization_id,
       project_id, team_id, visibility, sensitivity_tier, importance, metadata, embedding_model, dims, created_at,
       updated_at
     ) VALUES (
       $1, $2, $3, $4::vector, $5, 'agent'::"ThoughtOwnerType", $6::text::"ThoughtAudienceType", $7, $8, $9, $10,
       $11::"ThoughtVisibility", 'normal', 0.6, $12::jsonb, 'test-embedding', $13, now(), now()
     )`,
    [id, input.content, `hash-${id}`, `[${(input.embedding ?? elsewhere()).join(',')}]`, s.agentId, audience.type,
      audience.id, s.organizationId, input.owner?.projectId ?? s.projectId, input.owner?.teamId ?? s.teamId,
      audience.type === 'user' ? 'private' : 'channel',
      JSON.stringify({ kind: 'knowledge', subject: 'person', subject_user_id: input.about, ...input.metadata }),
      EMBEDDING_DIMENSIONS],
  )
  await pool.query(
    `INSERT INTO thought_disclosure_sources (
       id, thought_id, organization_id, source_channel_id, source_author_user_id, created_at
     ) VALUES (gen_random_uuid(), $1, $2, $3, $4, now())`,
    [id, s.organizationId, input.roomId ?? s.devRoomId, input.about],
  )
  return id
}

/** More memories about the question than recall keeps, so the search's five are never a fact it reached. */
const crowdTheSearch = async (pool: Pool, s: Seed): Promise<void> => {
  for (let index = 0; index < 6; index += 1) {
    await fileFact(pool, s, { about: s.cfoId, content: `Spend note ${index}.`, embedding: vector(),
      metadata: { subject: 'other' } })
  }
}

const recallAs = async (prisma: PrismaClient, pool: Pool, s: Seed, room: Room, userId: string,
  options: { sink?: ReturnType<typeof createConsumedSourceSink>; windowTokens?: number } = {}) => {
  const context = roomRun(s, room, options.sink ?? createConsumedSourceSink())
  return retrieveRunRecall(
    { prisma, searchConfig: { modelClient: { embed: async () => vector(), embeddingModel: 'test-embedding' }, pool } } as never,
    { ...context, run: { ...context.run, modelContextWindowTokens: options.windowTokens ?? 200_000 } } as never,
    await askerPayload(prisma, s, userId) as never,
    'spend',
    { kind: 'local', organizationId: s.organizationId, userId },
  )
}

const standingIds = (recalled: { memories: Array<{ id: string }> }): string[] =>
  recalled.memories.filter(isStandingFact).map((memory) => memory.id)

runDatabaseTest('a fact a person stated about themselves is loaded for them, in its room, whatever they ask', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    await crowdTheSearch(pool, s)
    const fact = await fileFact(pool, s, { about: s.devId, content: 'Is away from 15:00 to 17:00 every day.' })
    const sink = createConsumedSourceSink()
    const recalled = await recallAs(prisma, pool, s, devRoom(s), s.devId, { sink })
    // The five the search kept first, then the fact no question found.
    assert.equal(recalled.memories.length, 6)
    assert.equal(recalled.memories.at(-1)?.id, fact)
    assert.deepEqual(standingIds(recalled), [fact])
    assert.match(buildMemoryContext({ memories: recalled.memories }).text ?? '',
      new RegExp(`6\\. About the person asking: Is away from 15:00 to 17:00 every day\\. \\[memory ${fact}\\]`, 'u'))
    assert.ok(sink.list().some((scope) => scope.scopeId === s.devRoomId), 'what the block holds is a source of the run')

    // Both people have their own facts in the same room. A legacy item with no
    // subject ID stays out of the keyed lane even when its author is known.
    const conflicting = await fileFact(pool, s, { about: s.ceoId, content: 'Is available from 15:00 to 17:00.' })
    const legacy = await fileFact(pool, s, { about: s.devId, content: 'Keeps archival editions.' })
    await pool.query("UPDATE thoughts SET metadata = metadata - 'subject_user_id' WHERE id = $1", [legacy])
    const dev = await recallAs(prisma, pool, s, devRoom(s), s.devId)
    const ceo = await recallAs(prisma, pool, s, devRoom(s), s.ceoId)
    assert.deepEqual(standingIds(dev), [fact])
    assert.deepEqual(standingIds(ceo), [conflicting])
    for (const result of [dev, ceo]) {
      assert.equal(result.memories.some(memory => memory.id === legacy), false)
      assert.equal(result.memories.filter(memory => !isStandingFact(memory)).length, 5)
    }
    const use = await prisma.thoughtRecall.count({ where: { thoughtId: { in: [fact, conflicting, legacy] },
      appliedAt: { not: null } } })
    assert.equal(use, 0)
    t.diagnostic(JSON.stringify({ family: 'K10', allowed: [fact, conflicting], legacy,
      denied: [[conflicting, legacy], [fact, legacy]], rankedEach: 5, applied: use }))
  })
})

runDatabaseTest('a standing fact follows the search it sits beside: its room, its team, the person\'s own home', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    await crowdTheSearch(pool, s)
    const inFinance = await fileFact(pool, s, { about: s.ceoId, content: 'Can approve spend up to 2,000 EUR.',
      audience: { id: s.financeRoomId, type: 'channel' }, roomId: s.financeRoomId })
    const own = await fileFact(pool, s, { about: s.ceoId, content: 'Prefers trains to flights.',
      audience: { id: s.ceoId, type: 'user' }, metadata: { kind: 'preference' }, roomId: s.ceoPaDmId })
    const other = (await pool.query('SELECT project_id, team_id FROM thoughts WHERE id = $1', [s.thoughts.otherTeam]))
      .rows[0] as { project_id: string; team_id: string }
    const otherTeam = await fileFact(pool, s, { about: s.ceoId, content: 'Works from Lisbon.',
      audience: { id: s.ceoId, type: 'user' }, owner: { projectId: other.project_id, teamId: other.team_id },
      roomId: s.ceoPaDmId })

    // Rule 3 holds for a fact read by key: the developers room loads nothing said in finance, or kept as the
    // person's own, even for the person it is about.
    assert.deepEqual(standingIds(await recallAs(prisma, pool, s, devRoom(s), s.ceoId)), [])
    // Their own home reaches what they may open in this team, and never another team's.
    const home = standingIds(await recallAs(prisma, pool, s, paHome(s.ceoPaDmId), s.ceoId))
    assert.deepEqual([...home].sort(), [inFinance, own].sort())
    assert.ok(!home.includes(otherTeam))
  })
})

runDatabaseTest('only a live fact or preference about the person counts, and a small block may hold none', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    await crowdTheSearch(pool, s)
    const fact = await fileFact(pool, s, { about: s.devId, content: 'Uses a wheelchair.' })
    await fileFact(pool, s, { about: s.devId, content: 'Chose the canvas bag.', metadata: { kind: 'decision' } })
    await fileFact(pool, s, { about: s.devId, content: 'Reply in English.',
      metadata: { card_slot: 'language', kind: 'preference' } })
    await fileFact(pool, s, { about: s.devId, content: 'Hidden.', metadata: { suppressed: true } })
    await fileFact(pool, s, { about: s.devId, content: 'About nobody in particular.', metadata: { subject: 'other' } })
    const forgotten = await fileFact(pool, s, { about: s.devId, content: 'No longer true.' })
    await pool.query('UPDATE thoughts SET deleted_at = now() WHERE id = $1', [forgotten])
    assert.deepEqual(standingIds(await recallAs(prisma, pool, s, devRoom(s), s.devId)), [fact])

    // Twelve more, each as long as an entry may be: a 240-token block keeps what the search put in it and
    // gives the facts only what is left.
    const ranked = (recalled: { memories: Array<{ id: string }> }): string[] =>
      recalled.memories.filter((memory) => !isStandingFact(memory)).map((memory) => memory.id)
    const before = await recallAs(prisma, pool, s, devRoom(s), s.devId, { windowTokens: 16_000 })
    for (let index = 0; index < 12; index += 1) {
      await fileFact(pool, s, { about: s.devId, content: `Standing fact ${index}: ${'detail '.repeat(40)}` })
    }
    const small = await recallAs(prisma, pool, s, devRoom(s), s.devId, { windowTokens: 16_000 })
    assert.deepEqual(ranked(small), ranked(before), 'no ranked memory is displaced')
    assert.ok(standingIds(small).length < 13, 'the budget, not the store, bounds the block')
    const large = await recallAs(prisma, pool, s, devRoom(s), s.devId)
    assert.ok(standingIds(large).length > standingIds(small).length)
  })
})

runDatabaseTest('a search the person asked for returns what it found, not their standing facts', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    await crowdTheSearch(pool, s)
    await fileFact(pool, s, { about: s.devId, content: 'Is away from 15:00 to 17:00 every day.' })
    const payload = await askerPayload(prisma, s, s.devId)
    const found = await recallMemories(
      { prisma, searchConfig: { modelClient: { embed: async () => vector(), embeddingModel: 'test-embedding' }, pool } } as never,
      roomRun(s, devRoom(s), createConsumedSourceSink()) as never,
      payload as never,
      'spend',
      { kind: 'local', organizationId: s.organizationId, userId: s.devId },
      { requestedBy: { messageId: randomUUID(), userId: s.devId } as never, standingFacts: true },
    )
    assert.deepEqual(found.standing, { facts: [], lineages: [] })
  })
})

runDatabaseTest('said in passing, filed by the real consolidation job, and loaded when the same person asks again', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    await crowdTheSearch(pool, s)
    // A completed run in the developers room: the developer asked for one thing and mentioned another.
    const thread = await prisma.thread.create({ data: { channelId: s.devRoomId, title: 'standing' } })
    const asked = await prisma.message.create({ data: { createdAt: new Date(Date.now() - 60_000), role: 'user',
      content: 'Move the review notes into the Horizon folder. I collect my kids every day, so I am away from 15:00 to 17:00.',
      threadId: thread.id, userId: s.devId } })
    const run = await prisma.run.create({ data: { agentId: s.agentId, finishedAt: new Date(), status: 'completed',
      threadId: thread.id, triggerMessageId: asked.id } })
    await prisma.message.create({ data: { agentId: s.agentId, clientMessageId: `run-reply:${run.id}`,
      content: 'Moved.', role: 'assistant', threadId: thread.id } })
    const task = await prisma.task.create({ data: { agentId: s.agentId, organizationId: s.organizationId,
      projectId: s.projectId, runId: run.id, title: 'standing' } })
    await executeRunMemoryConsolidationJob({
      // The one answer the extraction call gives: the fact as a memory of its own, about its speaker.
      candidateExtractor: async () => ({ candidates: [{ about: 'availability', importance: 0.6, kind: 'knowledge',
        content: 'Is away from 15:00 to 17:00 every day to collect their children.', sourceMessageIds: [asked.id],
        subject: 'person' }] }),
      // One direction per memory: the same vector for two would file the second as a repeat of the first.
      captureConfig: { modelClient: { embed: async (text: string) => apart(text),
        embedMany: async (texts: string[]) => texts.map(apart), embeddingModel: 'test-embedding' } as never, pool },
      learnedMemory: null,
      prisma,
    }, buildRunMemoryConsolidationJobPayload({
      actorContext: {
        actionContext: { agentId: s.agentId, channelId: s.devRoomId, effectiveUserId: s.devId, requestId: randomUUID(),
          teamId: s.teamId, threadId: thread.id },
        actor: { actorId: s.devId, actorType: 'user', roles: ['member'] },
        tenant: { channelId: s.devRoomId, organizationId: s.organizationId, projectId: s.projectId, teamId: s.teamId },
      },
      agentId: s.agentId, runId: run.id, taskId: task.id, threadId: thread.id,
    } as never))
    const filed = (await pool.query(
      `SELECT id::text AS id, audience_type::text AS audience_type, audience_id::text AS audience_id, metadata
       FROM thoughts WHERE organization_id = $1 AND metadata->>'subject' = 'person'`, [s.organizationId])).rows as
      Array<{ audience_id: string; audience_type: string; id: string; metadata: Record<string, unknown> }>
    assert.equal(filed.length, 1)
    assert.deepEqual([filed[0]!.audience_type, filed[0]!.audience_id], ['channel', s.devRoomId], 'it stays with its room')
    assert.equal(filed[0]!.metadata['subject_user_id'], s.devId)

    const recalled = await recallAs(prisma, pool, s, devRoom(s), s.devId)
    assert.deepEqual(standingIds(recalled), [filed[0]!.id])
    assert.match(buildMemoryContext({ memories: recalled.memories }).text ?? '',
      /About the person asking: Is away from 15:00 to 17:00 every day to collect their children\./u)
    assert.deepEqual(standingIds(await recallAs(prisma, pool, s, devRoom(s), s.ceoId)), [])
  })
})

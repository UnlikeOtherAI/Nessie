import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import type { ConsolidationExtractionInput } from '@nessie/memory'
import type { DecisionModelClient } from '@nessie/runtime'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { Pool } from 'pg'
import { renderProcedureMarkdown } from '@remember-ninja/learning'

import { createConsumedSourceSink, type ConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { buildMemoryContext, recallMemories, retrieveRelevantMemories, retrieveRunRecall }
  from '../../src/run/execute/memory.js'
import type { StoredConversationMessage } from '../../src/run/execute/types.js'
import { loadLearnedMemoryService, type LearnedMemoryService } from '../../src/run/learned-memory.js'
import {
  buildRunMemoryConsolidationJobPayload,
  executeRunMemoryConsolidationJob,
} from '../../src/run/memory-consolidation.js'
import { createRememberStandIn } from './remember-fixture.js'
import { runDatabaseTest } from './support.js'

/**
 * Learned recall and admission (docs/plans/2026-10-02-memory-gating-and-learning.md,
 * build step 8) through the real recall entry point, consolidation job and
 * database, with remember.ninja played by a stand-in. Team A holds a public
 * developers' room and a locked finance room only the CEO is in; team B holds
 * a room of its own. Each team's documentation agent has its memory on.
 */

const vectorFor = (text: string): number[] => {
  const vector = Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  vector[createHash('sha256').update(text).digest().readUInt32BE(0) % EMBEDDING_DIMENSIONS] = 1
  return vector
}
const sameVector = (): number[] => [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)]

type Team = { agentId: string; projectId: string; roomId: string; teamId: string; uoaTeamId: string }
type Seed = {
  a: Team
  b: Team
  ceoId: string
  devId: string
  financeRoomId: string
  organizationId: string
  uoaOrgId: string
}

const seed = async (prisma: PrismaClient, suffix: string): Promise<Seed> => {
  const ceo = await prisma.user.create({ data: { displayName: 'Petra', email: `learned-ceo-${suffix}@example.test` } })
  const dev = await prisma.user.create({ data: { displayName: 'Dev', email: `learned-dev-${suffix}@example.test` } })
  const organization = await prisma.organization.create({ data: { name: `learned-${suffix}` } })
  await prisma.organizationMember.createMany({
    data: [ceo, dev].map(({ id }) => ({ organizationId: organization.id, role: 'member', userId: id })),
  })
  const uoaOrgId = `uoa-org-${suffix}`
  const team = async (key: 'a' | 'b'): Promise<Team> => {
    const project = await prisma.project.create({ data: { name: `learned-${key}-${suffix}`, organizationId: organization.id } })
    const uoaTeamId = `uoa-team-${key}-${suffix}`
    const created = await prisma.team.create({
      data: { externalOrgId: uoaOrgId, externalTeamId: uoaTeamId, name: `learned-${key}-${suffix}`, projectId: project.id },
    })
    await prisma.teamMember.createMany({ data: [ceo, dev].map(({ id }) => ({ teamId: created.id, userId: id })) })
    await prisma.projectMember.createMany({ data: [ceo, dev].map(({ id }) => ({ projectId: project.id, userId: id })) })
    const room = await prisma.channel.create({
      data: {
        label: `developers-${key}`,
        members: { create: [ceo, dev].map(({ id }) => ({ userId: id })) },
        organizationId: organization.id,
        projectId: project.id,
        slug: `developers-${key}-${suffix.slice(0, 8)}`,
        teamId: created.id,
        type: 'standard',
        visibility: 'public',
      },
    })
    const agent = await prisma.agent.create({
      data: { memoryEnabled: true, name: `Docs ${key}`, organizationId: organization.id, teamId: created.id, visibility: 'team' },
    })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: room.id } })
    return { agentId: agent.id, projectId: project.id, roomId: room.id, teamId: created.id, uoaTeamId }
  }
  const a = await team('a')
  const b = await team('b')
  const finance = await prisma.channel.create({
    data: {
      label: 'finance',
      members: { create: { userId: ceo.id } },
      organizationId: organization.id,
      projectId: a.projectId,
      slug: `finance-${suffix.slice(0, 8)}`,
      teamId: a.teamId,
      type: 'standard',
      visibility: 'private',
    },
  })
  await prisma.agentBinding.create({ data: { agentId: a.agentId, channelId: finance.id } })
  return { a, b, ceoId: ceo.id, devId: dev.id, financeRoomId: finance.id, organizationId: organization.id, uoaOrgId }
}

const subjectOf = (userId: string): string => `uoa-subject-${userId}`

const identity = (s: Seed, userId: string, team: Team) => ({
  assuranceCredentialId: userId, organizationId: s.uoaOrgId, subject: subjectOf(userId),
  teamId: team.uoaTeamId, tokenVersion: 1,
})

const actorContext = (s: Seed, userId: string, team: Team, sessionTeam = team) => ({
  actionContext: {
    agentId: team.agentId,
    channelId: team.roomId,
    effectiveUserId: userId,
    requestId: randomUUID(),
    teamId: team.teamId,
    uoaIdentity: identity(s, userId, sessionTeam),
  },
  actor: { actorId: userId, actorType: 'user', roles: ['member'] },
  tenant: { channelId: team.roomId, organizationId: s.organizationId, projectId: team.projectId, teamId: team.teamId },
})

const recallDeps = (
  prisma: PrismaClient, pool: Pool, learnedMemory?: LearnedMemoryService | null, decisionClient?: DecisionModelClient,
) => ({
  ...(decisionClient ? { decisionClient } : {}),
  ...(learnedMemory !== undefined ? { learnedMemory } : {}),
  prisma,
  searchConfig: { modelClient: { embed: async () => sameVector(), embeddingModel: 'test-embedding' }, pool },
}) as never

const roomContext = (s: Seed, team: Team, sink = createConsumedSourceSink()) => ({
  agent: { agentKind: 'shared', id: team.agentId, systemSlug: null },
  boundAgentIds: [team.agentId],
  channel: {
    dmKey: null,
    id: team.roomId,
    organizationId: s.organizationId,
    owningTeamId: team.teamId,
    projectId: team.projectId,
    systemChannelType: null,
    teamId: team.teamId,
  },
  consumedSources: sink,
  run: { id: randomUUID(), threadId: randomUUID() },
  task: { id: randomUUID() },
}) as never

/** A run's whole recall at setup, as run setup asks for it, in one team's room. */
const recallIn = async (
  prisma: PrismaClient,
  pool: Pool,
  s: Seed,
  input: {
    conversation?: StoredConversationMessage[]
    decisionClient?: DecisionModelClient
    learnedMemory?: LearnedMemoryService | null
    prompt?: string
    sessionTeam?: Team
    sink?: ConsumedSourceSink
    team: Team
    userId: string
  },
) => retrieveRunRecall(
  recallDeps(prisma, pool, input.learnedMemory, input.decisionClient),
  roomContext(s, input.team, input.sink),
  { actorContext: actorContext(s, input.userId, input.team, input.sessionTeam) } as never,
  input.prompt ?? 'how do we work',
  { kind: 'local', organizationId: s.organizationId, userId: input.userId },
  input.conversation ? { conversation: input.conversation } : {},
).then((recall) => ({
  ...recall,
  // The learned half as the prompt's memory block renders it.
  learnedContext: buildMemoryContext({ learned: recall.learnedContext, memories: [] }).text,
}))

/** An agent's thought in a room; a `matching` one is what any question's embedding finds. */
type Room = { id: string; team: Team }
const insertThought = async (pool: Pool, s: Seed, room: Room, content: string, matching: boolean) => {
  const id = randomUUID()
  await pool.query(
    `INSERT INTO thoughts (
       id, content, content_hash, embedding, owner_id, owner_type, audience_type, audience_id, organization_id,
       project_id, team_id, visibility, sensitivity_tier, importance, metadata, embedding_model, dims, created_at, updated_at
     ) VALUES (
       $1, $2, $3, $4::vector, $5, 'agent', 'channel', $6, $7, $8, $9, 'channel', 'normal', 0.9, '{}'::jsonb,
       'test-embedding', $10, now(), now()
     )`,
    [
      id, content, `hash-${id}`, `[${(matching ? sameVector() : vectorFor(content)).join(',')}]`, room.team.agentId,
      room.id, s.organizationId, room.team.projectId, room.team.teamId, EMBEDDING_DIMENSIONS,
    ],
  )
  return id
}
const insertRoomThought = (pool: Pool, s: Seed, team: Team, content: string) =>
  insertThought(pool, s, { id: team.roomId, team }, content, true)

const withSeed = async (
  t: { after: (fn: () => Promise<void>) => void },
  run: (prisma: PrismaClient, pool: Pool, s: Seed) => Promise<void>,
): Promise<void> => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const suffix = randomUUID()
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { name: `learned-${suffix}` } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await pool.end()
    await prisma.$disconnect()
  })
  await run(prisma, pool, await seed(prisma, suffix))
}

const personal = (s: Seed, userId: string, team: Team) => ({
  agentId: null, organizationId: s.uoaOrgId, scope: 'personal' as const, subject: subjectOf(userId), teamId: team.uoaTeamId,
})
const shared = (s: Seed, team: Team) => ({
  agentId: team.agentId, organizationId: s.uoaOrgId, scope: 'shared' as const, subject: null, teamId: team.uoaTeamId,
})

runDatabaseTest('a card slot loads for the asker in a shared room; their other entries only where the room may read them', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    // A service that hands back every entry, whatever places it was sent.
    const remember = createRememberStandIn({ leak: true })
    remember.add({
      cardSlot: 'form_of_address', cohort: personal(s, s.ceoId, s.a), markdown: 'Call me Petra.',
      role: 'preference', scopeKeys: [`user:${s.ceoId}`],
    })
    remember.add({
      cardSlot: null, cohort: personal(s, s.ceoId, s.a), markdown: 'Petra wants the finance numbers first.',
      role: 'preference', scopeKeys: [`channel:${s.financeRoomId}`],
    })
    remember.add({
      cardSlot: null, cohort: personal(s, s.ceoId, s.a), markdown: 'Petra reviews pull requests on Mondays.',
      role: 'preference', scopeKeys: [`channel:${s.a.roomId}`],
    })
    const sink = createConsumedSourceSink()
    const ceo = await recallIn(prisma, pool, s, { learnedMemory: remember.service, sink, team: s.a, userId: s.ceoId })
    assert.match(ceo.learnedContext ?? '', /form of address: Call me Petra\./u)
    assert.match(ceo.learnedContext ?? '', /pull requests on Mondays/u)
    assert.doesNotMatch(ceo.learnedContext ?? '', /finance numbers/u, 'the room may not read the finance room')
    const card = remember.requests.find((request) => request.endpoint === 'card')
    const sent = (card?.body.filters as { scopeKeys: string[] }).scopeKeys
    assert.ok(sent.includes(`channel:${s.a.roomId}`))
    assert.ok(!sent.includes(`channel:${s.financeRoomId}`) && !sent.includes(`user:${s.ceoId}`), 'only the room\'s places')
    assert.equal(card?.binding?.subject, subjectOf(s.ceoId))
    // The loaded entry's source enters the run; the slot carries none, and nothing of finance.
    assert.ok(sink.list().some((scope) => scope.scopeId === s.a.roomId))
    assert.ok(!sink.list().some((scope) => scope.scopeId === s.financeRoomId || scope.scopeType === 'user'))

    const dev = await recallIn(prisma, pool, s, { learnedMemory: remember.service, team: s.a, userId: s.devId })
    assert.doesNotMatch(dev.learnedContext ?? '', /Petra/u, 'the slots are the asker\'s own')
  })
})

runDatabaseTest('a discovered memory passes the room\'s gate as its thought does, and never reaches another team', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    // A service that hands back every memory, whatever team or places it was sent.
    const remember = createRememberStandIn({ leak: true })
    const admitted = async (room: { id: string; team: Team }, content: string, matching = false) => {
      const thoughtId = await insertThought(pool, s, room, content, matching)
      return remember.add({
        cardSlot: null, cohort: shared(s, room.team), markdown: content, recordId: `nessie-thought:${thoughtId}`,
        role: 'knowledge', scopeKeys: [`channel:${room.id}`],
      })
    }
    const roomA = { id: s.a.roomId, team: s.a }
    // Ranked by the service, not found by the thought search: what learned recall adds.
    const deploys = await admitted(roomA, 'Team A deploys on Thursdays.')
    // Admitted from a thought the room's own search also recalls: loaded once.
    const reviews = await admitted(roomA, 'Reviews need two approvals.', true)
    // From the locked finance room, which the developers' room may not read.
    const finance = await admitted({ id: s.financeRoomId, team: s.a }, 'Finance closes the books on the fifth.')
    // Nothing Nessie can place: a room's automatic recall never takes it.
    const unplaced = remember.add({
      cardSlot: null, cohort: shared(s, s.a), markdown: 'Team A uses trunk-based development.',
      role: 'knowledge', scopeKeys: [`channel:${s.a.roomId}`],
    })

    const sink = createConsumedSourceSink()
    const inA = await recallIn(prisma, pool, s, { learnedMemory: remember.service, sink, team: s.a, userId: s.ceoId })
    const loaded = inA.learnedContext ?? ''
    assert.match(loaded, new RegExp(`Thursdays.*\\[memory ${deploys.revisionId}\\]`, 'u'))
    assert.ok(inA.memories.some((memory) => memory.content === 'Reviews need two approvals.'))
    assert.doesNotMatch(loaded, new RegExp(reviews.revisionId, 'u'), 'deduplicated by its thought')
    assert.doesNotMatch(loaded, /closes the books/u, 'not even for the CEO, who may open finance')
    assert.doesNotMatch(loaded, /trunk-based/u)
    assert.ok(!sink.list().some((scope) => scope.scopeId === s.financeRoomId))
    const discover = remember.requests.find((request) => request.endpoint === 'discover')
    const sent = (discover?.body.filters as { scopeKeys: string[] }).scopeKeys
    assert.ok(sent.includes(`channel:${s.a.roomId}`) && !sent.includes(`channel:${s.financeRoomId}`))
    // Use is reported after the fact, for what was loaded, never awaited by the run.
    await new Promise((resolve) => setTimeout(resolve, 300))
    const used = remember.requests.filter((request) => request.endpoint === 'use')
    const usedIds = used.map((request) => request.body.revisionId).sort()
    assert.deepEqual(usedIds, [deploys.revisionId, reviews.revisionId].sort())
    assert.ok(used.every((request) => request.body.kind === 'retrieved' && typeof request.body.bundleHash === 'string'))

    // A search the developer asks for takes what was found in places they may open.
    const asked = await recallMemories(recallDeps(prisma, pool, remember.service), roomContext(s, s.a), {
      actorContext: actorContext(s, s.devId, s.a),
    } as never, 'how do we work', { kind: 'local', organizationId: s.organizationId, userId: s.devId }, {
      requestedBy: { messageId: randomUUID(), scopeKeys: new Set(), userId: s.devId },
    })
    const askedIds = (asked.learned?.descriptors ?? []).map((descriptor) => descriptor.revisionId)
    assert.ok(askedIds.includes(unplaced.revisionId) && askedIds.includes(deploys.revisionId))
    assert.ok(!askedIds.includes(finance.revisionId), 'the developer may not open finance')

    const inB = await recallIn(prisma, pool, s, { learnedMemory: remember.service, team: s.b, userId: s.devId })
    assert.ok(remember.requests.some((request) => request.endpoint === 'discover' && request.binding?.teamId === s.b.uoaTeamId))
    assert.equal(inB.learnedContext, null, 'team A\'s memories never reach team B')

    // A session in team A answering in team B's room asks the service nothing.
    const before = remember.requests.length
    const crossed = await recallIn(prisma, pool, s, {
      learnedMemory: remember.service, sessionTeam: s.a, team: s.b, userId: s.devId,
    })
    assert.equal(crossed.learnedContext, null)
    assert.equal(remember.requests.length, before)
  })
})

runDatabaseTest('recall proceeds without the service when it does not answer in time', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const remember = createRememberStandIn({ budgetMs: 50, delayMs: 3_000 })
    remember.add({
      cardSlot: 'tone', cohort: personal(s, s.devId, s.a), markdown: 'Keep it short.', role: 'preference', scopeKeys: [],
    })
    const thoughtId = await insertRoomThought(pool, s, s.a, 'Stand-ups are at nine.')
    const started = Date.now()
    const recall = await recallIn(prisma, pool, s, { learnedMemory: remember.service, team: s.a, userId: s.devId })
    assert.ok(Date.now() - started < 2_500, 'the run did not wait for the service')
    assert.equal(recall.learnedContext, null)
    assert.ok(recall.memories.some((memory) => memory.id === thoughtId), 'thought recall is untouched')
  })
})

// ── Admission ───────────────────────────────────────────────────────────────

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
  const candidates = input.candidates(asked.id)
  if (candidates.some(candidate => candidate['kind'] === 'procedure')) {
    await prisma.toolCall.create({ data: { runId: run.id, agentId: s.a.agentId, toolName: 'deployment_status',
      inputSummary: '', success: true, startedAt: new Date() } })
  }
  await executeRunMemoryConsolidationJob({
    candidateExtractor: async (_input: ConsolidationExtractionInput) => ({ candidates }),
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
  about: 'deploys', content: renderProcedureMarkdown({ applicability: 'Checking the deployment schedule.', inputs: 'The service.',
    preconditions: 'The service is readable.', steps: 'Use deployment_status to confirm the Thursday deployment window.',
    'completion-checks': 'The current window is confirmed.', recovery: 'Stop if the service refuses access.',
    'evidence-and-limitations': 'Observed once; the window may change.' }),
  descriptor: 'Confirm the deployment window', applicability: 'Checking the deployment schedule.',
  procedure: { toolNames: ['deployment_status'] }, uncertainty: 0.5, provenance: 'observed',
  importance: 0.8, kind: 'procedure', namesPrivate: false,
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
    // The service is down: every memory waits for the next run, and none is charged for the outage.
    assert.deepEqual(waiting.map((thought) => thought.metadata['remember_attempts'] ?? 0).sort(), [0, 0])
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

runDatabaseTest('a fault of the service costs a memory nothing; a refusal of the memory itself counts, and after five it stays Nessie\'s own', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    let answer: boolean | 'not_paired' | 'refused' = 'not_paired'
    const remember = createRememberStandIn({ failAdmit: () => answer })
    const learn = () => consolidatedRun(prisma, pool, s, {
      candidates: (id) => [DEPLOYS(id)], learnedMemory: remember.service, text: 'We deploy on Thursdays.',
    })
    // Not paired, then down: an operator's fault and an outage, never a verdict on a memory.
    await learn()
    answer = true
    await learn()
    const waiting = await filed(pool, s)
    assert.ok(waiting.length > 0)
    assert.ok(waiting.every((thought) => thought.metadata['remember_admission'] === 'pending'
      && (thought.metadata['remember_attempts'] ?? 0) === 0), 'nothing is counted while the service is at fault')

    // The service answers and refuses the memory itself: that counts, and five end it.
    answer = 'refused'
    for (let run = 0; run < 5; run += 1) await learn()
    const first = (await filed(pool, s)).filter((thought) => waiting.some((before) => before.id === thought.id))
    assert.equal(first.length, waiting.length)
    assert.ok(first.every((thought) => thought.metadata['remember_admission'] === 'failed'
      && thought.metadata['remember_attempts'] === 5), 'refused five times, a memory stays Nessie\'s own')
    assert.equal(remember.memories.length, 0)
  })
})

runDatabaseTest('switching memory off hides local procedure indexes while ordinary recall stays available', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const lesson = await insertRoomThought(pool, s, s.a, 'A reusable read-only document check.')
    const fact = await insertRoomThought(pool, s, s.a, 'Stand-ups are at nine.')
    await prisma.thought.update({ where: { id: lesson }, data: { memoryType: 'procedural', metadata: {
      learning: { kind: 'procedure', state: 'candidate', descriptor: 'Read-only document check',
        applicability: 'Checking a document.', toolNames: [], evidence: { runIds: [], toolCallIds: [] },
        supersedes: [], uncertainty: 0.5, provenance: 'observed' },
    } } })
    const before = await recallIn(prisma, pool, s, { team: s.a, userId: s.devId })
    assert.ok(before.memories.some(row => row.id === lesson))
    await prisma.agent.update({ where: { id: s.a.agentId }, data: { memoryEnabled: false } })
    const off = await recallIn(prisma, pool, s, { team: s.a, userId: s.devId })
    assert.ok(!off.memories.some(row => row.id === lesson))
    assert.ok(off.memories.some(row => row.id === fact))
  })
})

runDatabaseTest('without NESSIE_REMEMBER_URL, or with the agent\'s memory off, ordinary recall is as it was', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    assert.equal(loadLearnedMemoryService({ env: {} }), null)
    // A memory service address is the switch: with it set, a missing setting stops the worker, naming it.
    const address = { NESSIE_REMEMBER_URL: 'https://remember.test' }
    assert.throws(() => loadLearnedMemoryService({ env: address }), /NESSIE_API_PUBLIC_URL/u)
    assert.throws(() => loadLearnedMemoryService({ env: { ...address, NESSIE_API_PUBLIC_URL: 'https://api.nessie.test' } }),
      /NESSIE_REMEMBER_SECRET/u)
    assert.ok(loadLearnedMemoryService({ env: { ...address, NESSIE_API_PUBLIC_URL: 'https://api.nessie.test',
      NESSIE_REMEMBER_SECRET: 'the-secret-nessie-and-the-memory-service-share' } }))
    const thoughtId = await insertRoomThought(pool, s, s.a, 'Stand-ups are at nine.')
    const recall = await recallIn(prisma, pool, s, { team: s.a, userId: s.devId })
    assert.equal(recall.learnedContext, null)
    // The recall run setup made before this step, with no service to hand.
    const before = await retrieveRelevantMemories(
      { prisma, searchConfig: { modelClient: { embed: async () => sameVector() }, pool } } as never,
      roomContext(s, s.a),
      { actorContext: actorContext(s, s.devId, s.a) } as never,
      'how do we work',
      { kind: 'local', organizationId: s.organizationId, userId: s.devId },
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

/**
 * Jev as a stub that answers by what each memory says: sure of the ones about
 * Acme, sure against the canteen and the car park, unsure of the rest.
 */
const judgeStub = (calls: Array<{ questions: number; state: Record<string, unknown> }> = []): DecisionModelClient => ({
  evaluate: async (input) => {
    calls.push({ questions: Object.keys(input.questions).length, state: input.state })
    const memories = input.state['memories'] as Array<{ memory: number; text: string }>
    return Object.fromEntries(memories.map(({ memory, text }) => {
      const related = /Acme/u.test(text) ? 0.97 : /goulash|warehouse/u.test(text) ? 0.04 : 0.5
      return [`memory_${memory}`, { type: 'choice' as const, choice: related >= 0.5 ? 'related' : 'unrelated',
        probabilities: { related, unrelated: 1 - related } }]
    }))
  },
})

runDatabaseTest('the relevance judge decides what automatic recall loads, before anything is marked or reported', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const remember = createRememberStandIn({ leak: true })
    const admitted = async (content: string) => {
      const thoughtId = await insertThought(pool, s, { id: s.a.roomId, team: s.a }, content, false)
      return remember.add({
        cardSlot: null, cohort: shared(s, s.a), markdown: content, recordId: `nessie-thought:${thoughtId}`,
        role: 'knowledge', scopeKeys: [`channel:${s.a.roomId}`],
      })
    }
    // Eight thoughts the search finds alike: more than a recall keeps, so rank alone cannot say which load.
    const lunch = await insertRoomThought(pool, s, s.a, 'The canteen serves goulash on Fridays.')
    for (const index of [1, 2, 3, 4, 5, 6]) await insertRoomThought(pool, s, s.a, `Stand-up note ${index}.`)
    const invoicing = await insertRoomThought(pool, s, s.a, 'Acme invoices go to ap@acme.example.')
    const terms = await admitted('Acme pays in 45 days.')
    const parking = await admitted('Visitors park behind the warehouse.')

    const calls: Array<{ questions: number; state: Record<string, unknown> }> = []
    const prompt = 'a kam ji teda poslat??'
    const judged = await recallIn(prisma, pool, s, {
      conversation: [
        { content: 'Potřebuju vystavit fakturu pro Acme.', id: randomUUID(), role: 'user' },
        { content: 'Jasně, připravím ji.', id: randomUUID(), role: 'assistant' },
        { content: prompt, id: randomUUID(), role: 'user' },
      ],
      decisionClient: judgeStub(calls), learnedMemory: remember.service, prompt, team: s.a, userId: s.ceoId,
    })
    // Sure of it, so it loads first wherever the search ranked it; the canteen never loads,
    // and nothing from below the cut takes its place.
    assert.equal(judged.memories[0]?.id, invoicing)
    assert.ok(judged.memories.length <= 5)
    assert.ok(judged.memories.slice(1).every((memory) => /^Stand-up note/u.test(memory.content)))
    assert.match(judged.learnedContext ?? '', /45 days/u)
    assert.doesNotMatch(judged.learnedContext ?? '', /warehouse/u)
    // One question per candidate in each search; the request with the turns before it, not after.
    assert.deepEqual(calls.map((call) => call.questions).sort(), [2, 8])
    for (const call of calls) {
      assert.equal(call.state['latest_request'], prompt)
      assert.deepEqual((call.state['conversation_before_it'] as { content: string }[]).map((turn) => turn.content),
        ['Potřebuju vystavit fakturu pro Acme.', 'Jasně, připravím ji.'])
    }
    // The memory service was asked for twice the count, and told only of what loaded.
    const discover = remember.requests.find((request) => request.endpoint === 'discover')
    assert.equal(discover?.body.limit, 10)
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.deepEqual(remember.requests.filter((request) => request.endpoint === 'use')
      .map((request) => request.body.revisionId), [terms.revisionId])
    // A dropped thought is not a recall: no ledger row, no access that would lift it next time.
    const { rows: logged } = await pool.query<{ thought_id: string }>(
      'SELECT thought_id FROM thought_recalls WHERE thought_id = ANY($1::uuid[])', [[lunch, invoicing]])
    assert.deepEqual(logged.map((row) => row.thought_id), [invoicing])
    const { rows: [seen] } = await pool.query<{ access_count: number }>(
      'SELECT access_count FROM thoughts WHERE id = $1::uuid', [lunch])
    assert.equal(seen?.access_count, 0)

    // A search the person asked for is theirs to judge: a judge handed to it is never asked.
    const asked = await recallMemories(recallDeps(prisma, pool, remember.service), roomContext(s, s.a), {
      actorContext: actorContext(s, s.devId, s.a),
    } as never, prompt, { kind: 'local', organizationId: s.organizationId, userId: s.devId }, {
      judge: { depth: () => 99, select: async () => { throw new Error('a requested search was judged') } },
      requestedBy: { messageId: randomUUID(), scopeKeys: new Set(), userId: s.devId },
    })
    assert.equal(asked.memories.length, 5)
    assert.equal(remember.requests.filter((request) => request.endpoint === 'discover').at(-1)?.body.limit, 5)

    // Jev down: the search's own first five, and both discovered memories, as before.
    const failing: DecisionModelClient = { evaluate: async () => { throw new Error('ledger down') } }
    const unjudged = await recallIn(prisma, pool, s, {
      decisionClient: failing, learnedMemory: remember.service, prompt, team: s.a, userId: s.ceoId,
    })
    assert.equal(unjudged.memories.length, 5)
    assert.match(unjudged.learnedContext ?? '', /45 days/u)
    assert.match(unjudged.learnedContext ?? '', /warehouse/u)
    assert.ok(parking.revisionId)
  })
})

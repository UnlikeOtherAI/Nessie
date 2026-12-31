import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import {
  lockRecallApply,
  logRecalls,
  markRecallApplied,
  markRecallsInjected,
  markRecallsReferenced,
  recallLedgerDbOf,
  recordRecallOutcome,
  searchAndLogThoughtsInScopes,
} from '@nessie/memory'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { Pool } from 'pg'

import { buildRunMemoryConsolidationJobPayload, executeRunMemoryConsolidationJob } from '../../src/run/memory-consolidation.js'
import { recordNextTurnOutcome, settleUnsuccessfulRunLearning } from '../../src/run/memory-outcomes.js'
import { deliverMemoryOutcome } from '../../src/run/memory-outcome-delivery.js'
import { isSuppressedMemory } from '../../src/run/execute/memory-lineage.js'
import { createRememberStandIn } from './remember-fixture.js'
import { runDatabaseTest } from './support.js'

/**
 * Outcome attribution (docs/standards/agent-memories.md → "Use"): which
 * memories a run applied and how it went, from evidence that is not the
 * agent's own claim, through the real ledger, counters and ranking.
 */

type Seed = {
  agentId: string
  organizationId: string
  personId: string
  projectId: string
  roomId: string
  teamId: string
  threadId: string
  uoaOrgId: string
  uoaTeamId: string
}

const seed = async (prisma: PrismaClient, suffix: string): Promise<Seed> => {
  const person = await prisma.user.create({ data: { displayName: 'Petra', email: `outcomes-${suffix}@example.test` } })
  const organization = await prisma.organization.create({ data: { name: `outcomes-${suffix}` } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'member', userId: person.id } })
  const project = await prisma.project.create({ data: { name: `outcomes-${suffix}`, organizationId: organization.id } })
  const uoaOrgId = `uoa-org-${suffix}`
  const uoaTeamId = `uoa-team-${suffix}`
  const team = await prisma.team.create({
    data: { externalOrgId: uoaOrgId, externalTeamId: uoaTeamId, name: `outcomes-${suffix}`, projectId: project.id },
  })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: person.id } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: person.id } })
  const room = await prisma.channel.create({
    data: {
      label: 'ops', members: { create: { userId: person.id } }, organizationId: organization.id,
      projectId: project.id, slug: `ops-${suffix.slice(0, 8)}`, teamId: team.id, type: 'standard', visibility: 'public',
    },
  })
  const agent = await prisma.agent.create({
    data: { memoryEnabled: true, name: 'Ops', organizationId: organization.id, teamId: team.id, visibility: 'team' },
  })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: room.id } })
  const thread = await prisma.thread.create({ data: { channelId: room.id, title: 'outcomes' } })
  return {
    agentId: agent.id, organizationId: organization.id, personId: person.id, projectId: project.id,
    roomId: room.id, teamId: team.id, threadId: thread.id, uoaOrgId, uoaTeamId,
  }
}

const withSeed = async (
  t: { after: (fn: () => Promise<void>) => void },
  run: (prisma: PrismaClient, pool: Pool, s: Seed) => Promise<void>,
): Promise<void> => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const suffix = randomUUID()
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { name: `outcomes-${suffix}` } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await pool.end()
    await prisma.$disconnect()
  })
  await run(prisma, pool, await seed(prisma, suffix))
}

const actorContext = (s: Seed) => ({
  actionContext: {
    agentId: s.agentId, channelId: s.roomId, effectiveUserId: s.personId, requestId: randomUUID(), teamId: s.teamId,
    threadId: s.threadId,
    uoaIdentity: {
      assuranceCredentialId: s.personId, organizationId: s.uoaOrgId, subject: `uoa-subject-${s.personId}`,
      teamId: s.uoaTeamId, tokenVersion: 1,
    },
  },
  actor: { actorId: s.personId, actorType: 'user', roles: ['member'] },
  tenant: { channelId: s.roomId, organizationId: s.organizationId, projectId: s.projectId, teamId: s.teamId },
}) as never

/** A room memory with a lexical body only; `createdAt` pins ranking ties. */
const insertThought = async (pool: Pool, s: Seed, content: string, createdAt = new Date()) => {
  const id = randomUUID()
  await pool.query(
    `INSERT INTO thoughts (
       id, content, content_hash, owner_id, owner_type, audience_type, audience_id, organization_id, project_id,
       team_id, visibility, sensitivity_tier, importance, metadata, created_at, updated_at, last_accessed_at
     ) VALUES ($1, $2, $3, $4, 'agent', 'channel', $5, $6, $7, $8, 'channel', 'normal', 0.5, '{}'::jsonb, $9::timestamptz, $9::timestamptz, $9::timestamptz)`,
    [id, content, `hash-${id}`, s.agentId, s.roomId, s.organizationId, s.projectId, s.teamId, createdAt],
  )
  return id
}

const unitVector = (): number[] => [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)]

const makeRun = async (prisma: PrismaClient, s: Seed, status: 'completed' | 'failed' | 'running' = 'running') =>
  (await prisma.run.create({ data: { agentId: s.agentId, status, threadId: s.threadId } })).id

const recall = (pool: Pool, s: Seed, runId: string | null, thoughtIds: string[]) => logRecalls(thoughtIds.map(
  (thoughtId, index) => ({
    channelId: s.roomId, outputAudienceId: null, outputAudienceType: null, queryEmbedding: null, queryText: 'how',
    rankPosition: index + 1, requesterUserId: s.personId, retrievalMode: 'hybrid' as const, runId, similarity: 0.5,
    thoughtId,
  }),
), pool)

const counters = async (pool: Pool, thoughtId: string) => (await pool.query(
  'SELECT applied_count, passed_count, failed_count FROM thoughts WHERE id = $1', [thoughtId],
)).rows[0] as { applied_count: number; failed_count: number; passed_count: number }

const ledger = async (pool: Pool, runId: string) => (await pool.query(
  `SELECT thought_id, run_id, was_injected, applied_at, outcome, outcome_source FROM thought_recalls
   WHERE run_id = $1 ORDER BY rank_position`, [runId],
)).rows as Array<{ applied_at: Date | null; outcome: string | null; outcome_source: string | null
  run_id: string; thought_id: string; was_injected: boolean }>

runDatabaseTest('a run\'s ledger rows carry its run id, and it marks only its own rows injected', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const thought = await insertThought(pool, s, 'Deploy on Thursdays.')
    const mine = await makeRun(prisma, s)
    const other = await makeRun(prisma, s)
    const [own] = await recall(pool, s, mine, [thought])
    const [theirs] = await recall(pool, s, other, [thought])
    assert.equal(await markRecallsInjected([own!.id, theirs!.id], mine, pool), 1)
    const rows = await ledger(pool, mine)
    assert.deepEqual(rows.map((row) => [row.run_id, row.was_injected]), [[mine, true]])
    assert.equal((await ledger(pool, other))[0]?.was_injected, false)
  })
})

runDatabaseTest('applying a memory is recorded once per run, with or without a recall row', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const recalled = await insertThought(pool, s, 'Invoices go out on the first.')
    const unrecalled = await insertThought(pool, s, 'The VPN needs the second factor.')
    const runId = await makeRun(prisma, s)
    await recall(pool, s, runId, [recalled])
    // `memory_read` (n4) calls this as the run reads each memory whole.
    const first = await markRecallApplied({ organizationId: s.organizationId, runId, thoughtId: recalled }, pool)
    const again = await markRecallApplied({ organizationId: s.organizationId, runId, thoughtId: recalled }, pool)
    assert.equal(first?.fresh, true)
    assert.deepEqual(again, { fresh: false, recallId: first!.recallId })
    const read = await markRecallApplied({
      channelId: s.roomId, organizationId: s.organizationId, requesterUserId: s.personId, runId, thoughtId: unrecalled,
    }, recallLedgerDbOf(prisma))
    assert.equal(read?.fresh, true)
    assert.equal((await counters(pool, recalled)).applied_count, 1)
    assert.equal((await counters(pool, unrecalled)).applied_count, 1)
    // Another organisation's id applies nothing.
    assert.equal(await markRecallApplied({ organizationId: randomUUID(), runId, thoughtId: recalled }, pool), null)
  })
})

runDatabaseTest('a thumbs-down fails the applied memories; later passes cannot erase the failure', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const applied = await insertThought(pool, s, 'Use the staging bucket for drafts.')
    const shown = await insertThought(pool, s, 'Staging is in Frankfurt.')
    const runId = await makeRun(prisma, s, 'completed')
    await recall(pool, s, runId, [applied, shown])
    await markRecallApplied({ organizationId: s.organizationId, runId, thoughtId: applied }, pool)
    const fail = { organizationId: s.organizationId, outcome: 'fail' as const, target: { runId } }
    const decided = await recordRecallOutcome({ ...fail, source: 'reaction' }, recallLedgerDbOf(prisma))
    assert.deepEqual(decided.map((row) => row.thoughtId), [applied])
    // Redelivered, then contradicted by a later source: nothing moves.
    assert.deepEqual(await recordRecallOutcome({ ...fail, source: 'reaction' }, pool), [])
    assert.deepEqual(await recordRecallOutcome({ ...fail, outcome: 'pass', source: 'next_turn' }, pool), [])
    assert.deepEqual(await counters(pool, applied), { applied_count: 1, failed_count: 1, passed_count: 0 })
    assert.deepEqual(await counters(pool, shown), { applied_count: 0, failed_count: 0, passed_count: 0 })
    const rows = await ledger(pool, runId)
    assert.deepEqual(rows.map((row) => [row.outcome, row.outcome_source]), [['fail', 'reaction'], [null, null]])
  })
})

runDatabaseTest('a verifier failure replaces an earlier reaction pass and repeated evidence counts once', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const thought = await insertThought(pool, s, 'Check the destination before exporting.')
    const runId = await makeRun(prisma, s, 'completed')
    await markRecallApplied({ organizationId: s.organizationId, runId, thoughtId: thought }, pool)
    const target = { organizationId: s.organizationId, target: { runId } }
    await recordRecallOutcome({ ...target, outcome: 'pass', source: 'reaction' }, pool)
    assert.deepEqual(await counters(pool, thought), { applied_count: 1, failed_count: 0, passed_count: 1 })
    await recordRecallOutcome({ ...target, outcome: 'fail', source: 'verifier' }, pool)
    await recordRecallOutcome({ ...target, outcome: 'fail', source: 'next_turn' }, pool)
    await recordRecallOutcome({ ...target, outcome: 'pass', source: 'reaction' }, pool)
    assert.deepEqual(await counters(pool, thought), { applied_count: 1, failed_count: 1, passed_count: 0 })
    assert.equal((await ledger(pool, runId))[0]?.outcome_source, 'verifier')
  })
})

runDatabaseTest('concurrent contradictory verdicts preserve the failure and consistent counters', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const thought = await insertThought(pool, s, 'Validate the signed result.')
    const runId = await makeRun(prisma, s, 'completed')
    await markRecallApplied({ organizationId: s.organizationId, runId, thoughtId: thought }, pool)
    const target = { organizationId: s.organizationId, target: { runId } }
    await Promise.all([
      recordRecallOutcome({ ...target, outcome: 'pass', source: 'reaction' }, pool),
      recordRecallOutcome({ ...target, outcome: 'fail', source: 'verifier' }, pool),
      recordRecallOutcome({ ...target, outcome: 'fail', source: 'terminal' }, pool),
    ])
    assert.deepEqual(await counters(pool, thought), { applied_count: 1, failed_count: 1, passed_count: 0 })
    assert.equal((await ledger(pool, runId))[0]?.outcome, 'fail')
  })
})

runDatabaseTest('an unknown verdict can be overwritten by a later source', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const thought = await insertThought(pool, s, 'Ask finance before refunds.')
    const runId = await makeRun(prisma, s, 'completed')
    const applied = await markRecallApplied({ organizationId: s.organizationId, runId, thoughtId: thought }, pool)
    const recallId = applied!.recallId
    await recordRecallOutcome({ organizationId: s.organizationId, outcome: 'unknown', source: 'verifier',
      target: { recallId } }, pool)
    await recordRecallOutcome({ organizationId: s.organizationId, outcome: 'pass', source: 'reaction',
      target: { runId } }, pool)
    assert.deepEqual(await counters(pool, thought), { applied_count: 1, failed_count: 0, passed_count: 1 })
  })
})

runDatabaseTest('Jev\'s next-turn judgement fails only a corrected reply; non-corrections remain unknown', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const thought = await insertThought(pool, s, 'Reports are due Monday.')
    const runId = await makeRun(prisma, s, 'completed')
    await markRecallApplied({ organizationId: s.organizationId, runId, thoughtId: thought }, pool)
    const at = Date.now() - 10_000
    await prisma.message.create({ data: { content: 'Wann ist der Bericht fällig?', createdAt: new Date(at),
      role: 'user', threadId: s.threadId, userId: s.personId } })
    await prisma.message.create({ data: { agentId: s.agentId, content: 'Montag.', createdAt: new Date(at + 1_000),
      metadata: { postedByRunId: runId }, role: 'assistant', threadId: s.threadId } })
    // "thx, perfekt" — whatever the words, the verdict is Jev's typed field.
    const next = await prisma.message.create({ data: { content: 'thx perfekt, danke!!', createdAt: new Date(at + 2_000),
      role: 'user', threadId: s.threadId, userId: s.personId } })
    const deps = { prisma }
    const input = {
      actorContext: actorContext(s), channelId: s.roomId, organizationId: s.organizationId, threadId: s.threadId,
      trigger: { createdAt: next.createdAt, id: next.id, rootMessageId: null },
    }
    await recordNextTurnOutcome(deps, { ...input, correctsPreviousReply: undefined })
    assert.equal((await counters(pool, thought)).passed_count, 0)
    await recordNextTurnOutcome(deps, { ...input, correctsPreviousReply: false })
    assert.deepEqual(await counters(pool, thought), { applied_count: 1, failed_count: 0, passed_count: 0 })
    assert.equal((await ledger(pool, runId))[0]?.outcome_source, null)
    await recordNextTurnOutcome(deps, { ...input, correctsPreviousReply: true })
    assert.deepEqual(await counters(pool, thought), { applied_count: 1, failed_count: 1, passed_count: 0 })

    // A person's message right before the trigger means no agent reply to judge.
    const other = await makeRun(prisma, s, 'completed')
    const second = await insertThought(pool, s, 'Refunds over 500 need sign-off.')
    await markRecallApplied({ organizationId: s.organizationId, runId: other, thoughtId: second }, pool)
    const later = await prisma.message.create({ data: { content: 'nope thats wrong lol', createdAt: new Date(at + 3_000),
      role: 'user', threadId: s.threadId, userId: s.personId } })
    await recordNextTurnOutcome(deps, { ...input, correctsPreviousReply: true,
      trigger: { createdAt: later.createdAt, id: later.id, rootMessageId: null } })
    assert.equal((await counters(pool, second)).failed_count, 0)
  })
})

runDatabaseTest('ranking prefers a memory with two passes over an equal one with a failure, within five percent', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const at = new Date(Date.now() - 86_400_000)
    const passed = await insertThought(pool, s, 'Rotate the backup keys monthly.', at)
    const failed = await insertThought(pool, s, 'Rotate the backup keys monthly.', at)
    for (const [thoughtId, outcomes] of [[passed, ['pass', 'pass']], [failed, ['fail']]] as const) {
      for (const outcome of outcomes) {
        const runId = await makeRun(prisma, s, 'completed')
        await markRecallApplied({ organizationId: s.organizationId, runId, thoughtId }, pool)
        await recordRecallOutcome({ organizationId: s.organizationId, outcome, source: 'verifier',
          target: { runId } }, pool)
      }
    }
    const { rows } = await pool.query(
      `SELECT id, similarity FROM match_thoughts_in_scopes(
         $1::vector, $2, $3::uuid, ARRAY['channel'], ARRAY[$4::uuid], 'channel'::"ThoughtAudienceType", $4::uuid,
         $5::uuid, 0.3, 10)`,
      [`[${unitVector().join(',')}]`,
        'rotate backup keys', s.organizationId, s.roomId, s.agentId],
    )
    const score = new Map((rows as { id: string; similarity: number }[]).map((row) => [row.id, Number(row.similarity)]))
    // Equal text and age: only the lexical arm's rank order (about 1.6 %) and
    // the use priors (1.034 against 0.998) separate them.
    assert.ok(score.has(passed) && score.has(failed))
    const ratio = score.get(passed)! / score.get(failed)!
    assert.ok(ratio > 1 && ratio < 1.05 * 1.017, `ratio ${ratio}`)
    assert.equal((rows as { id: string }[])[0]?.id, passed)
  })
})

runDatabaseTest('a failed run fails only what it applied, reports it as the person, and files an episode without extraction', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const applied = await insertThought(pool, s, 'Deploys need the release checklist.')
    const shown = await insertThought(pool, s, 'The checklist lives in Docs.')
    const trigger = await prisma.message.create({ data: { content: 'Ship the hotfix please', role: 'user',
      threadId: s.threadId, userId: s.personId } })
    const run = await prisma.run.create({ data: { agentId: s.agentId, finishedAt: new Date(), status: 'failed',
      threadId: s.threadId, triggerMessageId: trigger.id } })
    const task = await prisma.task.create({ data: { agentId: s.agentId, organizationId: s.organizationId,
      projectId: s.projectId, runId: run.id, title: 'hotfix' } })
    await prisma.toolCall.createMany({ data: ['kb_search', 'deploy_start'].map((toolName, index) => ({
      agentId: s.agentId, inputSummary: '', runId: run.id, startedAt: new Date(Date.now() - 5_000 + index), toolName,
    })) })
    await prisma.message.create({ data: { agentId: s.agentId, clientMessageId: `run-error:${run.id}`,
      content: 'agentFailure.provider_rejected', metadata: { agentFailureNotice: { key: 'agentFailure.provider_rejected' } },
      role: 'assistant', threadId: s.threadId } })
    await recall(pool, s, run.id, [applied, shown])
    const remember = createRememberStandIn()
    const revision = remember.add({ cardSlot: null, cohort: { agentId: s.agentId, organizationId: s.uoaOrgId,
      scope: 'shared', subject: null, teamId: s.uoaTeamId }, markdown: 'Deploys need the release checklist.',
      role: 'procedure', scopeKeys: [`channel:${s.roomId}`] })
    await pool.query(`UPDATE thoughts SET metadata = jsonb_build_object('remember_revision_id', $2::text)
      WHERE id = $1::uuid`, [applied, revision.revisionId])
    await markRecallApplied({ learned: { bundleHash: revision.bundleHash, revisionId: revision.revisionId },
      organizationId: s.organizationId, runId: run.id, thoughtId: applied }, pool)
    const payload = {
      actorContext: actorContext(s), agentId: s.agentId, messageId: trigger.id, runId: run.id, taskId: task.id,
      threadId: s.threadId,
    } as never
    await settleUnsuccessfulRunLearning({ learnedMemory: remember.service, prisma, searchConfig: { pool } }, payload, {
      agent: { id: s.agentId }, channel: { id: s.roomId, organizationId: s.organizationId, owningTeamId: s.teamId },
      run: { id: run.id, personalInferenceSnapshot: null },
    } as never)
    assert.deepEqual(await counters(pool, applied), { applied_count: 1, failed_count: 1, passed_count: 0 })
    assert.deepEqual(await counters(pool, shown), { applied_count: 0, failed_count: 0, passed_count: 0 })
    assert.deepEqual((await ledger(pool, run.id)).map((row) => row.outcome_source), ['terminal', null])

    // The verdict is committed with a durable report; delivery uses its stable event id.
    const report = await prisma.queueJob.findFirst({ where: { topic: 'memory.outcome.report',
      payload: { path: ['runId'], equals: run.id } } })
    assert.ok(report)
    assert.equal(remember.requests.filter(request => request.endpoint === 'use').length, 0)
    const quarantined = (await prisma.thought.findUniqueOrThrow({ where: { id: applied } })).metadata
    assert.equal(isSuppressedMemory(quarantined), true, 'a queued failure immediately vetoes recall')
    await deliverMemoryOutcome({ prisma, learnedMemory: remember.service }, report.payload)
    const used = remember.requests.filter((request) => request.endpoint === 'use')
    assert.equal(used.length, 1)
    assert.equal(used[0]!.body.kind, 'outcome')
    assert.equal(used[0]!.body.outcome, 'fail')
    assert.equal(used[0]!.body.runId, run.id)
    assert.equal(used[0]!.body.revisionId, revision.revisionId)
    assert.equal(used[0]!.body.reason, 'terminal')
    assert.equal(used[0]!.body.mode, 'production')

    assert.equal(isSuppressedMemory((await prisma.thought.findUniqueOrThrow({ where: { id: applied } })).metadata),
      true, 'an active service response cannot clear the pending-failure veto')

    // The consolidation it queued files the episode and asks no model.
    const queued = await prisma.queueJob.findFirst({ where: { idempotencyKey: `memory-run-consolidate:${run.id}` } })
    assert.ok(queued)
    // Run here directly; no poller on this database should pick the job up.
    let asked = 0
    await executeRunMemoryConsolidationJob({
      candidateExtractor: async () => { asked += 1; return [] },
      captureConfig: { modelClient: { embed: async () => unitVector(), embedMany: async (texts: string[]) =>
        texts.map(() => unitVector()), embeddingModel: 'test-embedding' } as never, pool },
      prisma,
    }, buildRunMemoryConsolidationJobPayload(payload))
    assert.equal(asked, 0)
    const episodes = (await pool.query(
      `SELECT content, importance, metadata FROM thoughts WHERE metadata->>'source_run_id' = $1`, [run.id],
    )).rows as Array<{ content: string; importance: number; metadata: Record<string, unknown> }>
    assert.equal(episodes.length, 1)
    assert.match(episodes[0]!.content, /^Run failed for hotfix\. User asked: Ship the hotfix please\./)
    assert.match(episodes[0]!.content, /Stopped: agentFailure\.provider_rejected\. Tried: kb_search, deploy_start\.$/)
    assert.equal(episodes[0]!.importance, 0.5)
    assert.deepEqual((episodes[0]!.metadata.episode as Record<string, unknown>).toolNames, ['kb_search', 'deploy_start'])
    assert.equal((episodes[0]!.metadata.episode as Record<string, unknown>).outcome, 'failed')
    assert.equal(episodes[0]!.metadata.team_shared, undefined)
  })
})

runDatabaseTest('concurrent markRecallApplied calls resolve once without false withdrawn errors', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const shared = await insertThought(pool, s, 'Shared unapplied recall row.')
    const distinct = await insertThought(pool, s, 'Multiple unapplied recall rows.')
    const direct = await insertThought(pool, s, 'No prior recall row.')
    const withdrawn = await insertThought(pool, s, 'Retired memory.')
    const runId = await makeRun(prisma, s)
    await recall(pool, s, runId, [shared])
    await recall(pool, s, runId, [distinct])
    await recall(pool, s, runId, [distinct])
    await pool.query('UPDATE thoughts SET deleted_at = now() WHERE id = $1', [withdrawn])

    for (const thoughtId of [shared, distinct, direct]) {
      const results = await Promise.all(Array.from({ length: 6 }, () =>
        markRecallApplied({ organizationId: s.organizationId, runId, thoughtId }, pool)))
      assert.ok(results.every((row) => row !== null), 'no concurrent caller may fail as withdrawn')
      assert.equal(results.filter((row) => row?.fresh).length, 1)
      assert.equal(new Set(results.map((row) => row?.recallId)).size, 1)
      assert.equal((await counters(pool, thoughtId)).applied_count, 1)
    }

    // Overlapping search access bumps, reference flags, and apply batches stay deadlock-free.
    const a = await insertThought(pool, s, 'Parallel search hit alpha zebra.')
    const b = await insertThought(pool, s, 'Parallel search hit beta zebra.')
    const loggedFirst = await recall(pool, s, runId, [a, b])
    const loggedSecond = await recall(pool, s, runId, [b, a])
    const applyBatch = async (ids: string[]) => {
      const sorted = [...new Set(ids)].sort()
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const out = []
        for (const thoughtId of sorted) {
          await lockRecallApply({ organizationId: s.organizationId, runId, thoughtId }, client)
          const applied = await markRecallApplied({ organizationId: s.organizationId, runId, thoughtId }, client)
          assert.ok(applied)
          out.push(applied)
        }
        await client.query('COMMIT')
        return out
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    }
    const scopes = {
      organizationId: s.organizationId,
      selectedTeamId: s.teamId,
      teamId: s.teamId,
      audienceTypes: ['channel' as const],
      audienceIds: [s.roomId],
      userId: s.personId,
      runningAgentId: s.agentId,
      runId,
      channelId: s.roomId,
      query: 'zebra',
      limit: 10,
    }
    const applyViaPrisma = (thoughtId: string) => prisma.$transaction(async (tx) => {
      const db = recallLedgerDbOf(tx)
      const scope = { organizationId: s.organizationId, runId, thoughtId }
      await lockRecallApply(scope, db)
      return markRecallApplied(scope, db)
    })
    const searchConfig = { modelClient: {} as never, pool, lexicalOnly: true }
    const [firstBatch, secondBatch, firstSearch, secondSearch] = await Promise.all([
      applyBatch([a, b]),
      applyBatch([b, a]),
      searchAndLogThoughtsInScopes(scopes, searchConfig),
      searchAndLogThoughtsInScopes(scopes, searchConfig),
      markRecallsReferenced(loggedFirst.map((row) => row.id), runId, pool),
      markRecallsReferenced(loggedSecond.map((row) => row.id), runId, pool),
      applyViaPrisma(a),
      applyViaPrisma(b),
    ])
    assert.equal(firstBatch.length, 2)
    assert.equal(secondBatch.length, 2)
    assert.deepEqual(firstSearch.map((row) => row.id).sort(), [a, b].sort())
    assert.deepEqual(secondSearch.map((row) => row.id).sort(), [a, b].sort())
    assert.equal((await counters(pool, a)).applied_count, 1)
    assert.equal((await counters(pool, b)).applied_count, 1)

    // Autocommit Prisma callers racing without a transaction recover cleanly via P2010/fresh read.
    const prismaRaced = await insertThought(pool, s, 'Autocommit Prisma apply race.')
    await recall(pool, s, runId, [prismaRaced])
    await recall(pool, s, runId, [prismaRaced])
    const prismaResults = await Promise.all(Array.from({ length: 4 }, () =>
      markRecallApplied({ organizationId: s.organizationId, runId, thoughtId: prismaRaced }, recallLedgerDbOf(prisma))))
    assert.ok(prismaResults.every((row) => row !== null))
    assert.equal(prismaResults.filter((row) => row?.fresh).length, 1)
    assert.equal(new Set(prismaResults.map((row) => row?.recallId)).size, 1)
    assert.equal((await counters(pool, prismaRaced)).applied_count, 1)
    assert.equal(await markRecallApplied({ organizationId: s.organizationId, runId, thoughtId: withdrawn }, pool), null)
  })
})

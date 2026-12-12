import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { linkThoughts, recordOutcome, recordRecallOutcome } from '@nessie/memory'

import { supersedeMemory } from '../../../packages/memory/src/consolidation-filing.js'
import { runMemoryReadTool } from '../../src/run/pa-tools/memory-read.js'
import { runMemorySearchTool } from '../../src/run/pa-tools/memory-tools.js'
import { devRoom, withSeed } from './memory-gating-fixture.js'
import { memoryIdsIn, toolRun } from './memory-tool-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('K26–K28 preserve explicit relations, independent reasoning outcomes and a blocked predecessor', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const id = s.thoughts.devRoom
    const scope = await prisma.thought.findUniqueOrThrow({ where: { id }, select: {
      organizationId: true, projectId: true, teamId: true, channelId: true,
      ownerId: true, ownerType: true, audienceId: true, audienceType: true, visibility: true,
    } })
    const actor = { organizationId: s.organizationId, actorType: 'user', actorId: s.devId }
    const { context, run } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    const seed = (content: string) => prisma.thought.create({ data: { ...scope, content, contentHash: randomUUID() } })
    const types = ['decision', 'evaluation', 'constraint', 'pattern', 'correction', 'validation'] as const
    const outcomes = ['superseded', 'partially', 'pending', 'pending', 'failed', 'successful'] as const
    const relations = ['supersedes', 'derived_from', 'contradicts', 'supports', 'relates_to'] as const
    const reasoningIds: string[] = []
    const thoughtIds: string[] = []
    const relationIds: string[] = []
    for (const [index, reasoningType] of types.entries()) {
      const thought = await seed('Archive review ' + reasoningType + '. Rejected alternative: skip the receipt check.')
      thoughtIds.push(thought.id)
      const reasoning = await prisma.thoughtReasoning.create({ data: {
        ...actor, thoughtId: thought.id, reasoningType, reasoning: 'Keep the receipt to distinguish copying from verification.',
        alternatives: [{ rejected: 'Skip the receipt check' }],
      } })
      reasoningIds.push(reasoning.id)
      const relation = relations[index]
      if (relation) relationIds.push(await linkThoughts({ ...actor, sourceId: id, targetId: thought.id, relation }, pool))
      const outcome = outcomes[index]!
      if (outcome !== 'pending' && outcome !== 'superseded') {
        // Observe an independent destination state before reporting the verdict.
        const thread = await prisma.thread.create({ data: { channelId: s.devRoomId } })
        const expected = ['A', 'B']
        const delivered = outcome === 'successful' ? expected : outcome === 'partially' ? ['A'] : []
        for (const value of delivered) await prisma.message.create({ data: {
          threadId: thread.id, userId: s.devId, role: 'user', content: value,
        } })
        const evidence = await prisma.message.findMany({ where: { threadId: thread.id }, select: { id: true } })
        const observed = evidence.length === expected.length ? 'successful' : evidence.length === 0 ? 'failed' : 'partially'
        assert.equal(observed, outcome)
        await recordOutcome({ ...actor, thoughtId: thought.id, outcome: observed,
          outcomeNotes: JSON.stringify({ destination: thread.id, observed: evidence.map(x => x.id) }) }, pool)
      }
      const check = await prisma.thoughtReasoning.findUniqueOrThrow({ where: { id: reasoning.id } })
      assert.equal(check.reasoningType, reasoningType)
      assert.equal(check.outcome, outcome)
      if (outcome === 'failed' || outcome === 'successful' || outcome === 'partially') assert.ok(check.outcomeAt)
    }

    const links = await prisma.operationReceipt.findMany({ where: { scopeKind: 'thought_link', id: { in: relationIds } } })
    assert.deepEqual(links.map(link => link.status).sort(), [...relations].sort())
    for (const link of links) assert.equal(link.inputHash, thoughtIds[relations.indexOf(link.status as (typeof relations)[number])])
    const predecessor = thoughtIds[0]!
    assert.equal(JSON.parse(await runMemoryReadTool(context, { id: predecessor })).id, predecessor)
    await supersedeMemory(pool, { thoughtId: predecessor, supersededBy: id })
    const history = () => runMemorySearchTool(context, { query: id, history: true })
    assert.deepEqual(memoryIdsIn(await history()), [id, predecessor].sort())
    await prisma.thought.update({ where: { id: predecessor }, data: { privateToAgentId: s.paAgentId } })
    assert.deepEqual(memoryIdsIn(await history()), [id])
    assert.equal(await prisma.operationReceipt.count({ where: { scopeKind: 'thought_link', id: { in: relationIds } } }), links.length)
    t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K27/R07', observations: {
      relations, relationIds, authorizedPredecessor: predecessor, privatePredecessorDenied: true,
      relationsStillDurable: true, nonHistoryEdgesNotPresentedAsRevisions: true,
    } }))
    t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K26/R11', observations: {
      reasoningIds, types, outcomes, reasonAndRejectedAlternativeStoredSeparatelyFromOutcome: true,
    } }))

    const failed = thoughtIds[4]!
    await runMemoryReadTool(context, { id: failed })
    const receipt = await prisma.thoughtRecall.findFirstOrThrow({ where: { runId: run.run.id, thoughtId: failed } })
    assert.equal(receipt.outcome, null, 'reading cannot certify completion')
    const target = { organizationId: s.organizationId, target: { recallId: receipt.id } }
    await recordRecallOutcome({ ...target, outcome: 'pass', source: 'reaction' }, pool)
    const evidence = await prisma.thoughtReasoning.findUniqueOrThrow({ where: { id: reasoningIds[4] } })
    assert.equal(evidence.outcome, 'failed')
    await recordRecallOutcome({ ...target, outcome: 'fail', source: 'verifier' }, pool)
    await recordRecallOutcome({ ...target, outcome: 'pass', source: 'reaction' }, pool)
    const resolved = await prisma.thoughtRecall.findUniqueOrThrow({ where: { id: receipt.id } })
    assert.equal(resolved.outcome, 'fail')
    assert.equal(resolved.outcomeSource, 'verifier')
    t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K28/R11', observations: {
      outcomes, reasoningIds, recallId: receipt.id, bodyReadDidNotCertifyOutcome: true,
      independentOutcome: evidence.outcome, correctedVerdict: resolved.outcome, verdictSource: resolved.outcomeSource,
    } }))

    const corrected = thoughtIds[4]!
    const validation = thoughtIds[5]!
    await linkThoughts({ ...actor, sourceId: validation, targetId: corrected, relation: 'supersedes' }, pool)
    await supersedeMemory(pool, { thoughtId: corrected, supersededBy: validation })
    await assert.rejects(runMemoryReadTool(context, { id: corrected }), /unavailable|not readable/)
    const correctedHistory = await runMemorySearchTool(context, { query: validation, history: true })
    assert.deepEqual(memoryIdsIn(correctedHistory), [corrected, validation].sort())
    const oldReason = await prisma.thoughtReasoning.findUniqueOrThrow({ where: { id: reasoningIds[4] } })
    assert.equal(oldReason.outcome, 'failed', 'supersession must not rewrite completed outcome evidence')
    t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K26/R07', observations: {
      corrected, validation, authorizedHistory: true, originalRationale: oldReason.id,
      completedHistoricalOutcome: oldReason.outcome, retiredBodyDenied: true,
    } }))
    t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K28/R07', observations: {
      corrected, validation, completedHistoricalOutcome: oldReason.outcome, historicalBodyStillDistinguished: true,
    } }))

  })
})

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'

import { captureUserMessageMemory } from '@nessie/memory'
import { PrismaClient } from '@prisma/client'
import { Pool } from 'pg'

import { changeLocalMemory, listLocalMemories, localMemoryId, readLocalMemory } from '../../../api/src/services/agent-local-memories.js'
import { cleanLocalMemory, seedLocalMemory, seedOtherAgentPreferences } from '../../../packages/runtime/test/explicit-personal-thought-fixture.js'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'

import { authorizeMemorySource } from '../../src/run/execute/memory-source-authority.js'
import { runMemoryReadTool } from '../../src/run/pa-tools/memory-read.js'
import { runMemorySaveTool, runMemorySearchTool } from '../../src/run/pa-tools/memory-tools.js'
import { devRoom, withSeed } from './memory-gating-fixture.js'
import { memoryIdsIn, modelClient, toolRun } from './memory-tool-fixture.js'
import { runDatabaseTest } from './support.js'

const observe = (t: TestContext, pair: string, observations: Record<string, unknown>) => {
  t.diagnostic('catalogue ' + JSON.stringify({ pair, observations }))
}

type BodyPage = { id: string; content: string; nextOffset: number | null }

runDatabaseTest('K02/R03 reads the right renewal and trailing exception with matched hidden and missing controls', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const id = s.thoughts.devRoom
    const hiddenId = s.thoughts.financeRoom
    const missingId = randomUUID()
    const qualification = 'Exception: only after the client supplies a signed audit.'
    const content = 'Alder North renews at 105 credits. ' + '🌿 '.repeat(1400) + qualification
    await prisma.thought.update({ where: { id }, data: { content, metadata: { kind: 'knowledge' } } })
    await prisma.thought.update({ where: { id: hiddenId }, data: { content: 'Alder North renews at 990 credits.' } })
    await prisma.thought.update({ where: { id: s.thoughts.financeProject }, data: { content: 'Alder Northe renews at 205 credits.' } })
    const { context, sink, run } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    await runMemorySaveTool(context, { kind: 'knowledge', content: 'Alder Northe renews at 205 credits.' })
    context.memoryCaptureConfig!.modelClient = {
      embeddingModel: 'unused', embed: async () => assert.fail('exact reads must not embed'),
    } as never

    const first = JSON.parse(await runMemoryReadTool(context, { id })) as BodyPage
    assert.equal(first.id, id)
    assert.equal(first.nextOffset, 4000)
    assert.ok(!first.content.includes(qualification))
    const last = JSON.parse(await runMemoryReadTool(context, { id, offset: first.nextOffset })) as BodyPage
    assert.equal(last.id, id)
    assert.equal(last.nextOffset, null)
    assert.equal(first.content + last.content, content)
    assert.ok(last.content.endsWith(qualification))
    const proof = sink.admittedVersions!().find(source => source.kind === 'thought' && source.id === id)
    assert.ok(proof?.hash)
    const deps = { prisma, searchConfig: { pool, modelClient: context.memoryCaptureConfig!.modelClient } } as never
    await authorizeMemorySource(deps, { actorContext: context.actorContext } as never, context.runContext!, proof)

    const denial = { message: 'This memory is unavailable or its source is not readable here.' }
    await assert.rejects(runMemoryReadTool(context, { id: hiddenId }), denial)
    await assert.rejects(runMemoryReadTool(context, { id: missingId }), denial)
    const receipts = await prisma.thoughtRecall.findMany({ where: { runId: run.run.id }, select: { thoughtId: true } })
    assert.deepEqual(receipts.map(receipt => receipt.thoughtId), [id])
    observe(t, 'K02/R03', { id, hiddenId, missingId, pageOffsets: [0, first.nextOffset],
      qualification, versionHash: proof.hash, hiddenAndMissingDenialsIdentical: true, receiptCount: receipts.length })

    await prisma.thought.update({ where: { id }, data: { content: content.replace('105', '110') } })
    await assert.rejects(authorizeMemorySource(deps, { actorContext: context.actorContext } as never,
      context.runContext!, proof), /changed|withdrawn|readable/)
    const revised = JSON.parse(await runMemoryReadTool(context, { id })) as BodyPage
    assert.match(revised.content, /110 credits/)
    observe(t, 'K25/R03', { id, sourceKind: 'thought', staleVersionRejected: true, revisedBodyReadable: true })
    await assert.rejects(runMemoryReadTool(context, { id, offset: -1 }), /nonnegative/)
    await assert.rejects(runMemoryReadTool(context, { id, offset: content.length }), /beyond/)
    t.diagnostic('catalogue-baseline ' + JSON.stringify({
      pair: 'K02/R18', id, unicodeRoundTrip: true, pageLimit: 4000, invalidOffsetsRejected: true,
    }))
  })
})

runDatabaseTest('K07/R07 walks dated approvals, caps history and stops at a forgotten intermediate revision', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const id = s.thoughts.devRoom
    await prisma.thought.update({ where: { id }, data: {
      content: 'Approved: keep the live handoff in the support room. Reason: staffed after hours.',
      metadata: { kind: 'decision' },
    } })
    const thread = await prisma.thread.create({ data: { channelId: s.devRoomId } })
    await prisma.message.createMany({ data: Array.from({ length: 10 }, () => ({
      threadId: thread.id, role: 'assistant', content: 'Previously approved handoff 1 is still in effect.',
    })) })
    await prisma.message.create({ data: {
      threadId: thread.id, role: 'user', userId: s.devId, content: 'Suggestion only: send it to an unattended inbox.',
    } })
    const revisions: string[] = []
    let successor = id
    for (let index = 1; index <= 7; index++) {
      const prior = await prisma.thought.create({ data: {
        ...await prisma.thought.findUniqueOrThrow({ where: { id }, select: {
          organizationId: true, projectId: true, teamId: true, channelId: true, ownerId: true,
          ownerType: true, audienceType: true, audienceId: true, visibility: true,
        } }),
        content: 'Previously approved handoff ' + index + '. Reason: scheduled regional coverage.',
        contentHash: randomUUID(), createdAt: new Date(Date.UTC(2025, 0, 9 - index)),
        deletedAt: new Date(Date.UTC(2025, 0, 10 - index)), metadata: { kind: 'decision', superseded_by: successor },
      } })
      revisions.push(prior.id)
      successor = prior.id
    }
    const { context, sink } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    assert.deepEqual(memoryIdsIn(await runMemorySearchTool(context, { query: id })), [id])
    await assert.rejects(runMemoryReadTool(context, { id: revisions[0]! }), /unavailable|not readable/)
    const history = await runMemorySearchTool(context, { query: id, history: true })
    assert.deepEqual(memoryIdsIn(history), [id, ...revisions.slice(0, 5)].sort())
    assert.match(history, /scheduled regional coverage/)
    const oldProof = sink.admittedVersions!().find(source => source.kind === 'thought' && source.id === revisions[1])
    assert.equal(oldProof?.version, 'replaced')
    await prisma.thought.update({ where: { id: revisions[1] }, data: {
      metadata: { superseded_by: revisions[0], remember_admission: 'forgotten' },
    } })
    const after = await runMemorySearchTool(context, { query: id, history: true })
    assert.deepEqual(memoryIdsIn(after), [id, revisions[0]!].sort())
    observe(t, 'K07/R07', { id, revisions, currentReadExcludesRetired: true,
      historyReturned: 5, totalEarlier: 7, afterIntermediateForget: 1 })
  })
})

runDatabaseTest('K23/R03 resolves the legacy exact ID without modern metadata or an embedding', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const id = s.thoughts.devRoom
    await pool.query("UPDATE thoughts SET embedding = NULL, metadata = NULL, memory_category = 'reason' WHERE id = $1", [id])
    const row = await prisma.thought.findUniqueOrThrow({ where: { id } })
    const { context } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    const page = JSON.parse(await runMemoryReadTool(context, { id })) as BodyPage
    assert.equal(page.id, id)
    assert.equal(page.content, row.content)
    await pool.query("UPDATE thoughts SET embedding = NULL, metadata = NULL, memory_category = 'reason' WHERE id = $1",
      [s.thoughts.financeRoom])
    await assert.rejects(runMemoryReadTool(context, { id: s.thoughts.financeRoom }), /unavailable|not readable/)
    observe(t, 'K23/R03', { id, legacyCategory: row.memoryCategory, exactBody: true, hiddenTwinDenied: true })
  })
})


runDatabaseTest('K18 reads a short explicit room save and rejects the same body under a hidden authority', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const { context, run } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    const body = 'Cerulean handoff: notify the incident lead after resolving the matching ticket.'
    const saved = await runMemorySaveTool(context, { kind: 'knowledge', content: body })
    const id = /memory ([a-f0-9-]{36})/.exec(saved)?.[1]
    assert.ok(id)
    await prisma.thought.update({ where: { id: s.thoughts.financeRoom }, data: { content: body } })
    const result = await runMemorySearchTool(context, { query: id })
    assert.deepEqual(memoryIdsIn(result), [id])
    assert.match(result, /record=saved_memory/)
    assert.ok(result.includes(body), 'short body is available without a second tool call')
    const receipt = await prisma.thoughtRecall.findFirstOrThrow({ where: { thoughtId: id, runId: run.run.id } })
    assert.ok(receipt.appliedAt)
    const read = JSON.parse(await runMemoryReadTool(context, { id })) as BodyPage
    assert.equal(read.content, body)
    await assert.rejects(runMemoryReadTool(context, { id: s.thoughts.financeRoom }), /unavailable|not readable/)
    observe(t, 'K18/R03', { id, exactStoredBody: true, hiddenTwinDenied: true })
    observe(t, 'K18/R06', { id, completeBodyFromSearch: true, appliedReceiptId: receipt.id, explicitReadAgrees: true })
  })
})

runDatabaseTest('K17 separates a prior episode claiming success from independently observed outcomes', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const id = s.thoughts.devRoom
    const body = 'The prior assistant claimed that the matching invoice was checked and posted.'
    await prisma.thought.update({ where: { id }, data: { content: body, memoryType: 'episodic',
      metadata: { kind: 'experience', memory_origin: 'post_run_consolidation' } } })
    const { context, run } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    const read = JSON.parse(await runMemoryReadTool(context, { id })) as BodyPage & { evidence: string }
    assert.equal(read.content, body)
    assert.match(read.evidence, /not that any earlier search, document read or task succeeded/)
    const row = await prisma.thought.findUniqueOrThrow({ where: { id } })
    assert.equal(row.passedCount, 0)
    assert.equal(row.failedCount, 0)
    const recall = await prisma.thoughtRecall.findFirstOrThrow({ where: { thoughtId: id, runId: run.run.id } })
    assert.ok(recall.appliedAt)
    observe(t, 'K17/R03', { id, storageType: row.memoryType, readEvidence: read.evidence, exactStoredBody: true })
    observe(t, 'K17/R22', { id, recallId: recall.id, ownRunId: run.run.id,
      retrieved: true, verifiedPassCount: row.passedCount, verifiedFailCount: row.failedCount })
  })
})


runDatabaseTest('K15 retrieves the older request and excludes the current captured copy without promoting it to completion', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const room = devRoom(s)
    const thread = await prisma.thread.create({ data: { channelId: room.channelId } })
    const saveRequest = async (content: string) => {
      const message = await prisma.message.create({ data: { threadId: thread.id, role: 'user', userId: s.devId, content } })
      const thought = await captureUserMessageMemory({
        actorId: s.devId, actorType: 'user', channelId: room.channelId, content,
        memoryOrigin: 'user_authored_team_message', messageId: message.id, organizationId: s.organizationId,
        privateConversationSources: [], projectId: s.projectId, sourceAudience: 'channel', teamId: s.teamId,
        threadId: thread.id, userId: s.devId,
      }, { modelClient: modelClient as never, pool })
      return { message, thought }
    }
    const prior = await saveRequest('Please submit the March spend report after the draft review.')
    const current = await saveRequest('Please submit the April spend report after the draft review.')
    const { context, run } = await toolRun(prisma, pool, s, room, {
      live: true, userId: s.devId, messageId: current.message.id,
    })
    const result = await runMemorySearchTool(context, { query: 'spend report', limit: 20 })
    assert.ok(memoryIdsIn(result).includes(prior.thought.id))
    assert.ok(!memoryIdsIn(result).includes(current.thought.id))
    assert.match(result, /not proof that work was completed/)
    const currentReceipts = await prisma.thoughtRecall.count({
      where: { thoughtId: current.thought.id, runId: run.run.id },
    })
    assert.equal(currentReceipts, 0)
    const priorBody = JSON.parse(await runMemoryReadTool(context, { id: prior.thought.id })) as BodyPage
    assert.equal(priorBody.content, prior.message.content)
    const saved = await prisma.thought.findUniqueOrThrow({ where: { id: prior.thought.id } })
    assert.equal((saved.metadata as { source_message_id: string }).source_message_id, prior.message.id)
    assert.equal(saved.passedCount, 0)
    observe(t, 'K15/R03', { priorThoughtId: prior.thought.id, currentThoughtId: current.thought.id,
      originalMessageId: prior.message.id, exactOriginalRequest: true })
    observe(t, 'K15/R05', { priorRetrieved: true, currentReceipts, currentCopyOmitted: true, entrypoint: 'memory_search' })
    observe(t, 'K15/R25', { priorStoredAs: 'user_authored_team_message', verifiedPassCount: saved.passedCount,
      explicitCompletionCaveat: true })
  })
})


runDatabaseTest('K18 inspects native typed saves through immutable correction, source revocation and Forget', async t => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  t.after(async () => { await pool.end(); await prisma.$disconnect() })
  const f = await seedLocalMemory(prisma)
  try {
    const preference = await f.save('Use three bullets for my morning update.')
    const knowledge = await f.save('The morning update goes to the internal reviews room.')
    const procedure = await f.save('Prepare the update. Final step: ask the owner before distributing it.')
    const roomFact = { memoryCategory: 'fact', audienceType: 'channel', audienceId: f.channel.id,
      ownerType: 'agent', ownerId: f.agent.id, userId: null } as const
    await prisma.thought.update({ where: { id: knowledge.id }, data: roomFact })
    await prisma.thought.update({ where: { id: procedure.id }, data: { ...roomFact, memoryType: 'procedural' } })
    const [otherAgent] = await seedOtherAgentPreferences(prisma, f, 1)
    const deps = { prisma, pool, client: null, connection: null }
    const actor = await prepareLocalFixtureActor(prisma, f.actor())
    const records = async () => (await listLocalMemories(deps, actor, f.agent.id, { scope: 'personal' })).records
    assert.deepEqual((await records()).map(item => item.role).sort(), ['knowledge', 'preference', 'procedure'])
    const read = (id: string) => readLocalMemory(deps, actor, f.agent.id, id)
    const inspect = await read(localMemoryId(procedure.id))
    assert.match(inspect.markdown, /Final step: ask the owner/)
    await assert.rejects(read(localMemoryId(otherAgent!.id)))
    const next = await changeLocalMemory(deps, actor, f.agent.id, localMemoryId(preference.id), {
      markdown: 'Use two bullets for my morning update.', requestId: randomUUID(),
    })
    assert.ok(next)
    assert.equal((await read(next)).markdown, 'Use two bullets for my morning update.')
    await assert.rejects(read(localMemoryId(preference.id)))
    assert.ok(!(await records()).some(item => item.revisionId === localMemoryId(preference.id)))
    await prisma.message.update({ where: { id: f.message.id }, data: { deletedAt: new Date() } })
    await assert.rejects(read(next))
    await prisma.message.update({ where: { id: f.message.id }, data: { deletedAt: null } })
    assert.equal((await read(next)).revisionId, next)
    observe(t, 'K18/R07', { oldRevision: localMemoryId(preference.id), revised: next, replacedRevisionDenied: true,
      revisedReadable: true, revokedSourceDenied: true, restoredSourceReadable: true })
    await changeLocalMemory(deps, actor, f.agent.id, next, null)
    await assert.rejects(read(next))
    await assert.rejects(changeLocalMemory(deps, actor, f.agent.id, next, null))
    assert.ok(!(await records()).some(item => item.revisionId === next))
    assert.equal((await read(localMemoryId(knowledge.id))).role, 'knowledge')
    assert.equal((await read(localMemoryId(procedure.id))).role, 'procedure')
    observe(t, 'K18/R28', { forgotten: next, absentFromList: true, exactReadDenied: true,
      independentKnowledgeAndProcedureReadable: true, retryDeniedWithoutResurrection: true,
      localOnlyWithoutRemotePairing: true })
  } finally {
    await cleanLocalMemory(prisma, f)
  }
})

const typedCases = [
  { pair: 'K04/R06', kind: 'procedure', opening: 'Send the sandbox audit digest.',
    condition: 'Final precondition: the receiving workspace must confirm the audit export tool is enabled.' },
  { pair: 'K05/R06', kind: 'template', opening: 'Use the regular partner renewal template.',
    condition: 'Final required field: include the signed exception reference for regulated companies.' },
  { pair: 'K06/R06', kind: 'example', opening: 'Example of a related support handoff.',
    condition: 'Final qualification: this example applies only to read-only incidents.' },
] as const

for (const typed of typedCases) {
  runDatabaseTest(typed.pair + ' exposes an index first and requires its body for the final qualification', async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const id = s.thoughts.devRoom
      const hiddenId = s.thoughts.financeRoom
      const content = typed.opening + ' Draft material. '.repeat(260) + typed.condition
      const metadata = { learning: { kind: typed.kind, state: 'candidate', descriptor: typed.opening,
        applicability: 'Check body', toolNames: [], evidence: { runIds: [], toolCallIds: [] },
        supersedes: [], uncertainty: 0.5, provenance: 'observed' } }
      for (const target of [id, hiddenId]) {
        await prisma.thought.update({ where: { id: target }, data: { content, metadata, memoryType: 'procedural' } })
      }
      const { context, run } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
      const index = await runMemorySearchTool(context, { query: id })
      assert.deepEqual(memoryIdsIn(index), [id])
      assert.match(index, /view=index/)
      assert.ok(!index.includes(typed.condition))
      const uses = (thoughtId: string) => prisma.thoughtRecall.count({
        where: { thoughtId, runId: run.run.id, appliedAt: { not: null } },
      })
      assert.equal(await uses(id), 0)
      const first = JSON.parse(await runMemoryReadTool(context, { id })) as BodyPage
      assert.equal(first.nextOffset, 4000)
      const second = JSON.parse(await runMemoryReadTool(context, { id, offset: first.nextOffset })) as BodyPage
      assert.ok(second.content.endsWith(typed.condition))
      assert.equal(first.content + second.content, content)
      assert.equal(await uses(id), 1)
      await assert.rejects(runMemoryReadTool(context, { id: hiddenId }), /unavailable|not readable/)
      assert.equal(await uses(hiddenId), 0)
      observe(t, typed.pair, { id, hiddenId, kind: typed.kind, indexHadNoFinalCondition: true,
        trailingCondition: typed.condition, fullBodyAppliedOnce: true, hiddenNotApplied: true })
    })
  })
}

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { auditThought, forgetMessageThoughts } from '@nessie/memory'

import { supersedeMemory } from '../../../packages/memory/src/consolidation-filing.js'
import { authorizeMemorySource } from '../../src/run/execute/memory-source-authority.js'
import { runMemoryReadTool } from '../../src/run/pa-tools/memory-read.js'
import { runMemorySearchTool } from '../../src/run/pa-tools/memory-tools.js'
import { devRoom, paHome, withSeed } from './memory-gating-fixture.js'
import { memoryIdsIn, toolRun } from './memory-tool-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('K09 preserves old intent and rationale separately from pending plans and completed outcomes', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const id = s.thoughts.devRoom
    const scope = await prisma.thought.findUniqueOrThrow({ where: { id }, select: {
      organizationId: true, projectId: true, teamId: true, channelId: true,
      ownerId: true, ownerType: true, audienceId: true, audienceType: true, visibility: true,
    } })
    const eventAt = new Date('2025-02-01T09:00:00Z')
    const qualifier = 'Keep the old index until both destinations independently acknowledge the move.'
    const reasonBody = 'Archive move rationale: retain audit references across renames. '
      + 'Reviewed historical index entry. '.repeat(130) + qualifier
    const lateReason = await prisma.thought.create({ data: { ...scope,
      contentHash: randomUUID(), content: reasonBody,
      memoryCategory: 'reason', createdAt: eventAt, metadata: { event_at: eventAt.toISOString() } } })
    await prisma.thought.update({ where: { id }, data: { memoryCategory: 'intent', createdAt: eventAt,
      content: 'Archive move intent: relocate both ledgers when the migration window opens.' } })
    const pending = await prisma.thought.create({ data: { ...scope,
      contentHash: randomUUID(), content: 'Archive move pending: relocate the remaining ledger.',
      memoryCategory: 'intent', createdAt: new Date('2025-02-03T09:00:00Z') } })
    const destination = await prisma.thread.create({ data: { channelId: s.devRoomId } })
    const delivery = await prisma.message.create({ data: {
      threadId: destination.id, userId: s.devId, role: 'user', content: 'Ledger A received.',
      createdAt: new Date('2025-02-02T08:55:00Z'),
    } })
    const completed = await prisma.thought.create({ data: { ...scope,
      contentHash: randomUUID(), content: 'Archive move completed: received copy receipt for ledger A only.',
      metadata: { source_message_id: delivery.id }, createdAt: new Date('2025-02-02T09:00:00Z') } })
    const { context, run, sink } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    const read = async (thoughtId: string) => JSON.parse(await runMemoryReadTool(context, { id: thoughtId })).content
    assert.match(await read(id), /intent: relocate both/)
    const first = JSON.parse(await runMemoryReadTool(context, { id: lateReason.id }))
    assert.equal(first.id, lateReason.id)
    assert.equal(first.nextOffset, 4000)
    assert.ok(!first.content.includes(qualifier))
    const last = JSON.parse(await runMemoryReadTool(context, { id: lateReason.id, offset: first.nextOffset }))
    assert.equal(last.id, first.id)
    assert.equal(last.nextOffset, null)
    assert.equal(first.content + last.content, reasonBody)
    assert.ok(last.content.endsWith(qualifier))
    assert.equal(await read(pending.id), pending.content)
    assert.equal(await read(completed.id), completed.content)
    assert.equal(lateReason.memoryCategory, 'reason')
    assert.equal(lateReason.createdAt.toISOString(), eventAt.toISOString())
    assert.ok(lateReason.updatedAt > completed.createdAt)
    const source = sink.admittedVersions?.().find(version => version.kind === 'thought' && version.id === lateReason.id)
    assert.ok(source?.hash)
    const deps = { prisma, searchConfig: { pool, modelClient: context.memoryCaptureConfig!.modelClient } } as never
    await authorizeMemorySource(deps, { actorContext: context.actorContext } as never, run, source)
    const hidden = s.thoughts.financeRoom
    const missing = randomUUID()
    const hiddenBody = 'Archive rationale for the restricted room. ' + qualifier
    await prisma.thought.update({ where: { id: hidden }, data: { content: hiddenBody, memoryCategory: 'reason' } })
    const denied = { message: 'This memory is unavailable or its source is not readable here.' }
    for (const deniedId of [hidden, missing]) await assert.rejects(read(deniedId), denied)
    const deniedReads = await prisma.thoughtRecall.count({ where: {
      runId: run.run.id, thoughtId: { in: [hidden, missing] },
    } })
    assert.equal(deniedReads, 0)
    const entitled = await toolRun(prisma, pool, s, paHome(s.ceoPaDmId), { live: true, userId: s.ceoId })
    assert.equal(JSON.parse(await runMemoryReadTool(entitled.context, { id: hidden })).content, hiddenBody)
    const received = await prisma.message.findMany({ where: { threadId: destination.id },
      select: { id: true, content: true } })
    assert.deepEqual(received, [{ id: delivery.id, content: 'Ledger A received.' }])
    t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K09/R03', observations: {
      intentId: id, reasonId: lateReason.id, pendingId: pending.id, completionId: completed.id,
      destinationMessageId: delivery.id, qualifier, offsets: [0, first.nextOffset], sourceHash: source.hash,
      hiddenId: hidden, missingId: missing, deniedReads, matchedRead: true, originalEventAt: eventAt,
    } }))
    t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K09/R11', observations: {
      eventAt, lateArrival: lateReason.updatedAt, olderReason: lateReason.id,
      pendingIntent: pending.id, completedEvidence: completed.id, bodiesIndependent: true,
    } }))
    const original = sink.admittedVersions?.().find(version => version.kind === 'thought' && version.id === id)
    assert.ok(original)
    const recheck = () => authorizeMemorySource(deps, { actorContext: context.actorContext } as never, run, original)
    await supersedeMemory(pool, { thoughtId: id, supersededBy: pending.id })
    await assert.rejects(recheck(), /withdrawn/)
    const record = (runId: string) => auditThought(pool, { thoughtId: id, action: 'replaced',
      actorType: 'agent', actorId: run.agent.id, diff: { runId, nextId: pending.id } })
    await record(randomUUID())
    await assert.rejects(recheck(), /withdrawn/)
    await record(run.run.id)
    await recheck()
    await assert.rejects(read(id), /unavailable|not readable/)
    const history = await runMemorySearchTool(context, { query: pending.id, history: true })
    assert.deepEqual(memoryIdsIn(history), [id, pending.id].sort())
    assert.match(history, /Earlier versions, replaced/)
    assert.doesNotMatch(history, /received copy receipt/)
    await prisma.thought.update({ where: { id }, data: { metadata: {
      superseded_by: pending.id, remember_admission: 'forgotten',
    } } })
    await assert.rejects(recheck(), /withdrawn/)
    t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K09/R07', observations: {
      replacement: pending.id, retired: id, exactReadOfRetiredDenied: true, authorizedHistoryPreserved: true,
      unrelatedOutcomeNotInHistory: true,
    } }))
  })
})

runDatabaseTest('K16 resolves the original after a lossy summary and prevents resurrection after source Forget', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const id = s.thoughts.devRoom
    const room = devRoom(s)
    const thread = await prisma.thread.create({ data: { channelId: room.channelId } })
    const message = await prisma.message.create({ data: { threadId: thread.id, role: 'user', userId: s.devId,
      content: 'Approve distribution to the support team only after the embargo lifts.' } })
    const provenance = { source_message_id: message.id, source_channel_id: room.channelId,
      source_thread_id: thread.id, source_audience: 'channel' }
    const row = await prisma.thought.update({ where: { id }, data: { content: 'Distribution was approved.',
      metadata: { ...provenance, memory_origin: 'user_conversation_summary' } } })
    const original = await prisma.thought.create({ data: {
      contentHash: randomUUID(), content: message.content, organizationId: s.organizationId, teamId: s.teamId,
      projectId: s.projectId, channelId: room.channelId, threadId: thread.id, ownerId: row.ownerId,
      ownerType: row.ownerType, visibility: row.visibility, audienceId: row.audienceId, audienceType: row.audienceType,
      metadata: { ...provenance, memory_origin: 'user_authored_team_message' },
    } })
    const { context, sink } = await toolRun(prisma, pool, s, room, { live: true, userId: s.devId })
    const summary = await runMemorySearchTool(context, { query: id })
    assert.match(summary, /record=summary/)
    assert.doesNotMatch(summary, /embargo/)
    const body = JSON.parse(await runMemoryReadTool(context, { id: original.id }))
    assert.equal(body.content, message.content)
    await assert.rejects(runMemoryReadTool(context, { id: s.thoughts.financeRoom }), /unavailable|not readable/)
    const proof = sink.admittedVersions!().find(source => source.kind === 'thought' && source.id === id)
    assert.ok(proof)
    const deps = { prisma, searchConfig: { pool, modelClient: context.memoryCaptureConfig!.modelClient } } as never
    const payload = { actorContext: context.actorContext } as never
    await authorizeMemorySource(deps, payload, context.runContext!, proof)
    await prisma.message.update({ where: { id: message.id }, data: { deletedAt: new Date() } })
    const removed = await forgetMessageThoughts({ messageId: message.id, organizationId: s.organizationId }, pool)
    assert.equal(removed, 2)
    const fresh = await toolRun(prisma, pool, s, room, { live: true, userId: s.devId })
    await assert.rejects(authorizeMemorySource(deps, payload, fresh.run, proof), /withdrawn|readable/)
    for (const retired of [id, original.id]) {
      await assert.rejects(runMemoryReadTool(fresh.context, { id: retired }), /unavailable|not readable/)
    }
    t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K16/R07', observations: {
      summary: id, sourceMessage: message.id, original: original.id, removed, staleSummaryDeniedInFreshRun: true,
      qualifierPresentOnlyInOriginal: true,
    } }))
  })
})

runDatabaseTest('K07 exposes concurrent approved decisions until an authorized later correction retires both', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const room = devRoom(s)
    const thread = await prisma.thread.create({ data: { channelId: room.channelId } })
    const scope = await prisma.thought.findUniqueOrThrow({ where: { id: s.thoughts.devRoom }, select: {
      organizationId: true, projectId: true, teamId: true, channelId: true,
      ownerId: true, ownerType: true, audienceId: true, audienceType: true, visibility: true,
    } })
    const fileApproval = async (content: string, eventAt: Date, effectiveAt: Date, arrivedAt: Date) => {
      const source = await prisma.message.create({ data: { threadId: thread.id, role: 'user',
        userId: s.devId, content, createdAt: eventAt } })
      return prisma.thought.create({ data: { ...scope, contentHash: randomUUID(), content, createdAt: arrivedAt,
        metadata: { kind: 'decision', source_message_id: source.id, source_channel_id: room.channelId,
          source_thread_id: thread.id, event_at: eventAt.toISOString(), effective_at: effectiveAt.toISOString() } } })
    }
    const approvalDay = new Date('2025-05-01T09:00:00Z')
    const effectiveDay = new Date('2025-05-10T00:00:00Z')
    const laterApproval = new Date('2025-05-30T09:00:00Z')
    const east = await fileApproval('Approved option: route the archive to East. Reason: coverage.', approvalDay, effectiveDay, approvalDay)
    const west = await fileApproval('Approved option: route the archive to West. Reason: storage.', approvalDay, effectiveDay, laterApproval)
    await prisma.message.createMany({ data: Array.from({ length: 10 }, () => ({
      threadId: thread.id, role: 'assistant', content: east.content,
    })) })
    await prisma.message.create({ data: { threadId: thread.id, role: 'user', userId: s.devId,
      content: 'Unapproved suggestion: route the archive to North.' } })
    const { context } = await toolRun(prisma, pool, s, room, { live: true, userId: s.devId })
    for (const decision of [east, west]) {
      const body = JSON.parse(await runMemoryReadTool(context, { id: decision.id }))
      assert.equal(body.content, decision.content)
    }
    const correction = await fileApproval('Corrected approval: route the archive to Central. Reason: staffing.',
      laterApproval, new Date('2025-06-01T00:00:00Z'), laterApproval)
    for (const decision of [east, west]) {
      await supersedeMemory(pool, { thoughtId: decision.id, supersededBy: correction.id })
      await assert.rejects(runMemoryReadTool(context, { id: decision.id }), /unavailable|not readable/)
    }
    const history = await runMemorySearchTool(context, { query: correction.id, history: true })
    assert.deepEqual(memoryIdsIn(history), [correction.id, east.id, west.id].sort())
    assert.doesNotMatch(history, /North/)
    t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K07/R11', observations: {
      concurrentApprovals: [east.id, west.id], eventsAt: approvalDay, originalEffectiveAt: effectiveDay,
      firstArrival: east.createdAt, lateArrival: west.createdAt, correction: correction.id,
      bothPriorApprovalsReadableBeforeCorrection: true, ordinaryReadsRejectBothRetired: true,
      historyContainsBoth: true, echoesAndUnapprovedSuggestionNotHistory: true,
    } }))
  })
})

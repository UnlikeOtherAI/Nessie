import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'

import { supersedeMemory } from '../../../packages/memory/src/consolidation-filing.js'
import { runMemoryReadTool } from '../../src/run/pa-tools/memory-read.js'
import { runMemorySearchTool } from '../../src/run/pa-tools/memory-tools.js'
import { devRoom, embedQuestion, paHome, withSeed } from './memory-gating-fixture.js'
import { memoryIdsIn, toolRun } from './memory-tool-fixture.js'
import { runDatabaseTest } from './support.js'

const qualifier = 'Borealis exception: only the Prague archive applies after 2024-05-03.'
type Page = { id: string; content: string; nextOffset: number | null }

runDatabaseTest('K23 inventories older records, reads exact bytes and keeps search coverage and missing sources distinct', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const room = devRoom(s)
    const visible = s.thoughts.devRoom
    const hidden = s.thoughts.financeRoom
    const absent = randomUUID()
    const old = new Date('2024-04-01T12:00:00Z')
    const recent = new Date('2025-01-01T12:00:00Z')
    const thread = await prisma.thread.create({ data: { channelId: room.channelId } })
    const source = await prisma.message.create({ data: { threadId: thread.id, userId: s.devId,
      role: 'user', content: qualifier, createdAt: old } })
    const scope = await prisma.thought.findUniqueOrThrow({ where: { id: visible }, select: {
      organizationId: true, teamId: true, projectId: true, channelId: true, ownerId: true, ownerType: true,
      audienceId: true, audienceType: true, visibility: true,
    } })
    const revision = randomUUID()
    const metadata = { kind: 'knowledge', subject: 'other', source_message_id: source.id,
      source_channel_id: room.channelId, source_thread_id: thread.id }
    const cases = [
      { name: 'missing-kind', metadata: { ...metadata, kind: undefined }, vector: true },
      { name: 'missing-subject', metadata: { ...metadata, subject: undefined }, vector: true },
      { name: 'missing-vector', metadata, vector: false },
      { name: 'missing-link', metadata, vector: true },
      { name: 'no-metadata', metadata: null, vector: false },
    ] as const
    const cohort = []
    for (const entry of cases) {
      const linkedRevision = entry.metadata && entry.name !== 'missing-link' ? randomUUID() : null
      const storedMetadata = entry.metadata && Object.fromEntries(
        Object.entries({ ...entry.metadata, ...(linkedRevision ? { remember_revision_id: linkedRevision } : {}) })
          .filter(([, value]) => value !== undefined))
      const content = 'Borealis archived wording ' + entry.name + ' ' + 'vá '.repeat(1450) + qualifier
      const thought = await prisma.thought.create({ data: { ...scope, threadId: thread.id,
        contentHash: randomUUID(), content, memoryCategory: 'reason', createdAt: old,
        metadata: storedMetadata ?? Prisma.DbNull,
      } })
      if (entry.vector) await pool.query('UPDATE thoughts SET embedding=$2::vector WHERE id=$1',
        [thought.id, '[' + (await embedQuestion('Borealis')).join(',') + ']'])
      cohort.push({ ...entry, id: thought.id, content, linkedRevision, storedMetadata })
    }
    const linked = cohort.find(entry => entry.name === 'missing-link')!
    await prisma.thought.update({ where: { id: linked.id }, data: { metadata: {
      ...metadata, remember_revision_id: revision, remember_admission: 'admitted',
    } } })
    await prisma.thought.update({ where: { id: visible }, data: {
      content: 'Borealis current wording permits transfer only after dispatch.', metadata, createdAt: recent,
    } })
    await prisma.thought.update({ where: { id: hidden }, data: {
      content: 'Borealis hidden twin: the private exception requires legal review.', createdAt: old, metadata: Prisma.DbNull,
    } })

    const { context, sink, run } = await toolRun(prisma, pool, s, room, { live: true, userId: s.devId })
    const newer = JSON.parse(await runMemoryReadTool(context, { id: visible })) as Page
    assert.match(newer.content, /current wording/)
    await assert.rejects(runMemoryReadTool(context, { id: revision }), /linked memory service is unavailable/i)
    await prisma.thought.update({ where: { id: linked.id }, data: { metadata } })
    const unplaced = await prisma.thought.create({ data: { ...scope, contentHash: randomUUID(),
      content: 'Borealis source with no audience or metadata.', createdAt: old, audienceType: null, audienceId: null,
      metadata: Prisma.DbNull } })
    const denial = { message: 'This memory is unavailable or its source is not readable here.' }
    for (const id of [absent, hidden, revision, unplaced.id]) await assert.rejects(runMemoryReadTool(context, { id }), denial)

    const inventoryIds = [...cohort.map(entry => entry.id), absent, visible, hidden]
    const inventory = await pool.query<{ id: string; vector: boolean; metadata: unknown }>(
      'SELECT id, embedding IS NOT NULL AS vector, metadata FROM thoughts WHERE id = ANY($1::uuid[])', [inventoryIds],
    )
    assert.equal(inventory.rows.length, 7)
    assert.ok(inventory.rows.some(row => row.id === hidden))
    assert.ok(!inventory.rows.some(row => row.id === absent))
    for (const entry of cohort) {
      const stored = inventory.rows.find(row => row.id === entry.id)
      assert.equal(stored?.vector, entry.vector)
      assert.deepEqual(stored?.metadata, entry.storedMetadata)
      if (entry.linkedRevision) {
        await assert.rejects(runMemoryReadTool(context, { id: entry.linkedRevision }), /linked memory service is unavailable/i)
        assert.equal(await prisma.thoughtRecall.count({ where: { runId: run.run.id, thoughtId: entry.id } }), 0)
        const localMetadata = { ...entry.storedMetadata }
        delete localMetadata.remember_revision_id
        await prisma.thought.update({ where: { id: entry.id }, data: { metadata: localMetadata } })
      }
      const first = JSON.parse(await runMemoryReadTool(context, { id: entry.id })) as Page
      assert.equal(first.nextOffset, 4000)
      const last = JSON.parse(await runMemoryReadTool(context, { id: entry.id, offset: first.nextOffset })) as Page
      assert.equal(last.nextOffset, null)
      assert.equal(last.id, entry.id)
      assert.ok(last.content.endsWith(qualifier))
      assert.deepEqual(Buffer.from(first.content + last.content), Buffer.from(entry.content))
      assert.ok(sink.admittedVersions!().some(proof => proof.id === entry.id && proof.kind === 'thought' && proof.hash))
    }
    assert.equal(await prisma.thoughtRecall.count({ where: { runId: run.run.id, thoughtId: { in: [hidden, absent, unplaced.id] } } }), 0)
    const receipt = { cohort: cohort.map(({ id, name, vector, linkedRevision }) => ({ id, name, vector, linkedRevision })), visible, hidden, absent,
      sourceMessage: source.id, unknownAudienceDenied: unplaced.id, exactBytes: true, hiddenAndMissingDenialsIdentical: true, noDeniedReceipt: true }
    t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K23/R02', observations: receipt }))

    const noVector = cohort.find(entry => entry.name === 'missing-vector')!.id
    const noMetadata = cohort.find(entry => entry.name === 'no-metadata')!.id
    let embeddingCalls = 0
    context.memoryCaptureConfig!.modelClient = { embed: async (query: string) => {
      embeddingCalls++
      return embedQuestion(query)
    }, embeddingModel: 'test-embedding' } as never
    const defaultResult = await runMemorySearchTool(context, { query: 'Borealis', limit: 20 })
    assert.equal(embeddingCalls, 1)
    assert.ok(memoryIdsIn(defaultResult).includes(noVector))
    assert.ok(memoryIdsIn(defaultResult).includes(noMetadata))
    assert.ok(!memoryIdsIn(defaultResult).includes(hidden))
    assert.ok(!memoryIdsIn(defaultResult).includes(unplaced.id))
    context.memoryCaptureConfig!.lexicalOnly = true
    const lexical = await runMemorySearchTool(context, { query: 'Borealis archive', limit: 20 })
    assert.equal(embeddingCalls, 1, 'configured lexical search bypasses query embeddings')
    assert.ok(memoryIdsIn(lexical).includes(noVector))
    assert.ok(!memoryIdsIn(lexical).includes(hidden))
    assert.match(await runMemorySearchTool(context, { query: 'xyzzynotindexed' }), /No memories matched.*lexical search only/)
    const ranks = await prisma.thoughtRecall.findMany({ where: {
      runId: run.run.id, thoughtId: { in: [noVector, noMetadata] }, queryText: { in: ['Borealis', 'Borealis archive'] },
    }, select: { thoughtId: true, retrievalMode: true, rankPosition: true } })
    assert.ok(ranks.some(row => row.thoughtId === noVector && row.retrievalMode === 'hybrid'))
    assert.ok(ranks.some(row => row.thoughtId === noVector && row.retrievalMode === 'lexical'))
    t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K23/R04', observations: {
      ranks, embeddingCalls, storedVectorAbsent: true, hybridRecoveredLexically: true, explicitLexicalRecovered: true,
    } }))

    context.memoryCaptureConfig!.lexicalOnly = false
    context.memoryCaptureConfig!.modelClient = {
      embed: async () => { throw new Error('synthetic embedding outage') }, embeddingModel: 'test-embedding',
    } as never
    await assert.rejects(runMemorySearchTool(context, { query: 'Borealis pending embed' }), /synthetic embedding outage/)
    assert.equal(await prisma.thoughtRecall.count({ where: { runId: run.run.id, queryText: 'Borealis pending embed' } }), 0)
    await supersedeMemory(pool, { thoughtId: noMetadata, supersededBy: visible })
    const current = await runMemorySearchTool(context, { query: visible })
    assert.deepEqual(memoryIdsIn(current), [visible])
    const history = await runMemorySearchTool(context, { query: visible, history: true })
    assert.deepEqual(memoryIdsIn(history), [noMetadata, visible].sort())
    t.diagnostic('catalogue-legacy ' + JSON.stringify({ pair: 'K23/R03', ...receipt,
      historyOnlyAfterRetirement: true, supportedCurrentSourceReadable: true, independentLinkedArmsDeniedUntilDetached: true }))
    const unattended = await toolRun(prisma, pool, s, paHome(s.devPaDmId), { live: false, userId: s.devId })
    unattended.context.actorContext = {
      ...unattended.context.actorContext, actor: { actorType: 'agent', actorId: s.paAgentId, roles: [] },
      actionContext: { requestId: randomUUID(), teamId: s.teamId },
    }
    unattended.context.memoryCaptureConfig!.modelClient = context.memoryCaptureConfig!.modelClient
    const unsearched = await runMemorySearchTool(unattended.context, { query: 'Borealis' })
    assert.equal(unsearched, 'No memory search ran for this conversation.')
    assert.equal(await prisma.thoughtRecall.count({ where: { runId: unattended.run.run.id } }), 0)
    t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K23/R12', observations: {
      deliberatelyAbsent: absent, hidden, unknownAudience: unplaced.id, lexicalNoMatch: true, unsearched,
      failedSearchLoggedNoRecall: true, disconnectedLinkDeniedWithoutLocalBody: true,
    } }))
    t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K23/R19', observations: {
      searchedEmptyDistinctFromFailedEmbedding: true, failedSearchLoggedNoRecall: true,
      missingStoredVectorDidNotPreventDefaultSearch: true, disconnectedLinkDeniedWithoutLocalBody: true,
      retiredNoMetadataVisibleOnlyInRequestedHistory: true,
    } }))
  })
})

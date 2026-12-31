import { authorizeMemorySource } from '../../src/run/execute/memory-source-authority.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { captureThought, captureUserMessageMemory, forgetMessageThoughts } from '@nessie/memory'
import { roomShareOf } from '../../src/run/execute/agent-message.js'
import { buildMemoryContext, recallMemories } from '../../src/run/execute/memory.js'
import { authorizeContextSources, currentContextSourceReceipt } from '../../src/run/execute/context-source-authority.js'
import { resolveDisclosureViewer } from '../../src/run/execute/disclosure-viewer.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { runMemorySaveTool, runMemorySearchTool } from '../../src/run/pa-tools/memory-tools.js'
import { runMemoryReadTool } from '../../src/run/pa-tools/memory-read.js'
import { runDatabaseTest } from './support.js'
import { devRoom, paHome, recallDetailsIn, recallIn, withSeed } from './memory-gating-fixture.js'
import { generativeCalls, memoryIdsIn, modelClient, toolRun } from './memory-tool-fixture.js'

runDatabaseTest('rule 3: the developers room never recalls finance, even for the CEO who may open it', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    for (const asker of [s.ceoId, s.devId]) {
      const sink = createConsumedSourceSink()
      assert.deepEqual(await recallIn(prisma, pool, s, devRoom(s), asker, sink), [s.thoughts.devRoom])
      assert.ok(!sink.list().some((scope) => scope.scopeId === s.financeRoomId || scope.scopeId === s.financeProjectId))
    }
  })
})

runDatabaseTest('a memory of another team is never recalled, whatever its audience', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const recalled = await recallIn(prisma, pool, s, paHome(s.ceoPaDmId), s.ceoId)
    assert.ok(!recalled.includes(s.thoughts.otherTeam))
    // The CEO's own home reaches everything the CEO may open in this team.
    assert.ok(recalled.includes(s.thoughts.financeRoom))
    assert.ok(recalled.includes(s.thoughts.financeProject))
  })
})

runDatabaseTest('rule 5: a memory whose room is gone is private to the person it was learned with', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const devHome = await recallIn(prisma, pool, s, paHome(s.devPaDmId), s.devId)
    assert.ok(devHome.includes(s.thoughts.goneRoom), 'the developer recalls it in their own home')
    assert.ok(!devHome.includes(s.thoughts.noPerson), 'a memory nobody can place is nobody\'s')

    // The CEO was in the old room too, but did not learn it.
    const ceoHome = await recallIn(prisma, pool, s, paHome(s.ceoPaDmId), s.ceoId)
    assert.ok(!ceoHome.includes(s.thoughts.goneRoom))
    assert.ok(!ceoHome.includes(s.thoughts.noPerson))

    // And never in a shared room, not even for the developer.
    const shared = await recallIn(prisma, pool, s, devRoom(s), s.devId)
    assert.ok(!shared.includes(s.thoughts.goneRoom))
  })
})

runDatabaseTest('PA optional recall keeps the readable native copy when a sibling source grant is withdrawn', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const projectGrant = await prisma.projectMember.create({ data: { projectId: s.financeProjectId, userId: s.devId } })
    const channelGrant = await prisma.channelMember.create({ data: { channelId: s.financeRoomId, userId: s.devId } })
    const seedMessage = async (channelId: string, content: string) => {
      const thread = await prisma.thread.create({ data: { channelId, title: 'Lantern fixture' } })
      return prisma.message.create({ data: { threadId: thread.id, userId: s.devId, role: 'user', content } })
    }
    const common = { organizationId: s.organizationId, teamId: s.teamId, userId: s.devId }
    const capture = { pool, modelClient: modelClient as never }
    const summaryAnchor = await seedMessage(s.devPaDmId, 'Spend: Lantern customs review was discussed.')
    const readable = await captureThought({
      ...common, channelId: s.devPaDmId, threadId: summaryAnchor.threadId, projectId: s.projectId,
      ownerType: 'user', ownerId: s.devId, audienceType: 'user', audienceId: s.devId, visibility: 'private',
      content: 'Spend: Lantern customs review, the decision was recorded.', skipExtraction: true,
      metadata: { memory_origin: 'user_conversation_summary', source_audience: 'dm',
        source_message_id: summaryAnchor.id, source_channel_id: s.devPaDmId, source_thread_id: summaryAnchor.threadId },
      privateConversationSources: [{ sourceChannelId: s.devPaDmId, sourceAuthorUserId: s.devId }],
    }, capture)
    const published = await captureThought({
      ...common, channelId: s.devPaDmId, threadId: summaryAnchor.threadId, projectId: s.projectId,
      ownerType: 'agent', ownerId: s.paAgentId, audienceType: 'channel', audienceId: s.devPaDmId,
      visibility: 'channel', content: 'Lantern customs review: the home keeps an independent checklist.', skipExtraction: true,
    }, capture)
    const message = await seedMessage(s.financeRoomId, 'Spend: Lantern customs review, wait for the semaphore.')
    const original = await captureUserMessageMemory({
      ...common, channelId: s.financeRoomId, threadId: message.threadId, projectId: s.financeProjectId,
      messageId: message.id, content: message.content, sourceAudience: 'channel', memoryOrigin: 'user_authored_team_message',
      privateConversationSources: [{ sourceChannelId: s.financeRoomId, sourceAuthorUserId: s.devId }],
    }, capture)
    const room = paHome(s.devPaDmId)
    const entitled = await toolRun(prisma, pool, s, room, { live: true, userId: s.devId })
    assert.equal(JSON.parse(await runMemoryReadTool(entitled.context, { id: original.id })).content, original.content)

    const recall = async () => {
      const { context, sink } = await toolRun(prisma, pool, s, room, { live: false, userId: s.devId })
      const payload = { actorContext: context.actorContext }
      const entitlements = { kind: 'local' as const, organizationId: s.organizationId, userId: s.devId }
      const viewer = await resolveDisclosureViewer(prisma, payload as never, s.organizationId, s.teamId, entitlements)
      const deps = { prisma, searchConfig: { pool, modelClient: context.memoryCaptureConfig!.modelClient, lexicalOnly: true } }
      const run = context.runContext!
      const result = await recallMemories(deps, run, payload, 'spend', entitlements,
        { optionalRecallViewer: viewer, limit: 20 })
      await authorizeContextSources(deps as never, payload as never, run, [currentContextSourceReceipt(run)])
      return { result, sink }
    }

    const search = async (query: string, live = false) => {
      const { context, run, sink } = await toolRun(prisma, pool, s, room, { live, userId: s.devId })
      context.memoryCaptureConfig!.lexicalOnly = true
      const output = await runMemorySearchTool(context, { query, limit: 20 })
      const receipts = await prisma.thoughtRecall.findMany({ where: { runId: run.run.id },
        select: { thoughtId: true, wasReferenced: true, appliedAt: true } })
      const deps = { prisma, searchConfig: { pool, modelClient: context.memoryCaptureConfig!.modelClient } }
      await authorizeContextSources(deps as never, { actorContext: context.actorContext } as never,
        context.runContext!, [currentContextSourceReceipt(context.runContext!)])
      return { output, receipts, sink }
    }
    const query = 'Lantern customs review'
    const assertSearch = (result: Awaited<ReturnType<typeof search>>, ids: string[]) => {
      assert.deepEqual(memoryIdsIn(result.output), [...ids].sort())
      assert.deepEqual(result.receipts.map(row => row.thoughtId).sort(), [...ids].sort())
      assert.ok(result.receipts.every(row => row.wasReferenced && row.appliedAt))
    }

    const allowed = await recall()
    assert.ok(allowed.result.memories.some(memory => memory.id === readable.id))
    assert.ok(allowed.result.memories.some(memory => memory.id === original.id))
    assertSearch(await search(query), [readable.id, original.id, published.id])
    await prisma.channelMember.delete({ where: { id: channelGrant.id } })
    await prisma.projectMember.delete({ where: { id: projectGrant.id } })

    const withdrawn = await recall()
    assert.ok(withdrawn.result.memories.some(memory => memory.id === readable.id))
    assert.ok(!withdrawn.result.memories.some(memory => memory.id === original.id))
    assert.ok(withdrawn.sink.admittedVersions?.().some(version => version.id === readable.id))
    assert.ok(!withdrawn.sink.admittedVersions?.().some(version => version.id === original.id))
    assert.ok(!withdrawn.sink.list().some(scope => scope.scopeId === s.financeRoomId))
    assert.ok(!withdrawn.result.memories.some(memory => memory.id === s.thoughts.goneRoom))
    assert.deepEqual(withdrawn.sink.ownedRequestedMemoryScopes(), [])
    for (const live of [false, true]) {
      const mixed = await search(query, live)
      assertSearch(mixed, [readable.id, published.id])
      assert.ok(!mixed.output.includes('semaphore') && !mixed.output.includes(original.id))
      assert.ok(!mixed.sink.list().some(scope => scope.scopeId === s.financeRoomId))
      const deniedOnly = await search('semaphore', live)
      assert.match(deniedOnly.output, /^No memories matched/)
      assertSearch(deniedOnly, [])
      assert.deepEqual(deniedOnly.sink.list(), [])
    }

    const owner = await toolRun(prisma, pool, s, room, { live: true, userId: s.devId })
    const orphanQuery = 'private list of spend ideas'
    owner.context.memoryCaptureConfig!.lexicalOnly = true
    assert.deepEqual(memoryIdsIn(await runMemorySearchTool(owner.context, { query: orphanQuery })), [s.thoughts.goneRoom])
    assert.deepEqual(owner.sink.ownedRequestedMemoryScopes(), [{ scopeType: 'channel', scopeId: s.goneRoomId }])
    assert.ok(!owner.sink.requester()?.scopeKeys.has('channel:' + s.goneRoomId))
    const ownerDeps = { prisma, searchConfig: { pool, modelClient: owner.context.memoryCaptureConfig!.modelClient } }
    await assert.rejects(authorizeContextSources(ownerDeps as never, { actorContext: owner.context.actorContext } as never,
      owner.context.runContext!, [currentContextSourceReceipt(owner.context.runContext!)]),
    /A retained context source was revoked or cannot be traced/)

    const unrelated = await toolRun(prisma, pool, s, paHome(s.ceoPaDmId), { live: true, userId: s.ceoId })
    unrelated.context.memoryCaptureConfig!.lexicalOnly = true
    assert.deepEqual(memoryIdsIn(await runMemorySearchTool(unrelated.context, { query: orphanQuery })), [])
    assert.deepEqual(unrelated.sink.ownedRequestedMemoryScopes(), [])

    assert.equal(await forgetMessageThoughts({ organizationId: s.organizationId, messageId: message.id }, pool), 1)
    assert.equal(await prisma.message.count({ where: { id: message.id, deletedAt: null } }), 1)
    assertSearch(await search(query), [readable.id, published.id])
    assertSearch(await search('semaphore'), [])
  })
})

// ── Rule 4 and the memory tools ─────────────────────────────────────────────

runDatabaseTest('memory_read rechecks guessed ids, agent privacy, suppression and each page without inference', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const { context, sink } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    context.memoryCaptureConfig!.modelClient = { embeddingModel: 'unused',
      embed: async () => { throw new Error('An exact memory read must not embed.') } } as never
    for (const id of [s.thoughts.financeRoom, s.thoughts.otherTeam, randomUUID()]) {
      await assert.rejects(runMemoryReadTool(context, { id }), /unavailable|not readable/)
    }
    const id = s.thoughts.devRoom
    await prisma.thought.update({ where: { id }, data: { privateToAgentId: s.paAgentId } })
    await assert.rejects(runMemoryReadTool(context, { id }), /unavailable|not readable/)
    await prisma.thought.update({ where: { id }, data: { privateToAgentId: null, metadata: { suppressed: true } } })
    await assert.rejects(runMemoryReadTool(context, { id }), /unavailable|not readable/)
    await prisma.thought.update({ where: { id }, data: { metadata: {}, content: 'visible body '.repeat(400) } })
    const first = JSON.parse(await runMemoryReadTool(context, { id })) as { nextOffset: number; content: string }
    assert.equal(first.nextOffset, 4000)
    assert.equal(first.content.length, 4000)
    assert.deepEqual(memoryIdsIn(await runMemorySearchTool(context, { query: id })), [id],
      'an exact memory id uses the live gate without embedding')
    assert.ok(sink.list().some(scope => scope.scopeId === s.devRoomId), 'lineage is stamped before the body returns')
    const proof = sink.admittedVersions!().find(source => source.kind === 'thought' && source.id === id)
    assert.ok(proof, 'a durable source version accompanies bytes before a note can retain them')
    const deps = { prisma, searchConfig: { pool, modelClient: context.memoryCaptureConfig!.modelClient } } as never
    await authorizeMemorySource(deps, { actorContext: context.actorContext } as never, context.runContext!, proof)
    await prisma.thought.update({ where: { id }, data: { deletedAt: new Date() } })
    await assert.rejects(authorizeMemorySource(deps, { actorContext: context.actorContext } as never,
      context.runContext!, proof), /withdrawn|no longer readable/)

    await assert.rejects(runMemoryReadTool(context, { id, offset: first.nextOffset }), /unavailable|not readable/)
  })
})

runDatabaseTest('search bodies enter the applied ledger once; learned indexes do not count as body reads', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const id = s.thoughts.devRoom
    const { context, run } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    const before = await prisma.thought.findUniqueOrThrow({ where: { id }, select: { appliedCount: true } })
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const body = await runMemorySearchTool(context, { query: id })
      assert.match(body, /view=body/)
      assert.match(body, /Use memory_read to open an index or a truncated preview/)
    }
    const after = await prisma.thought.findUniqueOrThrow({ where: { id }, select: { appliedCount: true } })
    assert.equal(after.appliedCount, before.appliedCount + 1)
    assert.equal(await prisma.thoughtRecall.count({ where: { thoughtId: id, runId: run.run.id,
      appliedAt: { not: null } } }), 1)

    await prisma.thought.update({ where: { id }, data: { content: 'Body hidden until an explicit read.', metadata: {
      learning: { kind: 'template', state: 'candidate', descriptor: 'Spend template', applicability: 'Spend reports',
        toolNames: [], evidence: { runIds: [], toolCallIds: [] }, supersedes: [], uncertainty: 0.5, provenance: 'observed' },
    } } })
    const indexed = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    const index = await runMemorySearchTool(indexed.context, { query: id })
    assert.match(index, /view=index/)
    assert.doesNotMatch(index, /Body hidden/)
    assert.equal(await prisma.thoughtRecall.count({ where: { thoughtId: id, runId: indexed.run.run.id,
      appliedAt: { not: null } } }), 0)
  })
})

runDatabaseTest('raw message capture indexes original text and source without generative enrichment', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const room = devRoom(s)
    const thread = await prisma.thread.create({ data: { channelId: room.channelId } })
    const content = `Original spend request ${randomUUID()}; no inferred task completion.`
    const message = await prisma.message.create({ data: { threadId: thread.id, role: 'user', userId: s.devId, content } })
    const before = generativeCalls.length
    const saved = await captureUserMessageMemory({ channelId: room.channelId, content,
      memoryOrigin: 'user_authored_team_message', messageId: message.id, organizationId: s.organizationId,
      projectId: s.projectId, teamId: s.teamId, sourceAudience: 'channel', threadId: thread.id, userId: s.devId,
      actorType: 'user', actorId: s.devId, privateConversationSources: [],
    }, { modelClient: modelClient as never, pool })
    assert.equal(generativeCalls.length, before, 'the raw copy needs no metadata or reasoning inference')
    const row = await prisma.thought.findUniqueOrThrow({ where: { id: saved.id } })
    assert.equal(row.content, content)
    assert.equal(row.memoryCategory, 'fact', 'provenance-only metadata uses the existing unclassified fallback')
    assert.deepEqual(row.metadata, { memory_origin: 'user_authored_team_message', source_audience: 'channel',
      source_channel_id: room.channelId, source_message_id: message.id, source_thread_id: thread.id })
    const index = await pool.query('SELECT embedding IS NOT NULL AS indexed FROM thoughts WHERE id=$1', [saved.id])
    assert.equal(index.rows[0]?.indexed, true)
  })
})

runDatabaseTest('ordinary recall omits the current captured request and preserves earlier messages and exact reads', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const room = devRoom(s)
    const id = s.thoughts.devRoom
    const thought = await prisma.thought.findUniqueOrThrow({ where: { id } })
    const thread = await prisma.thread.create({ data: { channelId: room.channelId } })
    const message = () => prisma.message.create({ data: { threadId: thread.id, role: 'user',
      userId: s.devId, content: thought.content } })
    const earlier = await message()
    const current = await message()
    const metadata = (source: string) => ({ memory_origin: 'user_authored_team_message', source_message_id: source,
      source_channel_id: room.channelId, source_thread_id: thread.id, source_audience: 'channel' })
    await prisma.thought.update({ where: { id }, data: { metadata: metadata(earlier.id), ownerType: 'user',
      ownerId: s.devId, userId: s.devId, audienceType: 'user', audienceId: s.devId, visibility: 'private',
      threadId: thread.id, memoryCategory: 'intent' } })
    const previous = await toolRun(prisma, pool, s, room, { live: true, userId: s.devId, messageId: current.id })
    const history = await runMemorySearchTool(previous.context, { query: 'spend', limit: 20 })
    assert.ok(memoryIdsIn(history).includes(id))
    assert.match(history, /record=user_message/)
    assert.match(history, /not proof that work was completed/)

    await prisma.thought.update({ where: { id }, data: { metadata: metadata(current.id) } })
    const now = await toolRun(prisma, pool, s, room, { live: true, userId: s.devId, messageId: current.id })
    const result = await runMemorySearchTool(now.context, { query: 'spend', limit: 20 })
    assert.ok(!memoryIdsIn(result).includes(id), 'the current prompt is not evidence of earlier work')
    assert.equal(await prisma.thoughtRecall.count({ where: { thoughtId: id, runId: now.run.run.id } }), 0)
    assert.equal((await prisma.thought.findUniqueOrThrow({ where: { id } })).deletedAt, null)
    const exact = JSON.parse(await runMemoryReadTool(now.context, { id })) as { content: string }
    assert.equal(exact.content, thought.content, 'an intentional authorized read still works')
  })
})

runDatabaseTest('rule 4: the CEO asks in the developers room and the answer is the room\'s own', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const { context, run } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.ceoId })
    const output = await runMemorySearchTool(context, { limit: 10, query: 'spend' })
    const found = memoryIdsIn(output)
    // What the CEO said in the locked finance room, which the agent works in.
    assert.ok(found.includes(s.thoughts.financeRoom), output)
    assert.ok(!found.includes(s.thoughts.cfoNote), 'a vendor question would find that; this one does not')
    assert.ok(!found.includes(s.thoughts.otherTeam), 'never another team')
    assert.ok(!found.includes(s.thoughts.goneRoom), 'never another person\'s gone-room memory')
    assert.match(output, /sourceLink=\/channels\//)
    // The finance read is the CEO's own request, so the reply is the room's.
    assert.deepEqual(roomShareOf(run as never), { requestedBy: s.ceoId, restriction: [], sharedBy: null })
  })
})

runDatabaseTest('the CFO\'s words in the finance room are the CEO\'s to share: the CEO reads that room', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const { context, run } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.ceoId })
    const found = memoryIdsIn(await runMemorySearchTool(context, { limit: 10, query: 'vendor discount' }))
    assert.deepEqual(found, [s.thoughts.cfoNote])
    // Requester authority: who wrote in the finance room does not matter, the
    // CEO asking can open it, so the answer is the developers' room's own.
    assert.deepEqual(roomShareOf(run as never), { requestedBy: s.ceoId, restriction: [], sharedBy: null })
  })
})

runDatabaseTest('a developer who cannot open finance gets none of it, asking the same thing', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const { context, run } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    const found = memoryIdsIn(await runMemorySearchTool(context, { limit: 10, query: 'spend' }))
    assert.ok(found.includes(s.thoughts.devRoom))
    assert.ok(!found.includes(s.thoughts.financeRoom))
    assert.ok(!found.includes(s.thoughts.financeProject))
    assert.ok(!found.includes(s.thoughts.noPerson))
    // The developer's own memory from the room since deleted is theirs to find
    // (rule 5), and in their own turn theirs to share: the reply is the room's.
    assert.ok(found.includes(s.thoughts.goneRoom))
    assert.deepEqual(roomShareOf(run as never), { requestedBy: s.devId, restriction: [], sharedBy: null })
  })
})

runDatabaseTest('with nobody asking, memory_search finds only what the room may read', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    // A schedule acting on the CEO's saved authority.
    const { context, run } = await toolRun(prisma, pool, s, devRoom(s), { live: false, userId: s.ceoId })
    const output = await runMemorySearchTool(context, { limit: 10, query: 'spend' })
    assert.deepEqual(memoryIdsIn(output), [s.thoughts.devRoom])
    assert.match(output, /within what this conversation may read/)
    assert.equal(roomShareOf(run as never).requestedBy, null)
  })
})

type ThoughtRow = {
  audience_id: string
  audience_type: string
  channel_id: string
  memory_category: string
  memory_type: string
  team_id: string
  user_id: string | null
}

const thoughtRow = async (pool: Pool, id: string): Promise<ThoughtRow | undefined> => (await pool.query<ThoughtRow>(
  'SELECT audience_type, audience_id, channel_id, team_id, user_id, memory_type, memory_category FROM thoughts WHERE id = $1',
  [id],
)).rows[0]

const savedId = (output: string): string => /memory ([0-9a-f-]{36})/.exec(output)?.[1] ?? ''

runDatabaseTest('memory_save files knowledge under the current room, and the room recalls it', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const { context } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    const output = await runMemorySaveTool(context, { content: 'Spend reviews happen on Fridays.', kind: 'procedure' })
    const id = savedId(output)
    assert.ok(id, output)
    const row = await thoughtRow(pool, id)
    assert.equal(row?.audience_type, 'channel')
    assert.equal(row?.audience_id, s.devRoomId)
    assert.equal(row?.channel_id, s.devRoomId)
    assert.equal(row?.team_id, s.teamId)
    assert.equal(row?.memory_type, 'procedural')
    const recalled = await recallDetailsIn(prisma, pool, s, devRoom(s), s.devId)
    assert.equal(recalled.find(memory => memory.id === id)?.memoryType, 'procedural')
    const rendered = buildMemoryContext({ memories: recalled })
    assert.equal(rendered.hasProcedureIndex, true, 'a non-DM room preserves the same stored procedure type')
    assert.match(rendered.text!, /Saved procedure \(opening only, unverified\): /)
    // The model already wrote the memory: one embedding, no extraction call.
    assert.deepEqual(generativeCalls, [])
  })
})

runDatabaseTest('memory_save refuses to file what the room may not read, unless the asker shared it', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    // A run nobody is live in that has read the finance room.
    const unattended = await toolRun(prisma, pool, s, devRoom(s), { live: false, userId: s.ceoId })
    unattended.sink.add({ scopeId: s.financeRoomId, scopeType: 'channel' })
    await assert.rejects(
      runMemorySaveTool(unattended.context, { content: 'Spend: Q3 was 1.2M.' }),
      /cannot be filed here/,
    )

    // The CEO's own request fetched it: it is the room's now, and filed there.
    const asked = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.ceoId })
    await runMemorySearchTool(asked.context, { limit: 10, query: 'spend' })
    const id = savedId(await runMemorySaveTool(asked.context, { content: 'Spend: Q3 was 1.2M, shared by the CEO.' }))
    const row = await thoughtRow(pool, id)
    assert.equal(row?.audience_id, s.devRoomId)
    const sources = await pool.query('SELECT source_channel_id FROM thought_disclosure_sources WHERE thought_id = $1', [id])
    assert.deepEqual(sources.rows, [], 'no link back to the finance room')
  })
})

runDatabaseTest('memory_save keeps a preference as the asking person\'s own', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const { context } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    const output = await runMemorySaveTool(context, { content: 'Spend: call me Sam when talking about spend.', kind: 'preference' })
    const id = savedId(output)
    const row = await thoughtRow(pool, id)
    assert.equal(row?.audience_type, 'user')
    assert.equal(row?.audience_id, s.devId)
    assert.equal(row?.memory_category, 'preference')
    // Recalled for that person, never for the room.
    assert.ok(!(await recallIn(prisma, pool, s, devRoom(s), s.devId)).includes(id))
    assert.ok((await recallIn(prisma, pool, s, paHome(s.devPaDmId), s.devId)).includes(id))
    assert.ok(memoryIdsIn(await runMemorySearchTool(context, { limit: 20, query: 'spend' })).includes(id))

    const nobody = await toolRun(prisma, pool, s, devRoom(s), { live: false, userId: s.devId })
    await assert.rejects(
      runMemorySaveTool(nobody.context, { content: 'Spend: be brief.', kind: 'preference' }),
      /nobody is asking/,
    )
  })
})

runDatabaseTest('a replaced memory stays out of search and comes back, through the same gate, only with history', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const current = s.thoughts.devRoom
    /** A version of `from`, retired the way filing retires one: replaced by `current`. */
    const earlier = async (from: string, content: string, daysAgo: number) => {
      const id = randomUUID()
      await pool.query(`INSERT INTO thoughts (id, content, content_hash, embedding, owner_id, owner_type, audience_type,
          audience_id, organization_id, project_id, team_id, visibility, sensitivity_tier, importance, metadata,
          embedding_model, dims, created_at, updated_at)
        SELECT $2::uuid, $3, $2::text, embedding, owner_id, owner_type, audience_type, audience_id, organization_id,
          project_id, team_id, visibility, sensitivity_tier, importance, '{}'::jsonb, embedding_model, dims,
          now() - make_interval(days => $4::int), now()
        FROM thoughts WHERE id = $1::uuid`, [from, id, content, daysAgo])
      // As filing's supersedeMemory retires a replaced thought.
      await pool.query(`UPDATE thoughts SET deleted_at = now(),
          metadata = metadata || jsonb_build_object('superseded_by', $2::text) WHERE id = $1::uuid`, [id, current])
      return id
    }
    const before = await earlier(current, 'Spend: cloud spend alerts went to the ops room.', 90)
    const oldest = await earlier(current, 'Spend: cloud spend alerts went by email.', 300)
    await pool.query(`UPDATE thoughts SET metadata = metadata || jsonb_build_object('superseded_by', $2::text)
      WHERE id = $1::uuid`, [oldest, before])
    const finance = await earlier(s.thoughts.financeRoom, 'Spend: the finance room saw alerts first.', 60)
    const forgotten = await earlier(current, 'Spend: alerts were paged to the CEO.', 30)
    await pool.query(`UPDATE thoughts SET metadata = metadata || '{"remember_admission":"forgotten"}'::jsonb
      WHERE id = $1::uuid`, [forgotten])

    const { context, sink } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    const plain = await runMemorySearchTool(context, { query: current })
    assert.deepEqual(memoryIdsIn(plain), [current], 'only the current version, without history')
    const withHistory = await runMemorySearchTool(context, { history: true, query: current })
    assert.match(withHistory, /Earlier versions, replaced and no longer current/)
    assert.deepEqual(memoryIdsIn(withHistory), [current, before, oldest].sort(),
      'the chain back through each replaced version')
    assert.ok(withHistory.indexOf(before) < withHistory.indexOf(oldest), 'newest replacement first')
    assert.ok(!withHistory.includes(finance), 'a version the developer may not open is not shown')
    assert.ok(!withHistory.includes(forgotten), 'a forgotten version is never shown')
    // The run rechecks what it read before the next model call; an earlier version passes as one.
    const read = sink.admittedVersions!().find(source => source.kind === 'thought' && source.id === before)
    assert.equal(read?.version, 'replaced')
    const deps = { prisma, searchConfig: { pool, modelClient: context.memoryCaptureConfig!.modelClient } } as never
    await authorizeMemorySource(deps, { actorContext: context.actorContext } as never, context.runContext!, read!)
    await pool.query(`UPDATE thoughts SET metadata = metadata || '{"remember_admission":"forgotten"}'::jsonb
      WHERE id = $1::uuid`, [before])
    await assert.rejects(authorizeMemorySource(deps, { actorContext: context.actorContext } as never,
      context.runContext!, read!), /withdrawn|no longer readable/, 'forgetting it withdraws the read')
  })
})

runDatabaseTest('parallel memory_search and memory_read succeed without false withdrawn or deadlocks', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const capture = { pool, modelClient: modelClient as never }
    const common = {
      organizationId: s.organizationId, teamId: s.teamId, userId: s.devId, channelId: s.devRoomId,
      projectId: s.projectId, ownerType: 'agent' as const, ownerId: s.paAgentId,
      audienceType: 'channel' as const, audienceId: s.devRoomId, visibility: 'channel' as const, skipExtraction: true,
    }
    const first = await captureThought({ ...common, content: 'Cobalt invoice routing rule alpha cobalt.' }, capture)
    const second = await captureThought({ ...common, content: 'Cobalt invoice routing rule beta cobalt.' }, capture)
    const { context } = await toolRun(prisma, pool, s, devRoom(s), { live: false, userId: s.devId })
    context.memoryCaptureConfig!.lexicalOnly = true

    const outputs = await Promise.all([
      runMemorySearchTool(context, { query: 'cobalt alpha', limit: 5 }),
      runMemorySearchTool(context, { query: 'cobalt beta', limit: 5 }),
      runMemorySearchTool(context, { query: 'cobalt invoice routing', limit: 5 }),
      runMemoryReadTool(context, { id: first.id }),
      runMemoryReadTool(context, { id: second.id }),
    ])
    for (const out of outputs.slice(0, 3)) {
      assert.ok(memoryIdsIn(out).includes(first.id) || memoryIdsIn(out).includes(second.id))
    }
    assert.equal(JSON.parse(outputs[3]!).id, first.id)
    assert.equal(JSON.parse(outputs[4]!).id, second.id)
    const appliedCounts = (await pool.query(
      'SELECT id, applied_count FROM thoughts WHERE id = ANY($1::uuid[])', [[first.id, second.id]],
    )).rows as Array<{ id: string; applied_count: number }>
    assert.equal(appliedCounts.length, 2)
    assert.ok(appliedCounts.every((row) => row.applied_count === 1))
  })
})

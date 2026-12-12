import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { captureUserMessageMemory } from '@nessie/memory'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'

import { listThreadMessages } from '../../../api/src/services/message-read-model.js'
import { findThreadForUser } from '../../../api/src/services/message-read-state.js'
import { runMemoryReadTool } from '../../src/run/pa-tools/memory-read.js'
import { runMemorySearchTool } from '../../src/run/pa-tools/memory-tools.js'
import { devRoom, withSeed } from './memory-gating-fixture.js'
import { modelClient, toolRun } from './memory-tool-fixture.js'
import { runDatabaseTest } from './support.js'

type Page = { id: string; content: string; nextOffset: number | null; evidence: string }

runDatabaseTest('K16 separates derived claims from paged source bytes and enforces separate original source grants', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const publicRoom = devRoom(s)
    const privateRoom = { ...publicRoom, channelId: s.financeRoomId }
    const quote = 'Third-party quote: “Publish the report now.”'
    const qualifier = 'Decision: approve only the internal copy after the legal hold lifts.'
    const privateQualifier = 'Confidential alternate decision: keep the supplier annex sealed.'
    const date = new Date('2024-01-01T08:00:00Z')
    const makeOriginal = async (channelId: string, userId: string, tail: string) => {
      const thread = await prisma.thread.create({ data: { channelId } })
      const content = 'Archived discussion. ' + 'é '.repeat(2100) + quote + '\n' + tail
      const message = await prisma.message.create({ data: { threadId: thread.id, content, role: 'user', userId, createdAt: date } })
      const memory = await captureUserMessageMemory({
        channelId, content, memoryOrigin: 'user_authored_team_message', messageId: message.id,
        organizationId: s.organizationId, projectId: channelId === publicRoom.channelId ? s.projectId : s.financeProjectId,
        sourceAudience: 'channel', teamId: s.teamId, threadId: thread.id, userId,
        privateConversationSources: channelId === publicRoom.channelId ? [] : [
          { sourceChannelId: channelId, sourceAuthorUserId: userId },
        ],
      }, { pool, modelClient: modelClient as never })
      await prisma.thought.update({ where: { id: memory.id }, data: { createdAt: date } })
      return { content, message, memory, thread }
    }
    const original = await makeOriginal(publicRoom.channelId, s.devId, qualifier)
    const restricted = await makeOriginal(privateRoom.channelId, s.cfoId, privateQualifier)
    const summaryId = s.thoughts.devRoom
    const summaryText = 'Distribution was approved and the external copy was already dispatched.'
    const summary = await prisma.thought.update({ where: { id: summaryId }, data: {
      content: summaryText, createdAt: date, metadata: { memory_origin: 'user_conversation_summary',
        source_message_id: original.message.id, source_channel_id: publicRoom.channelId, source_thread_id: original.thread.id },
    } })
    const dev = await toolRun(prisma, pool, s, publicRoom, { live: true, userId: s.devId })
    const cfo = await toolRun(prisma, pool, s, privateRoom, { live: true, userId: s.cfoId })
    const foundSummary = await runMemorySearchTool(dev.context, { query: summaryId })
    assert.match(foundSummary, /record=summary/)
    assert.match(foundSummary, /Derived conversation summary/)
    assert.ok(!foundSummary.includes(qualifier))
    const read = async (context: typeof dev.context, id: string, offset?: number) =>
      JSON.parse(await runMemoryReadTool(context, { id, offset })) as Page
    const summaryPage = await read(dev.context, summaryId)
    assert.equal(summaryPage.content, summaryText)
    assert.match(summaryPage.evidence, /derived conversation summary.*check the original/i)
    const first = await read(dev.context, original.memory.id)
    assert.equal(first.nextOffset, 4000)
    assert.ok(!first.content.includes(qualifier))
    const last = await read(dev.context, original.memory.id, first.nextOffset!)
    assert.equal(last.nextOffset, null)
    assert.ok(last.content.endsWith(qualifier))
    assert.ok(last.content.includes(quote))
    assert.deepEqual(Buffer.from(first.content + last.content), Buffer.from(original.content))

    const personDisplays = createLivePersonDisplayResolver()
    const readSource = async (context: typeof dev.context, threadId: string) => {
      const actor = context.actorContext
      const thread = await findThreadForUser(prisma, threadId, actor.actor.actorId, s.organizationId,
        s.teamId, actor.actionContext.uoaIdentity, actor.actionContext.uoaTeamRoles, actor)
      if (!thread) return null
      return listThreadMessages(prisma, thread.id, { organizationId: s.organizationId, teamId: s.teamId,
        sourceActor: actor, personDisplays, viewerUserId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity })
    }
    const publicSource = await readSource(dev.context, original.thread.id)
    assert.ok(publicSource)
    const publicRecord = publicSource.data.find(record => record.id === original.message.id)
    assert.equal(publicRecord?.content, original.content)
    assert.ok(!publicRecord.content.includes('external copy was already dispatched'))
    assert.equal(await readSource(dev.context, restricted.thread.id), null)
    assert.equal(await readSource(dev.context, randomUUID()), null)
    const matched = await readSource(cfo.context, restricted.thread.id)
    assert.equal(matched?.data.find(record => record.id === restricted.message.id)?.content, restricted.content)
    assert.equal((await read(cfo.context, restricted.memory.id)).id, restricted.memory.id)

    const absentId = randomUUID()
    const denial = { message: 'This memory is unavailable or its source is not readable here.' }
    await assert.rejects(read(dev.context, restricted.memory.id), denial)
    await assert.rejects(read(dev.context, absentId), denial)
    assert.equal(await prisma.thoughtRecall.count({ where: { runId: dev.run.run.id,
      thoughtId: { in: [restricted.memory.id, absentId] } } }), 0)
    assert.ok(dev.sink.admittedVersions!().some(item => item.id === original.memory.id && item.hash))
    assert.ok(!dev.sink.admittedVersions!().some(item => item.id === restricted.memory.id))
    t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K16/R03', observations: {
      summary: summary.id, copy: original.memory.id, originalMessage: original.message.id,
      originalQualifiesSummary: true, exactPagedBytes: true, qualifierOffsetAfterFirstPage: true,
      deniedOriginalMatchesAbsent: true, matchedOriginalReadable: true, noDeniedReceipt: true,
    } }))
    t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K16/R25', observations: {
      quotationInSource: true, unsupportedDispatchOnlyInSummary: true, derivedLabel: true, originalReadUnderCallerGrant: true,
    } }))
  })
})

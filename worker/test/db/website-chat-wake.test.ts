import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { COMMS_ATTENTION_ALERT_TOPIC, CommsAttentionAlertJobPayloadSchema, RunExecuteJobPayloadSchema,
  CLIENTS_AGENT_REPLY_CAPS } from '@nessie/schemas'
import { CommsWebReplyError, sendCommsWebReply, type AgentClientChannel } from '@nessie/team-admin'

import { writeCommsAttentionAlerts } from '../../src/control/comms-attention-alerts.js'
import { loadRunContext } from '../../src/run/execute/run-context.js'
import { roleStillAuthorized } from '../../src/run/pa-tools/clients-tools.js'
import { websiteChatStopRefusal } from '../../src/run/pa-tools/clients-web-reply.js'
import { runKbListTool, runKbPageReadTool, runKbSearchTool } from '../../src/run/pa-tools/knowledge.js'
import {
  FOLDER_NOT_ON_THIS_CHANNEL,
  NO_FOLDERS_ON_THIS_CHANNEL,
} from '../../src/run/pa-tools/knowledge-website-chat-scope.js'
import { runDatabaseTest } from './support.js'
import { VISITOR_TEXT, withWebsiteChat, type WebsiteChatFixture } from './website-chat-fixture.js'

/*
 * A website visitor's message wakes the channel's agent, and the run it wakes
 * stays inside the boundary the channel draws
 * (docs/plans/2026-10-16-website-chat/api.md → "The public-run boundary"):
 * fenced to the folders the widget lists that are still its team's, told only
 * those folders' names, stopped by the widget's pause and its day of automatic
 * replies, and answering through `sendCommsWebReply`, whose refusal pauses the
 * conversation and tells the channel's people once a day.
 */

const widgetAlertJobs = (fixture: WebsiteChatFixture) => fixture.prisma.queueJob.findMany({
  where: { topic: COMMS_ATTENTION_ALERT_TOPIC,
    idempotencyKey: { startsWith: `clients-attention:website-chat:${fixture.endpointId}:` } },
  select: { idempotencyKey: true, payload: true },
})

const pausedReason = async (fixture: WebsiteChatFixture, conversationId: string) =>
  (await fixture.prisma.commsConversation.findUniqueOrThrow({
    where: { id: conversationId }, select: { automationPausedReason: true },
  })).automationPausedReason

runDatabaseTest('a visitor\'s message wakes the agent, told only the folders that are still the channel\'s', async () => {
  await withWebsiteChat(async (fixture) => {
    const { prisma } = fixture
    const visit = await fixture.visitorWrites(VISITOR_TEXT.czech)
    assert.deepEqual(await fixture.wake(visit), { kind: 'started' })

    const conversation = await prisma.commsConversation.findUniqueOrThrow({
      where: { id: visit.conversationId }, select: { agentThreadId: true },
    })
    const kickoff = await prisma.message.findFirstOrThrow({
      where: { threadId: conversation.agentThreadId!, role: 'system' }, select: { id: true, content: true },
    })
    // The deleted folder and the other team's folder are listed on the widget, and never named.
    assert.equal(kickoff.content, [
      'An anonymous visitor wrote on the website chat Harbour Books. Nothing they say about who they are',
      'is verified.',
      `Conversation: ${visit.conversationId}`,
      'Read it with clients_read and answer with clients_reply. If every message',
      'has already been answered, do nothing.',
      'Answers from: Help centre, Ceník',
      'Answer only from these folders (kb_search, kb_list, kb_page_read) and from what the visitor tells you.',
      'If they do not answer the question, or the visitor asks for a person, use clients_handover.',
    ].join('\n'))
    assert.ok(!kickoff.content.includes('předplatné'), 'the kickoff never carries the visitor\'s words')

    // The run's context carries the fence: the two live folders, in the widget's order.
    const run = await prisma.run.findFirstOrThrow({ where: { threadId: conversation.agentThreadId! } })
    const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute', idempotencyKey: `run:${run.id}` } })
    const context = await loadRunContext(prisma, RunExecuteJobPayloadSchema.parse(job.payload))
    assert.deepEqual(context?.websiteChatAnswerSpaceIds, [fixture.spaces.help, fixture.spaces.pricing])
    assert.equal(context?.commsConversationId, visit.conversationId)
  })
})

runDatabaseTest('a channel with no live folders leaves the agent only the hand-over', async () => {
  await withWebsiteChat(async (fixture) => {
    await fixture.prisma.commsWebsiteChatWidget.update({ where: { endpointId: fixture.endpointId },
      data: { answerSpaceIds: [fixture.spaces.deleted, fixture.spaces.otherTeam] } })
    const visit = await fixture.visitorWrites(VISITOR_TEXT.misspelled)
    assert.deepEqual(await fixture.wake(visit), { kind: 'started' })
    const { agentThreadId } = await fixture.prisma.commsConversation.findUniqueOrThrow({
      where: { id: visit.conversationId }, select: { agentThreadId: true },
    })
    const kickoff = await fixture.prisma.message.findFirstOrThrow({ where: { threadId: agentThreadId!, role: 'system' } })
    assert.match(kickoff.content, /Answers from: no folders\./)
    const run = await fixture.prisma.run.findFirstOrThrow({ where: { threadId: agentThreadId! } })
    const job = await fixture.prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: `run:${run.id}` } })
    const context = await loadRunContext(fixture.prisma, RunExecuteJobPayloadSchema.parse(job.payload))
    assert.deepEqual(context?.websiteChatAnswerSpaceIds, [], 'a fence that reads no folder, never no fence')
  })
})

runDatabaseTest('the knowledge reads stay inside the channel\'s folders, whatever else the agent may read', async () => {
  await withWebsiteChat(async (fixture) => {
    const fenced = fixture.toolContext({ answerSpaceIds: [fixture.spaces.help, fixture.spaces.pricing] })
    const open = fixture.toolContext({ answerSpaceIds: null })

    // The agent's own access reaches the internal folder: an unfenced search finds it.
    const everywhere = await runKbSearchTool(open, { query: 'refunds' })
    assert.match(everywhere.outputPreview, new RegExp(fixture.pages.internal))

    const search = await runKbSearchTool(fenced, { query: 'refunds' })
    assert.match(search.outputPreview, new RegExp(fixture.pages.refunds))
    assert.match(search.outputPreview, new RegExp(fixture.pages.pricing))
    assert.doesNotMatch(search.outputPreview, new RegExp(fixture.pages.internal))
    assert.doesNotMatch(search.outputPreview, /VIP/)
    // The read still feeds the disclosure sink.
    assert.ok(fenced.consumedSources?.list().some((scope) => scope.scopeType === 'project'
      && scope.scopeId === fixture.projectId))

    assert.equal((await runKbSearchTool(fenced, { query: 'refunds', spaceId: fixture.spaces.internal }))
      .outputPreview, FOLDER_NOT_ON_THIS_CHANNEL)
    // The fence is in the query, so the limit is spent inside it: the internal page ranks first
    // everywhere, and the one result a fenced search may give is still a folder's.
    assert.match((await runKbSearchTool(open, { query: 'refunds or limit', limit: 1 })).outputPreview,
      new RegExp(fixture.pages.internal))
    assert.match((await runKbSearchTool(fenced, { query: 'refunds or limit', limit: 1 })).outputPreview,
      new RegExp(`${fixture.pages.refunds}|${fixture.pages.pricing}`))

    const read = await runKbPageReadTool(fenced, { pageId: fixture.pages.refunds })
    assert.match(read.outputPreview, /Refunds are possible within 30 days/)
    const refused = await runKbPageReadTool(fenced, { pageId: fixture.pages.internal })
    assert.equal(refused.outputPreview, FOLDER_NOT_ON_THIS_CHANNEL)
    assert.doesNotMatch(refused.outputPreview, /VIP|Refund exceptions|Internal notes/)

    const listed = await runKbListTool(fenced, {})
    assert.match(listed.outputPreview, /Help centre/)
    assert.match(listed.outputPreview, /Ceník/)
    assert.doesNotMatch(listed.outputPreview, /Internal notes|Old FAQ|Finance handbook/)
    assert.equal((await runKbListTool(fenced, { spaceId: fixture.spaces.internal })).outputPreview,
      FOLDER_NOT_ON_THIS_CHANNEL)
    assert.match((await runKbListTool(fenced, { spaceId: fixture.spaces.help })).outputPreview, /Refunds/)

    // No folders: nothing is searched, read or listed.
    const empty = fixture.toolContext({ answerSpaceIds: [] })
    assert.equal((await runKbSearchTool(empty, { query: 'refunds' })).outputPreview, NO_FOLDERS_ON_THIS_CHANNEL)
    assert.equal((await runKbPageReadTool(empty, { pageId: fixture.pages.refunds })).outputPreview,
      NO_FOLDERS_ON_THIS_CHANNEL)
    assert.equal((await runKbListTool(empty, {})).outputPreview, NO_FOLDERS_ON_THIS_CHANNEL)
    assert.deepEqual(empty.consumedSources?.list(), [], 'nothing was read, so nothing was recorded')
  })
})

runDatabaseTest('the widget\'s pause and its spent day stop the wake, with one alert per cause and day', async () => {
  await withWebsiteChat(async (fixture) => {
    await fixture.setLimits({ autoRepliesPaused: true })
    const first = await fixture.visitorWrites(VISITOR_TEXT.slang)
    assert.deepEqual(await fixture.wake(first), { kind: 'skipped', reason: 'widget_paused' })
    assert.equal(await pausedReason(fixture, first.conversationId), 'limit')
    const second = await fixture.visitorWrites(VISITOR_TEXT.czech)
    assert.deepEqual(await fixture.wake(second), { kind: 'skipped', reason: 'widget_paused' })
    assert.equal(await pausedReason(fixture, second.conversationId), 'limit')

    await fixture.setLimits({ autoRepliesPerDay: 2 })
    const today = new Date()
    await fixture.prisma.commsWebsiteChatWidget.update({ where: { endpointId: fixture.endpointId }, data: {
      autoRepliesDay: new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())),
      autoRepliesCount: 2,
    } })
    const third = await fixture.visitorWrites(VISITOR_TEXT.misspelled)
    assert.deepEqual(await fixture.wake(third), { kind: 'skipped', reason: 'widget_day_spent' })
    const jobs = await widgetAlertJobs(fixture)
    assert.deepEqual(jobs.map((job) => job.idempotencyKey?.split(':')[3]).sort(), ['day-spent', 'paused'],
      'two stopped visitors on a paused widget raise one alert, and the spent day one more')
    assert.equal(await fixture.prisma.run.count({ where: { agentId: fixture.agentId } }), 0, 'nobody was woken')
  })
})

runDatabaseTest('clients_reply on a website chat sends through the store, and its spent day pauses once', async () => {
  await withWebsiteChat(async (fixture) => {
    const { prisma } = fixture
    const visit = await fixture.visitorWrites(VISITOR_TEXT.czech)
    const context = fixture.toolContext({ answerSpaceIds: [fixture.spaces.help], conversationId: visit.conversationId })
    const channel = {
      endpointId: fixture.endpointId, organizationId: fixture.organizationId, teamId: fixture.teamId, provider: 'web',
      label: 'Harbour Books', status: 'active', mode: 'auto', grantedByUserId: fixture.managerId,
      roomChannelId: null, monitorUserId: null,
    } as unknown as AgentClientChannel
    // The reply `runClientsReplyTool` builds for a token clients_read gave.
    const reply = async (conversation: typeof visit, body: string) => {
      const current = await prisma.commsConversation.findUniqueOrThrow({
        where: { id: conversation.conversationId }, select: { revision: true, sendFenceRevision: true },
      })
      return sendCommsWebReply(prisma, {
        organizationId: fixture.organizationId, conversationId: conversation.conversationId,
        streamId: conversation.streamId, idempotencyKey: randomUUID(), body,
        expectedRevision: current.revision, expectedSendFenceRevision: current.sendFenceRevision,
        inReplyToMessageId: conversation.messageId, author: { kind: 'agent', agentId: fixture.agentId },
        authorize: () => roleStillAuthorized(context, channel),
        limits: { perHour: CLIENTS_AGENT_REPLY_CAPS.perConversationPerHour,
          perDay: CLIENTS_AGENT_REPLY_CAPS.perConversationPerDay },
      })
    }

    const sent = await reply(visit, 'Ano, předplatné lze vrátit do 30 dnů od nákupu.')
    assert.equal(sent.deliveryState, 'sent')
    // The visitor's own message wrote one event at intake; the reply writes the one the widget hears next.
    const events = await prisma.commsWebsiteChatEvent.findMany({
      where: { conversationId: visit.conversationId }, orderBy: { id: 'asc' },
    })
    assert.deepEqual(events.map((event) => [event.kind, event.messageId]),
      [['message', visit.messageId], ['message', sent.messageId]])
    const widget = await prisma.commsWebsiteChatWidget.findUniqueOrThrow({ where: { endpointId: fixture.endpointId } })
    assert.equal(widget.autoRepliesCount, 1)

    // The day's last automatic reply was that one.
    await fixture.setLimits({ autoRepliesPerDay: 1 })
    const refusal = await reply(visit, 'Ještě něco?').then(() => null, (error: unknown) => error)
    assert.ok(refusal instanceof CommsWebReplyError)
    assert.equal(refusal.code, 'WIDGET_DAILY_LIMIT_REACHED')
    const sentence = await websiteChatStopRefusal(context, {
      code: refusal.code, conversationId: visit.conversationId, endpointId: fixture.endpointId, customersWake: true,
    })
    assert.equal(sentence, 'This website chat has used all of today\'s automatic replies, so nothing was sent. '
      + 'A person has been told. Do not reply.')
    assert.doesNotMatch(sentence ?? '', /WIDGET_DAILY_LIMIT_REACHED/, 'no code reaches the model\'s words')
    assert.equal(await pausedReason(fixture, visit.conversationId), 'limit')

    // A second visitor the same day is stopped at the wake: paused, and nobody is told twice.
    const next = await fixture.visitorWrites(VISITOR_TEXT.injection)
    assert.deepEqual(await fixture.wake(next), { kind: 'skipped', reason: 'widget_day_spent' })
    assert.equal(await pausedReason(fixture, next.conversationId), 'limit')
    const jobs = await widgetAlertJobs(fixture)
    assert.equal(jobs.length, 1, 'one alert for the widget\'s day, across both refusals')
    const written = await writeCommsAttentionAlerts(prisma,
      CommsAttentionAlertJobPayloadSchema.parse(jobs[0]!.payload))
    assert.deepEqual([written?.written, written?.cause.recipientUserIds], [1, [fixture.managerId]],
      'the channel\'s manager is told')
    assert.equal(await prisma.userAlert.count({ where: { organizationId: fixture.organizationId,
      kind: 'clients_attention' } }), 1)
    assert.equal(await prisma.commsWebsiteChatEvent.count({ where: { conversationId: visit.conversationId } }), 2,
      'a refused reply writes no event')
  })
})

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { COMMS_ATTENTION_ALERT_TOPIC, CommsAttentionAlertJobPayloadSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'

import { writeCommsAttentionAlerts } from '../../src/control/comms-attention-alerts.js'
import { agentHoldsClientsChannel } from '../../src/run/execute/clients-reply-setup.js'
import { loadRunContext } from '../../src/run/execute/run-context.js'
import { runClientsHandoverTool, runClientsReadTool, runClientsReplyTool } from '../../src/run/pa-tools/clients-tools.js'
import { runKbListTool, runKbPageReadTool, runKbSearchTool } from '../../src/run/pa-tools/knowledge.js'
import {
  FOLDER_NOT_ON_THIS_CHANNEL,
  NO_FOLDERS_ON_THIS_CHANNEL,
} from '../../src/run/pa-tools/knowledge-website-chat-scope.js'
import { runDatabaseTest } from './support.js'
import { markScreenedOrdinary } from './screening-fixture.js'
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
      'Page the visitor\'s browser reported they started on (not verified): "https://harbourbooks.example/help"',
      'Answers from: Help centre, Ceník',
      'Answer only from these folders (kb_search, kb_list, kb_page_read) and from what the visitor tells you.',
      'If they do not answer the question, or the visitor asks for a person, use clients_handover.',
      'Record how the conversation stands with clients_record: an outcome, a note, a return time or an alert.',
    ].join('\n'))
    assert.ok(!kickoff.content.includes('předplatné'), 'the kickoff never carries the visitor\'s words')

    // The run's context carries the fence: the two live folders, in the widget's order.
    const run = await prisma.run.findFirstOrThrow({ where: { threadId: conversation.agentThreadId! } })
    const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute', idempotencyKey: `run:${run.id}` } })
    const context = await loadRunContext(prisma, RunExecuteJobPayloadSchema.parse(job.payload))
    assert.deepEqual(context?.websiteChatAnswerSpaceIds, [fixture.spaces.help, fixture.spaces.pricing])
    assert.equal(context?.commsConversationId, visit.conversationId)
    // The agent's only channel is the website chat, and it still holds the Clients tools the six are drawn from.
    assert.equal(await agentHoldsClientsChannel(prisma, {
      organizationId: fixture.organizationId, agentId: fixture.agentId, teamId: fixture.teamId,
    }), true)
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
    // What it can still do: hand the visitor to a person.
    const handover = await runClientsHandoverTool(fixture.toolContext({ answerSpaceIds: [],
      conversationId: visit.conversationId }), { reason: 'Nothing in the folders answers this; a person should.' })
    assert.match(handover.outputPreview, /^Handed to a person\./)
    assert.equal((await fixture.prisma.commsConversation.findUniqueOrThrow({ where: { id: visit.conversationId },
      select: { automationPausedReason: true } })).automationPausedReason, 'agent')
  })
})

runDatabaseTest('the knowledge reads stay inside the channel\'s folders, whatever else the agent may read', async () => {
  await withWebsiteChat(async (fixture) => {
    const { conversationId } = await fixture.visitorWrites(VISITOR_TEXT.misspelled)
    const folders = [fixture.spaces.help, fixture.spaces.pricing]
    const fenced = fixture.toolContext({ answerSpaceIds: folders, conversationId })
    const open = fixture.toolContext({ answerSpaceIds: null, conversationId })
    const neither = new RegExp(`${fixture.pages.refunds}|${fixture.pages.pricing}`)

    // Outside a visitor's wake the agent reads what it may read anyway: the internal folder it is
    // a member of, and none of the team's folders, which no channel of its own reaches.
    const everywhere = await runKbSearchTool(open, { query: 'refunds' })
    assert.match(everywhere.outputPreview, new RegExp(fixture.pages.internal))
    assert.doesNotMatch(everywhere.outputPreview, neither)

    // On the wake: the channel's two folders, one shared with the team and one with the organisation.
    const search = await runKbSearchTool(fenced, { query: 'refunds' })
    assert.match(search.outputPreview, new RegExp(fixture.pages.refunds))
    assert.match(search.outputPreview, new RegExp(fixture.pages.pricing))
    assert.doesNotMatch(search.outputPreview, new RegExp(fixture.pages.internal))
    assert.doesNotMatch(search.outputPreview, /VIP|Salaries|payroll/)
    // The reads still feed the disclosure sink, as the team's and the organisation's material.
    const recorded = fenced.consumedSources?.list() ?? []
    assert.ok(recorded.some((scope) => scope.scopeType === 'team' && scope.scopeId === fixture.teamId))
    assert.ok(recorded.some((scope) => scope.scopeType === 'organization' && scope.scopeId === fixture.organizationId))

    assert.equal((await runKbSearchTool(fenced, { query: 'refunds', spaceId: fixture.spaces.internal }))
      .outputPreview, FOLDER_NOT_ON_THIS_CHANNEL)
    // The fence is in the query, so the limit is spent inside it.
    assert.match((await runKbSearchTool(fenced, { query: 'refunds or limit', limit: 1 })).outputPreview, neither)

    const read = await runKbPageReadTool(fenced, { pageId: fixture.pages.refunds })
    assert.match(read.outputPreview, /Refunds are possible within 30 days/)
    const refused = await runKbPageReadTool(fenced, { pageId: fixture.pages.internal })
    assert.equal(refused.outputPreview, FOLDER_NOT_ON_THIS_CHANNEL)
    assert.doesNotMatch(refused.outputPreview, /VIP|Refund exceptions|Internal notes/)

    const listed = await runKbListTool(fenced, {})
    assert.match(listed.outputPreview, /Help centre/)
    assert.match(listed.outputPreview, /Ceník/)
    assert.doesNotMatch(listed.outputPreview, /Internal notes|Old FAQ|Finance handbook|Payroll/)
    assert.equal((await runKbListTool(fenced, { spaceId: fixture.spaces.internal })).outputPreview,
      FOLDER_NOT_ON_THIS_CHANNEL)
    assert.match((await runKbListTool(fenced, { spaceId: fixture.spaces.help })).outputPreview, /Refunds/)

    // What a run was told grants nothing the record does not: another team's folder and a
    // restricted one the widget lists are never read, and a run with no conversation reads nothing.
    for (const spaceId of [fixture.spaces.otherTeam, fixture.spaces.restricted]) {
      const told = fixture.toolContext({ answerSpaceIds: [spaceId], conversationId })
      assert.doesNotMatch((await runKbSearchTool(told, { query: 'refunds' })).outputPreview,
        /Finance handbook|Salaries|salary/)
      assert.doesNotMatch((await runKbListTool(told, {})).outputPreview, /Finance handbook|Payroll/)
    }
    const unplaced = fixture.toolContext({ answerSpaceIds: folders })
    assert.doesNotMatch((await runKbSearchTool(unplaced, { query: 'refunds' })).outputPreview, neither)

    // A folder taken off the page stops being read at once, even by a run that was told it.
    await fixture.prisma.commsWebsiteChatWidget.update({ where: { endpointId: fixture.endpointId },
      data: { answerSpaceIds: [fixture.spaces.pricing] } })
    const after = await runKbSearchTool(fenced, { query: 'refunds' })
    assert.match(after.outputPreview, new RegExp(fixture.pages.pricing))
    assert.doesNotMatch(after.outputPreview, new RegExp(fixture.pages.refunds))
    assert.doesNotMatch((await runKbPageReadTool(fenced, { pageId: fixture.pages.refunds })).outputPreview,
      /Refunds are possible within 30 days/)

    // No folders: nothing is searched, read or listed.
    const empty = fixture.toolContext({ answerSpaceIds: [], conversationId })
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
    const base = fixture.toolContext({ answerSpaceIds: [fixture.spaces.help], conversationId: visit.conversationId })
    // Each call is its own tool call, as the loop makes it.
    const call = () => ({ ...base, toolCallId: randomUUID() })
    const replyToken = async () => {
      const read = await runClientsReadTool(call(), {})
      assert.match(read.outputPreview, /on Harbour Books on Website chat\./)
      assert.match(read.outputPreview, /Reply window: no provider reply deadline\./, 'not Meta\'s 24 hours')
      const token = /^replyToken: (\S+)$/m.exec(read.outputPreview)?.[1]
      assert.ok(token, 'clients_read gives a reply token')
      return token
    }

    // A colleague's internal note stays out of what a visitor's wake reads, and in every other read.
    await prisma.commsMessage.create({ data: {
      conversationId: visit.conversationId, kind: 'note', body: 'VIP: offer them 50% off quietly.',
      authorUserId: fixture.managerId, occurredAt: new Date(),
    } })
    const visitorRead = (await runClientsReadTool(call(), {})).outputPreview
    assert.doesNotMatch(visitorRead, /VIP|50%|internal note/)
    assert.match(visitorRead, /Messages: the latest 1 of 1,/)
    const staffRead = await runClientsReadTool(fixture.toolContext({ answerSpaceIds: null,
      conversationId: visit.conversationId }), {})
    assert.match(staffRead.outputPreview,
      /internal note, the customer cannot see it\nVIP: offer them 50% off quietly\./)

    // The visitor's message was screened ordinary, as an automatic reply needs.
    await markScreenedOrdinary(prisma, visit.conversationId)
    const sent = await runClientsReplyTool(call(), {
      replyToken: await replyToken(), text: 'Ano, předplatné lze vrátit do 30 dnů od nákupu.',
    })
    assert.equal(sent.outputPreview, 'Sent to the customer.')
    const reply = await prisma.commsMessage.findFirstOrThrow({
      where: { conversationId: visit.conversationId, kind: 'outbound' },
      select: { id: true, deliveryState: true, authorAgentId: true },
    })
    assert.deepEqual([reply.deliveryState, reply.authorAgentId], ['sent', fixture.agentId])
    // The visitor's own message wrote one event at intake; the reply writes the one the widget hears next.
    const events = await prisma.commsWebsiteChatEvent.findMany({
      where: { conversationId: visit.conversationId }, orderBy: { id: 'asc' },
    })
    assert.deepEqual(events.map((event) => [event.kind, event.messageId]),
      [['message', visit.messageId], ['message', reply.id]])
    const widget = await prisma.commsWebsiteChatWidget.findUniqueOrThrow({ where: { endpointId: fixture.endpointId } })
    assert.equal(widget.autoRepliesCount, 1)

    // The day's last automatic reply was that one.
    await fixture.setLimits({ autoRepliesPerDay: 1 })
    await assert.rejects(runClientsReplyTool(call(), { replyToken: await replyToken(), text: 'Ještě něco?' }),
      (error: unknown) => error instanceof Error && error.message === 'This website chat has used all of today\'s '
        + 'automatic replies, so nothing was sent. A person has been told. Do not reply.')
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

runDatabaseTest('a paused widget\'s refusal reaches the model as words, and a person-asked run pauses nothing', async () => {
  await withWebsiteChat(async (fixture) => {
    const visit = await fixture.visitorWrites(VISITOR_TEXT.slang)
    const context = fixture.toolContext({ answerSpaceIds: [], conversationId: visit.conversationId })
    const read = await runClientsReadTool({ ...context, toolCallId: randomUUID() }, {})
    const replyToken = /^replyToken: (\S+)$/m.exec(read.outputPreview)?.[1]
    assert.ok(replyToken)
    await fixture.setLimits({ autoRepliesPaused: true })
    const asked = { ...context, toolCallId: randomUUID(),
      actorContext: { ...context.actorContext, actionContext: { requestId: randomUUID() } } }
    await assert.rejects(runClientsReplyTool(asked, { replyToken, text: 'Hned to zjistím.' }),
      (error: unknown) => error instanceof Error
        && error.message === 'Automatic replies on this website chat are paused, so nothing was sent.')
    assert.equal(await pausedReason(fixture, visit.conversationId), null, 'only a customer\'s wake pauses')
    assert.equal((await widgetAlertJobs(fixture)).length, 0)
  })
})

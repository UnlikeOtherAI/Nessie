import assert from 'node:assert/strict'

import { type Prisma, PrismaClient } from '@prisma/client'
import { endTicketWork, ticketWorkQuestionKey, ticketWorkStuckKey } from '@nessie/executor-manage'
import { TICKET_WORK_NEWS_TOPIC, type TicketWorkNewsEvent } from '@nessie/schemas'
import { ensureDefaultThread } from '@nessie/team-admin'
import {
  MOVED_TICKET_PHRASE, postTicketWorkNews, ticketWorkNewsMessageId,
} from '@nessie/team-admin/ticket-work-conversation'

import { acknowledgeTicketWorkStarted } from '../../src/control/ticket-work-started-ack.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { resolveReplyRootMessageId } from '../../src/run/execute/reply-placement.js'
import { ticketCardExchangeFacts } from '../../src/run/execute/ticket-card-exchange-facts.js'
import { holdAgent, whileItWaits } from '../../../packages/team-admin/test/agent-source-conversation-fixture.js'
import { runDatabaseTest } from './support.js'
import { newTask, seedTicketWork, type TicketWorkSeed } from './ticket-work-fixture.js'

// The cases a card and its news must refuse or keep quiet
// (docs/plans/2026-12-17-agent-conversation-organisation.md → D2;
// docs/standards/ticket-work.md → "Started-work acknowledgement"): a ticket
// moved where its person cannot follow, a question no longer open, the
// General card written before project conversations, a deleted card, a bulk
// teardown, stuck work, and what a run under a card is told.

const work = async (prisma: PrismaClient, s: TicketWorkSeed, title: string, input: { awaitingAnswerAt?: Date } = {}) => {
  const task = await newTask(prisma, s, { title })
  const thread = await prisma.thread.create({ data: { channelId: s.channelId, agentId: s.agentId } })
  return prisma.agentTicketWork.create({ data: {
    organizationId: s.organizationId, triggerId: null, agentId: s.agentId, taskId: task.id, projectId: s.projectId,
    threadId: thread.id, status: 'active', startedByUserId: s.editorId, awaitingAnswerAt: input.awaitingAnswerAt ?? null,
  } })
}

const news = (prisma: PrismaClient, s: TicketWorkSeed, workId: string, event: TicketWorkNewsEvent, key: string) =>
  prisma.$transaction((tx) => postTicketWorkNews(tx, { organizationId: s.organizationId, workId, event, key, push: 'normal' }))

const cardsOf = (prisma: PrismaClient, workId: string) => prisma.message.findMany({
  where: { metadata: { path: ['ticketWorkStarted', 'workId'], equals: workId } }, orderBy: { createdAt: 'asc' },
})

const newsJobs = (prisma: PrismaClient, workId: string) => prisma.queueJob.findMany({
  where: { topic: TICKET_WORK_NEWS_TOPIC, payload: { path: ['workId'], equals: workId } },
})

/**
 * What a run is told when the person writes in the card's conversation: by
 * default a reply under the card. The message is written as the composer
 * writes it, and the run's anchor resolved as run setup resolves it
 * (`resolveReplyRootMessageId`), from Jev's earlier-thread choice when given.
 */
const factsUnder = async (prisma: PrismaClient, s: TicketWorkSeed, card: { id: string; threadId: string; channelId: string },
  turn: { confined?: boolean; handoff?: boolean; userId?: string; topLevel?: boolean; earlierThreadRoot?: string;
    anchor?: string } = {}) => {
  const consumedSources = createConsumedSourceSink()
  const userId = turn.userId ?? s.editorId
  const message = await prisma.message.create({ data: { threadId: card.threadId, role: 'user', userId,
    content: 'Green, please.', rootMessageId: turn.topLevel ? null : card.id,
    metadata: { authorship: 'person' } },
  select: { id: true, rootMessageId: true } })
  const anchor = turn.anchor ?? resolveReplyRootMessageId(message, null, null, turn.earlierThreadRoot)
  const context = { agent: { id: s.agentId }, channel: { id: card.channelId }, run: { threadId: card.threadId },
    consumedSources, replyRootMessageId: anchor, emailTriggerReply: null, sentryTriageScope: null,
  } as unknown as Parameters<typeof ticketCardExchangeFacts>[1]
  const facts = await ticketCardExchangeFacts(prisma, context, {
    liveRequester: true,
    payload: { messageId: message.id, actorContext: { actor: { actorId: userId, actorType: 'user', roles: [] } } } as never,
    viewer: { kind: 'user', userId, scopes: [], teamId: s.teamId },
    handoff: turn.handoff ?? false,
    admission: { clientsReply: false, confined: turn.confined ?? false },
  })
  return { facts, scopes: consumedSources.list() }
}

const cardPlace = async (prisma: PrismaClient, workId: string) => {
  const [card] = await cardsOf(prisma, workId)
  assert.ok(card)
  const thread = await prisma.thread.findUniqueOrThrow({ where: { id: card.threadId } })
  return { id: card.id, threadId: card.threadId, channelId: thread.channelId }
}

runDatabaseTest('news takes the agent\'s row before the work\'s, as deleting the agent does, and posts nothing once it is gone', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const asked = new Date('2026-12-17T10:00:00.000Z')
  const record = await work(prisma, s, 'Staging deploy', { awaitingAnswerAt: asked })
  const theWork = (tx: Prisma.TransactionClient) =>
    tx.$queryRaw`SELECT id FROM agent_ticket_work WHERE id = ${record.id}::uuid FOR UPDATE`
  const post = () => news(prisma, s, record.id, 'question', ticketWorkQuestionKey(asked))
  assert.equal(await whileItWaits(prisma, theWork, holdAgent(s.agentId), post), 'posted')
  const next = new Date('2026-12-17T11:00:00.000Z')
  await prisma.agentTicketWork.update({ where: { id: record.id }, data: { awaitingAnswerAt: next } })
  assert.equal(await whileItWaits(prisma, theWork, holdAgent(s.agentId, { deleted: true }), () =>
    news(prisma, s, record.id, 'question', ticketWorkQuestionKey(next))), 'skipped')
})

runDatabaseTest('a ticket moved to a project its person cannot open: no new card, no ticket text, only its end', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const carded = await work(prisma, s, 'Secret roadmap item')
  assert.equal(await acknowledgeTicketWorkStarted(prisma, { organizationId: s.organizationId, workId: carded.id }), 'posted')
  const place = await cardPlace(prisma, carded.id)
  const shown = await factsUnder(prisma, s, place)
  assert.match(shown.facts ?? '', /Secret roadmap item/)
  assert.match(shown.facts ?? '', /agent_conversation_send/)

  // The ticket moves to a project of the same team the editor is not a member of.
  const elsewhere = await prisma.project.create({ data: { name: 'Board of directors', organizationId: s.organizationId,
    teamId: s.teamId } })
  const uncarded = await work(prisma, s, 'Another secret')
  await prisma.task.updateMany({ where: { id: { in: [carded.taskId, uncarded.taskId] } }, data: { projectId: elsewhere.id } })

  assert.equal(await acknowledgeTicketWorkStarted(prisma, { organizationId: s.organizationId, workId: uncarded.id }),
    'skipped', 'no new card for a ticket the person cannot open')
  assert.equal((await cardsOf(prisma, uncarded.id)).length, 0)
  const asked = new Date('2026-12-17T10:00:00.000Z')
  await prisma.agentTicketWork.update({ where: { id: carded.id }, data: { awaitingAnswerAt: asked } })
  assert.equal(await news(prisma, s, carded.id, 'question', ticketWorkQuestionKey(asked)), 'skipped',
    'a question would quote the ticket')

  const hidden = await factsUnder(prisma, s, place)
  assert.ok(hidden.facts)
  assert.doesNotMatch(hidden.facts, /Secret roadmap item|taskId=/)
  assert.match(hidden.facts, /moved to a project this person cannot open/)
  assert.ok(!hidden.scopes.some((scope) => scope.scopeId === elsewhere.id), 'nothing of the new project was read')

  assert.equal(await news(prisma, s, carded.id, 'finished', 'end'), 'posted')
  const end = await prisma.message.findUniqueOrThrow({ where: { id: ticketWorkNewsMessageId(carded.id, 'end') },
    include: { basisScopes: { select: { scopeType: true, scopeId: true } } } })
  assert.equal(end.rootMessageId, place.id)
  assert.equal(end.content, `Finished work on ${MOVED_TICKET_PHRASE}.`)
  assert.deepEqual(end.basisScopes, [{ scopeType: 'project', scopeId: s.projectId }])
  assert.equal(await news(prisma, s, uncarded.id, 'finished', 'end'), 'skipped', 'and no card to post an end under')

  // The person moved the project's updates to another conversation, then the ticket moved away: no
  // fresh card can be written, so its end goes under the card it has, where its updates used to go.
  const followed = await work(prisma, s, 'Moved after its updates')
  assert.equal(await acknowledgeTicketWorkStarted(prisma, { organizationId: s.organizationId, workId: followed.id }),
    'posted')
  const before = await cardPlace(prisma, followed.id)
  const binding = await prisma.agentConversationBinding.findFirstOrThrow({ where: { threadId: before.threadId } })
  const newer = await prisma.thread.create({ data: { channelId: binding.channelId, agentId: s.agentId,
    startedByUserId: s.editorId } })
  await prisma.agentConversationBinding.update({ where: { id: binding.id }, data: { threadId: newer.id } })
  await prisma.task.update({ where: { id: followed.taskId }, data: { projectId: elsewhere.id } })
  assert.equal(await news(prisma, s, followed.id, 'cancelled', 'end'), 'posted')
  const stopped = await prisma.message.findUniqueOrThrow({ where: { id: ticketWorkNewsMessageId(followed.id, 'end') } })
  assert.deepEqual([stopped.threadId, stopped.rootMessageId], [before.threadId, before.id])
  assert.equal(stopped.content, `Stopped work on ${MOVED_TICKET_PHRASE}.`)
  assert.equal((await cardsOf(prisma, followed.id)).length, 1, 'no card in the conversation it cannot name')
})

runDatabaseTest('a question posts only while it is open; a stale or replaced one posts nothing', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const first = new Date('2026-12-17T09:00:00.000Z')
  const second = new Date('2026-12-17T09:05:00.000Z')
  const record = await work(prisma, s, 'Which locale?', { awaitingAnswerAt: first })
  assert.equal(await news(prisma, s, record.id, 'question', 'question:0'), 'skipped', 'a key that is no open question')

  // Answered before the job ran.
  await prisma.agentTicketWork.update({ where: { id: record.id }, data: { awaitingAnswerAt: null } })
  assert.equal(await news(prisma, s, record.id, 'question', ticketWorkQuestionKey(first)), 'skipped')
  // Replaced by a newer question: only the newer one posts.
  await prisma.agentTicketWork.update({ where: { id: record.id }, data: { awaitingAnswerAt: second } })
  assert.equal(await news(prisma, s, record.id, 'question', ticketWorkQuestionKey(first)), 'skipped')
  assert.equal(await news(prisma, s, record.id, 'question', ticketWorkQuestionKey(second)), 'posted')
  // Ended work's question is no longer open either.
  await prisma.agentTicketWork.update({ where: { id: record.id },
    data: { status: 'done', endedAt: new Date(), endedReason: 'left_flow' } })
  const third = new Date('2026-12-17T09:10:00.000Z')
  await prisma.agentTicketWork.update({ where: { id: record.id }, data: { awaitingAnswerAt: third } })
  assert.equal(await news(prisma, s, record.id, 'question', ticketWorkQuestionKey(third)), 'skipped')
  assert.equal(await prisma.message.count({ where: { metadata: { path: ['ticketWorkNews', 'workId'], equals: record.id } } }), 1)
})

runDatabaseTest('the General card written before stays the card; a deleted card mutes the work\'s news', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const first = await work(prisma, s, 'Opened the DM')
  assert.equal(await acknowledgeTicketWorkStarted(prisma, { organizationId: s.organizationId, workId: first.id }), 'posted')
  const dm = (await cardPlace(prisma, first.id)).channelId

  // Work started before project conversations: its card is in General with id = work.id.
  const legacy = await work(prisma, s, 'Started long ago')
  const general = await ensureDefaultThread(prisma, dm)
  await prisma.message.create({ data: { id: legacy.id, threadId: general, role: 'assistant', agentId: s.agentId,
    content: 'Started work on "Started long ago".',
    metadata: { ticketWorkStarted: { schemaVersion: 1, workId: legacy.id, taskId: legacy.taskId } } } })
  assert.equal(await acknowledgeTicketWorkStarted(prisma, { organizationId: s.organizationId, workId: legacy.id }),
    'already_posted')
  assert.equal(await news(prisma, s, legacy.id, 'finished', 'end'), 'posted')
  const end = await prisma.message.findUniqueOrThrow({ where: { id: ticketWorkNewsMessageId(legacy.id, 'end') } })
  assert.deepEqual([end.threadId, end.rootMessageId], [general, legacy.id])
  assert.equal((await cardsOf(prisma, legacy.id)).length, 1, 'no second card in the project conversation')

  // The person deletes a card: nothing more under it, no fresh card, no push.
  const muted = await work(prisma, s, 'Not interested')
  assert.equal(await acknowledgeTicketWorkStarted(prisma, { organizationId: s.organizationId, workId: muted.id }), 'posted')
  const [card] = await cardsOf(prisma, muted.id)
  assert.ok(card)
  await prisma.message.update({ where: { id: card.id }, data: { deletedAt: new Date() } })
  assert.equal(await news(prisma, s, muted.id, 'finished', 'end'), 'skipped')
  assert.equal(await acknowledgeTicketWorkStarted(prisma, { organizationId: s.organizationId, workId: muted.id }), 'skipped')
  assert.equal((await cardsOf(prisma, muted.id)).length, 1)
  assert.equal(await prisma.message.count({ where: { rootMessageId: card.id } }), 0)
  assert.equal((await factsUnder(prisma, s, { id: card.id, threadId: card.threadId, channelId: dm })).facts, null)
})

runDatabaseTest('a bulk teardown ends work quietly; a park only a person can clear is stuck news while parked', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const bulk = await work(prisma, s, 'Torn down with its trigger')
  const ref = { id: bulk.id, taskId: bulk.taskId, triggerId: null, agentId: s.agentId }
  assert.equal(await prisma.$transaction((tx) => endTicketWork(tx, { work: ref, status: 'cancelled',
    reason: 'trigger_disabled', news: 'quiet' })), true)
  assert.equal((await newsJobs(prisma, bulk.id)).length, 0, 'a bulk end queues no news')

  const single = await work(prisma, s, 'Left the flow')
  await prisma.$transaction((tx) => endTicketWork(tx, { work: { ...ref, id: single.id, taskId: single.taskId },
    status: 'cancelled', reason: 'left_flow', news: 'post' }))
  assert.deepEqual((await newsJobs(prisma, single.id)).map((job) => (job.payload as { event: string }).event), ['cancelled'])

  // Each parking is written as its writer writes it: an uncertain research effect
  // (`board-research-crm.ts`) records the instant of its parking, a trigger
  // switched off (`ticket-trigger-teardown.ts`) parks quietly with none.
  const stuck = await work(prisma, s, 'Uncertain research')
  const parkedAt = new Date('2026-12-17T11:00:00.000Z')
  const key = ticketWorkStuckKey(parkedAt)
  const park = (data: { stateReason: string; stuckAt: Date | null }) =>
    prisma.agentTicketWork.update({ where: { id: stuck.id }, data: { status: 'parked', ...data } })
  assert.equal(await news(prisma, s, stuck.id, 'stuck', key), 'skipped', 'live work is not stuck')
  await park({ stateReason: 'research_effect_uncertain', stuckAt: parkedAt })
  assert.equal(await news(prisma, s, stuck.id, 'stuck', ticketWorkStuckKey(new Date('2026-12-17T10:00:00.000Z'))),
    'skipped', 'news of another parking says nothing of this one')
  assert.equal(await news(prisma, s, stuck.id, 'stuck', key), 'posted')
  const posted = await prisma.message.findUniqueOrThrow({ where: { id: ticketWorkNewsMessageId(stuck.id, key) } })
  assert.equal(posted.content, 'Work on `Uncertain research` is stuck until a person looks at it. The ticket says why.')

  // Cleared, stuck again, and then parked quietly before the job ran: the older job posts nothing.
  const again = new Date('2026-12-17T12:00:00.000Z')
  await prisma.agentTicketWork.update({ where: { id: stuck.id }, data: { status: 'active', stateReason: null } })
  await park({ stateReason: 'research_effect_uncertain', stuckAt: again })
  await park({ stateReason: 'trigger_disabled', stuckAt: null })
  assert.equal(await news(prisma, s, stuck.id, 'stuck', ticketWorkStuckKey(again)), 'skipped',
    'a quiet parking since lets no older stuck news post')
})

runDatabaseTest('exchange facts reach only the DM person\'s own unconfined turn', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const asked = new Date('2026-12-17T12:00:00.000Z')
  const record = await work(prisma, s, 'Pick a colour')
  await prisma.taskComment.create({ data: { organizationId: s.organizationId, taskId: record.taskId,
    authorAgentId: s.agentId, body: 'Blue or green?', createdAt: asked } })
  await prisma.agentTicketWork.update({ where: { id: record.id }, data: { awaitingAnswerAt: asked } })
  assert.equal(await acknowledgeTicketWorkStarted(prisma, { organizationId: s.organizationId, workId: record.id }), 'posted')
  const place = await cardPlace(prisma, record.id)

  const own = await factsUnder(prisma, s, place)
  assert.ok(own.facts)
  assert.match(own.facts, /Pick a colour/)
  assert.match(own.facts, /Open question, your comment on the ticket: "Blue or green\?"/)
  assert.match(own.facts, new RegExp(`conversation=${record.threadId}`))
  assert.ok(own.scopes.some((scope) => scope.scopeType === 'project' && scope.scopeId === s.projectId),
    'the project it names is recorded as read')

  // A top-level message is in the card's exchange only when Jev placed the answer there.
  assert.match((await factsUnder(prisma, s, place, { topLevel: true, earlierThreadRoot: place.id })).facts ?? '',
    /Pick a colour/)
  for (const turn of [{ confined: true }, { handoff: true }, { userId: s.outsiderId },
    { topLevel: true }, { anchor: s.projectId }]) {
    const withheld = await factsUnder(prisma, s, place, turn)
    assert.equal(withheld.facts, null, JSON.stringify(turn))
    assert.equal(withheld.scopes.length, 0)
  }
})

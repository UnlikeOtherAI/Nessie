import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { ticketWorkQuestionKey } from '@nessie/executor-manage'
import { privateAgentHomeKey, TICKET_WORK_NEWS_METADATA_KEY, type TicketWorkNewsEvent } from '@nessie/schemas'
import { ensureDefaultThread, ensurePrivateAgentHome } from '@nessie/team-admin'
import {
  ensureTicketWorkCard, postTicketWorkNews, prepareTicketCardRecipient, reconcileTicketWorkCards,
  ticketWorkCardMessageId, ticketWorkNewsMessageId,
} from '@nessie/team-admin/ticket-work-conversation'

import { acknowledgeTicketWorkStarted } from '../../src/control/ticket-work-started-ack.js'
import { runDatabaseTest } from './support.js'
import { newTask, seedTicketWork, type TicketWorkSeed } from './ticket-work-fixture.js'

// A piece of ticket work's card and its news
// (docs/plans/2026-12-17-agent-conversation-organisation.md → D2): one card per
// (work, conversation) in the project conversation of the right person's DM,
// news as replies under it with ids derived from (work, event), written once
// however many workers race, and a fresh card after the conversation moved.

type WorkInput = { agentId?: string; startedByUserId: string | null; status?: string; awaitingAnswerAt?: Date }

const work = async (prisma: PrismaClient, s: TicketWorkSeed, title: string, input: WorkInput) => {
  const task = await newTask(prisma, s, { title })
  const thread = await prisma.thread.create({ data: { channelId: s.channelId, agentId: input.agentId ?? s.agentId } })
  const status = input.status ?? 'active'
  return prisma.agentTicketWork.create({ data: {
    organizationId: s.organizationId, triggerId: null, agentId: input.agentId ?? s.agentId, taskId: task.id,
    projectId: s.projectId, threadId: thread.id, status, startedByUserId: input.startedByUserId,
    awaitingAnswerAt: input.awaitingAnswerAt ?? null,
    ...(['done', 'cancelled', 'failed'].includes(status) ? { endedAt: new Date(), endedReason: 'left_flow' } : {}),
  } })
}

const news = (prisma: PrismaClient, s: TicketWorkSeed, workId: string, event: TicketWorkNewsEvent, key: string) =>
  prisma.$transaction((tx) => postTicketWorkNews(tx, { organizationId: s.organizationId, workId, event, key, push: 'normal' }))

const cardsOf = (prisma: PrismaClient, workId: string) => prisma.message.findMany({
  where: { metadata: { path: ['ticketWorkStarted', 'workId'], equals: workId } }, orderBy: { createdAt: 'asc' },
})

const pushesFor = (prisma: PrismaClient, messageId: string) => prisma.queueJob.count({
  where: { topic: 'push.dispatch', payload: { path: ['messageId'], equals: messageId } },
})

runDatabaseTest('tickets of one project share a conversation, news before the card and racing writers post once, a move gets a fresh card', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  // A question posts only while it is the work's open one (`awaitingAnswerAt` is its key).
  const asked = new Date('2026-12-17T08:00:00.000Z')
  const firstKey = ticketWorkQuestionKey(asked)
  const login = await work(prisma, s, 'Fix login redirect', { startedByUserId: s.editorId, awaitingAnswerAt: asked })
  const invoices = await work(prisma, s, 'Export invoices', { startedByUserId: s.editorId })

  // News arrives before the card's own job: it writes the card quietly, then itself under it.
  assert.equal(await news(prisma, s, login.id, 'question', firstKey), 'posted')
  const [card, ...extra] = await cardsOf(prisma, login.id)
  assert.ok(card)
  assert.equal(extra.length, 0)
  assert.equal(card.id, ticketWorkCardMessageId(login.id, card.threadId))
  assert.equal(await pushesFor(prisma, card.id), 0, 'the card written by news does not push')
  const question = await prisma.message.findUniqueOrThrow({
    where: { id: ticketWorkNewsMessageId(login.id, firstKey) } })
  assert.deepEqual([question.rootMessageId, question.threadId, question.role], [card.id, card.threadId, 'assistant'])
  assert.equal(question.content, 'I asked a question on `Fix login redirect` and I\'m waiting for an answer on the ticket.')
  assert.equal(await pushesFor(prisma, question.id), 1)
  assert.equal(await acknowledgeTicketWorkStarted(prisma, { organizationId: s.organizationId, workId: login.id }),
    'already_posted', 'the started job finds the card the news wrote')

  // An agent may have already discussed the ticket here before the assignment arrived.
  const pointer = await prisma.message.create({ data: { threadId: card.threadId, role: 'assistant',
    agentId: s.agentId, content: 'Ticket progress',
    metadata: { ticketWorkStarted: { schemaVersion: 2, taskId: invoices.taskId } } } })
  // A second ticket of the same project: its own card, in the same project conversation.
  assert.equal(await acknowledgeTicketWorkStarted(prisma, { organizationId: s.organizationId, workId: invoices.id }), 'posted')
  const [other] = await cardsOf(prisma, invoices.id)
  assert.ok(other)
  assert.equal(other.id, pointer.id, 'the assignment binds the chat pointer instead of posting a second card')
  assert.notEqual(other.id, card.id)
  assert.equal(other.threadId, card.threadId)

  // Concurrent completions reuse the card without writing either reply.
  const raced = await Promise.all([1, 2].map(() => news(prisma, s, invoices.id, 'finished', 'end')))
  assert.deepEqual(raced, ['already_posted', 'already_posted'])
  assert.equal(await prisma.message.count({ where: { rootMessageId: other.id } }), 0)

  // The person moves the project's updates; the next news writes a fresh card there and replies under it.
  const binding = await prisma.agentConversationBinding.findFirstOrThrow({ where: { threadId: card.threadId } })
  const moved = await prisma.thread.create({ data: { channelId: binding.channelId, agentId: s.agentId,
    startedByUserId: s.editorId } })
  await prisma.agentConversationBinding.update({ where: { id: binding.id }, data: { threadId: moved.id } })
  const askedAgain = new Date('2026-12-17T08:30:00.000Z')
  const secondKey = ticketWorkQuestionKey(askedAgain)
  await prisma.agentTicketWork.update({ where: { id: login.id }, data: { awaitingAnswerAt: askedAgain } })
  assert.equal(await news(prisma, s, login.id, 'question', secondKey), 'posted')
  const fresh = await prisma.message.findUniqueOrThrow({ where: { id: ticketWorkCardMessageId(login.id, moved.id) } })
  const second = await prisma.message.findUniqueOrThrow({ where: { id: ticketWorkNewsMessageId(login.id, secondKey) } })
  assert.deepEqual([second.threadId, second.rootMessageId], [moved.id, fresh.id])
  assert.equal(await prisma.message.count({ where: { rootMessageId: card.id } }), 1, 'the old card keeps only its own news')
  assert.equal(await news(prisma, s, login.id, 'question', firstKey), 'already_posted',
    'a retry of news written before the move does not post it again in the new conversation')

  // A restarted ticket keeps the same card and replies in this conversation.
  await prisma.agentTicketWork.update({ where: { id: login.id },
    data: { status: 'done', endedAt: new Date(), endedReason: 'left_flow' } })
  const restarted = await prisma.agentTicketWork.create({ data: {
    organizationId: s.organizationId, triggerId: null, agentId: s.agentId, taskId: login.taskId, projectId: s.projectId,
    threadId: (await prisma.thread.create({ data: { channelId: s.channelId, agentId: s.agentId } })).id,
    status: 'active', startedByUserId: s.editorId } })
  assert.equal(await acknowledgeTicketWorkStarted(prisma, { organizationId: s.organizationId, workId: restarted.id }), 'posted')
  const [restartedCard] = await cardsOf(prisma, restarted.id)
  assert.equal(restartedCard?.threadId, moved.id)
  assert.equal(restartedCard?.id, fresh.id)
  assert.equal(await news(prisma, s, login.id, 'finished', 'end'), 'skipped')
  assert.equal((await cardsOf(prisma, restarted.id)).length, 1)
})

runDatabaseTest('a private agent\'s unprompted work is carded in its owner\'s home; nobody\'s and a non-member\'s work is not; reconcile writes once', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const mine = await prisma.agent.create({ data: { organizationId: s.organizationId, teamId: s.teamId,
    ownerUserId: s.editorId, name: 'Ondrej’s helper', visibility: 'private' } })
  const theirs = await prisma.agent.create({ data: { organizationId: s.organizationId, teamId: s.teamId,
    ownerUserId: s.outsiderId, name: 'Visitor’s helper', visibility: 'private' } })
  // Each private agent has the home it is provisioned with; the card goes only there.
  for (const agent of [mine, theirs]) {
    await ensurePrivateAgentHome(prisma, { agentId: agent.id, label: agent.name, organizationId: s.organizationId,
      ownerUserId: agent.ownerUserId!, teamId: s.teamId })
  }

  const unprompted = await work(prisma, s, 'Tidy the backlog', { agentId: mine.id, startedByUserId: null })
  assert.equal(await acknowledgeTicketWorkStarted(prisma, { organizationId: s.organizationId, workId: unprompted.id }), 'posted')
  const [card] = await cardsOf(prisma, unprompted.id)
  assert.ok(card)
  const home = await prisma.channel.findUniqueOrThrow({ where: { dmKey: privateAgentHomeKey({
    agentId: mine.id, organizationId: s.organizationId, ownerUserId: s.editorId }) } })
  const thread = await prisma.thread.findUniqueOrThrow({ where: { id: card.threadId } })
  assert.equal(thread.channelId, home.id, 'in its owner\'s home')
  const basis = await prisma.messageBasisScope.findMany({ where: { messageId: card.id },
    select: { scopeType: true, scopeId: true }, orderBy: { scopeType: 'asc' } })
  assert.deepEqual(basis, [{ scopeType: 'agent', scopeId: mine.id }, { scopeType: 'project', scopeId: s.projectId }])

  // Work whose person cannot have a card: none is written and no DM is opened.
  const dms = await prisma.channel.count({ where: { organizationId: s.organizationId, type: 'dm' } })
  for (const input of [
    { agentId: theirs.id, startedByUserId: s.editorId }, // owner is not in the project
    { startedByUserId: null }, // a shared agent's unprompted work is nobody's
    { startedByUserId: s.outsiderId }, // its starter has no project access now
  ]) {
    const record = await work(prisma, s, 'Not carded', input)
    assert.equal(await acknowledgeTicketWorkStarted(prisma, { organizationId: s.organizationId, workId: record.id }), 'skipped')
    assert.equal(await news(prisma, s, record.id, 'finished', 'end'), 'skipped')
    assert.equal((await cardsOf(prisma, record.id)).length, 0)
  }
  assert.equal(await prisma.channel.count({ where: { organizationId: s.organizationId, type: 'dm' } }), dms)

  // Reconcile: live private-agent work gets its card and its open question, quietly, once.
  const asked = new Date('2026-12-16T09:00:00.000Z')
  const waiting = await work(prisma, s, 'Which locale?', { agentId: mine.id, startedByUserId: null, awaitingAnswerAt: asked })
  // Work whose card is the General one written before gets nothing from reconcile, not even its question.
  const legacy = await work(prisma, s, 'Carded long ago', { agentId: mine.id, startedByUserId: null,
    awaitingAnswerAt: asked })
  await prisma.message.create({ data: { id: legacy.id, threadId: await ensureDefaultThread(prisma, home.id),
    role: 'assistant', agentId: mine.id, content: 'Started work on "Carded long ago".',
    metadata: { ticketWorkStarted: { schemaVersion: 1, workId: legacy.id, taskId: legacy.taskId } } } })
  const scope = { organizationIds: [s.organizationId] }
  await reconcileTicketWorkCards(prisma, scope)
  assert.equal((await cardsOf(prisma, legacy.id)).length, 1)
  const legacyQuestionId = ticketWorkNewsMessageId(legacy.id, ticketWorkQuestionKey(asked))
  assert.equal(await prisma.message.count({ where: { id: legacyQuestionId } }), 0)
  const [reconciled] = await cardsOf(prisma, waiting.id)
  assert.ok(reconciled)
  const questionId = ticketWorkNewsMessageId(waiting.id, ticketWorkQuestionKey(asked))
  const q = await prisma.message.findUniqueOrThrow({ where: { id: questionId } })
  assert.equal(q.rootMessageId, reconciled.id)
  assert.deepEqual(q.metadata, { [TICKET_WORK_NEWS_METADATA_KEY]: { schemaVersion: 1, workId: waiting.id,
    taskId: waiting.taskId, event: 'question' } })
  assert.equal(await pushesFor(prisma, reconciled.id) + await pushesFor(prisma, questionId), 0, 'no push')
  const before = await prisma.message.count({ where: { thread: { channelId: home.id } } })
  await reconcileTicketWorkCards(prisma, scope)
  assert.equal(await prisma.message.count({ where: { thread: { channelId: home.id } } }), before, 'a second run writes nothing')
})

runDatabaseTest('a hosted guest receives ticket cards and news while still in this team and project', async t => {
  const db = new PrismaClient()
  const s = await seedTicketWork(db)
  t.after(async () => { await s.cleanup(); await db.$disconnect() })
  const asked = new Date('2026-12-18T12:00:00Z')
  const item = await work(db, s, 'Review the export', { startedByUserId: s.editorId, awaitingAnswerAt: asked })
  const { organizationId, teamId, projectId, editorId: userId } = s
  const externalOrgId = randomUUID(), externalTeamId = randomUUID(), uoaSub = randomUUID()
  const input = { organizationId, workId: item.id, push: 'none' as const }
  await db.organizationMember.deleteMany({ where: { userId, organizationId } })
  await db.teamMember.deleteMany({ where: { userId, teamId } })
  await db.organization.update({ where: { id: organizationId }, data: { externalOrgId } })
  await db.team.update({ where: { id: teamId }, data: { externalOrgId, externalTeamId } })
  await db.user.update({ where: { id: userId }, data: { uoaSub } })
  const standingId = randomUUID()
  await db.guestSetup.create({ data: { teamId, userId, standingId } })
  const accepted = { orgId: externalOrgId, teamId: externalTeamId, acceptedUserId: uoaSub,
    id: standingId, acceptedAt: '2026-12-16T09:00:00Z' }
  const replacement = { ...accepted, id: randomUUID(), acceptedAt: '2026-12-18T10:00:00Z' }
  const invitations = [{ ...replacement, acceptedUserId: randomUUID() }, accepted]
  const guest = { uoaSub, status: 'ACTIVE', teamRole: 'guest', orgRole: 'guest' }
  const prepare = (items = [guest]) => prepareTicketCardRecipient(db, input, async (team, query) => {
    assert.deepEqual(team, { externalOrgId, externalTeamId })
    assert.deepEqual(query, { status: 'ACTIVE', subjectIds: [uoaSub], limit: 1, includeGuests: true })
    return { items, meta: { hasMore: false } }
  }, async team => {
    assert.deepEqual(team, { externalOrgId, externalTeamId })
    return { data: invitations }
  })
  const card = (recipient: Awaited<ReturnType<typeof prepare>>) =>
    db.$transaction(tx => ensureTicketWorkCard(tx, { ...input, recipient }))
  const denied = { outcome: 'none', reason: 'person_lost_access' }
  assert.deepEqual(await card(await prepare([])), denied)
  assert.deepEqual(await card(await prepare([{ ...guest, status: 'REMOVED' }])), denied)
  await assert.rejects(prepare([{ ...guest, uoaSub: randomUUID() }]), /recipient/)
  const first = await prepare()
  assert.ok(first)
  invitations.push({ ...replacement, teamId: randomUUID() })
  await assert.rejects(prepare(), /invitation/)
  invitations.pop()
  invitations.push(replacement)
  assert.deepEqual(await card(await prepare()), denied, 'reinvited before the next sign-in')
  await db.guestSetup.update({ where: { teamId_userId: { teamId, userId } }, data: { standingId: replacement.id } })
  assert.deepEqual(await card(first), denied)
  assert.equal((await cardsOf(db, item.id)).length, 0)
  const recipient = await prepare()
  assert.equal((await card(recipient)).outcome, 'card')
  const key = ticketWorkQuestionKey(asked)
  const question = () => db.$transaction(tx => postTicketWorkNews(tx, { ...input, event: 'question', key, recipient }))
  await db.projectMember.deleteMany({ where: { projectId, userId } })
  assert.equal(await question(), 'skipped')
  await db.projectMember.create({ data: { projectId, userId } })
  assert.equal(await question(), 'posted')
  const reply = await db.message.findUniqueOrThrow({ where: { id: ticketWorkNewsMessageId(item.id, key) } })
  assert.equal(reply.rootMessageId, (await cardsOf(db, item.id))[0]?.id)
})

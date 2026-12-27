import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { ticketWorkQuestionKey } from '@nessie/executor-manage'
import { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createLivePersonDisplayResolver, ensureDefaultThread } from '@nessie/team-admin'
import { persistAgentNoticeMessage } from '@nessie/team-admin/agent-notice-message'
import { ensureTicketWorkCard, lockTicketWorkCard, postTicketWorkNews } from '@nessie/team-admin/ticket-work-conversation'

import { registerThreadRoutes } from '../src/routes/threads.js'
import { createGroupFromDm } from '../src/services/channel-dms.js'
import { softDeleteMessage } from '../src/services/message-edit.js'

/**
 * The one message somebody other than its author deletes
 * (docs/standards/team-model.md → "A message belongs to its author";
 * docs/plans/2026-12-17-agent-conversation-organisation.md → D2): the person
 * of a one-person agent DM deletes a ticket work card there, in their own
 * session, through the real route, and that work's later news is not posted.
 * Everybody else keeps the author-only rule: a teammate and an admin, who
 * cannot open the DM; the person in another team; the person's bearer token
 * or a paired agent acting for them; the same card in a group DM; an ordinary
 * agent message in the same DM; and an admin asking the rule directly. The
 * card is written by the card writer and its news by the news writer; news
 * being written holds the card's lock, which the deletion waits for; of two
 * deletions at once only one writes, and it leaves an audit entry naming the
 * work, the ticket, the person and the room's team.
 */
const databaseTest = process.env.DATABASE_URL ? test : test.skip

/**
 * Waits, a bounded while, until `waiters` sessions are queued on the card's
 * lock (`lockTicketWorkCard`): the contention itself, read from `pg_locks` on
 * a pooled connection of its own, never inferred from rows that did not change.
 */
const waitForCardLockWaiters = async (prisma: PrismaClient, workId: string, waiters: number) => {
  const deadline = Date.now() + 10_000
  for (;;) {
    const [row] = await prisma.$queryRaw<Array<{ waiting: number }>>(Prisma.sql`
      SELECT count(*)::int AS waiting
      FROM pg_locks l, (SELECT hashtextextended(${`ticket-work-card:${workId}`}, 0) AS k) h
      WHERE l.locktype = 'advisory' AND NOT l.granted AND l.objsubid = 1
        AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())
        AND l.classid = ((h.k >> 32) & 4294967295)::oid AND l.objid = (h.k & 4294967295)::oid`)
    if ((row?.waiting ?? 0) >= waiters) return
    if (Date.now() > deadline) throw new Error(`no ${waiters} session(s) waited for the card's lock`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

databaseTest('the DM\'s person deletes their ticket work card, which mutes its news; nobody else may', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const [person, teammate, admin] = await Promise.all(['person', 'teammate', 'admin'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `card-delete-${name}-${suffix}@example.test` } })))
  const organization = await prisma.organization.create({ data: { name: `card-delete-${suffix}` } })
  t.after(async () => {
    const messages = await prisma.message.findMany({
      where: { thread: { channel: { organizationId: organization.id } } }, select: { id: true } })
    await prisma.queueJob.deleteMany({ where: { OR: [
      { idempotencyKey: { in: messages.flatMap((message) =>
        [`scheduled-message:${message.id}`, `push:${message.id}`]) } },
      { payload: { path: ['organizationId'], equals: organization.id } },
    ] } })
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [person!.id, teammate!.id, admin!.id] } } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.createMany({ data: [
    { organizationId: organization.id, userId: person!.id, role: 'member' },
    { organizationId: organization.id, userId: teammate!.id, role: 'member' },
    { organizationId: organization.id, userId: admin!.id, role: 'admin' },
  ] })
  const project = await prisma.project.create({ data: { name: `Cards ${suffix}`, organizationId: organization.id } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: person!.id } })
  const team = await prisma.team.create({ data: { name: 'Team', projectId: project.id } })
  await prisma.teamMember.createMany({ data: [person!, teammate!].map((user) => ({ teamId: team.id, userId: user.id })) })
  const otherProject = await prisma.project.create({ data: { name: 'Other', organizationId: organization.id } })
  const otherTeam = await prisma.team.create({ data: { name: 'Other team', projectId: otherProject.id } })
  const agent = await prisma.agent.create({ data: {
    name: 'Scout', organizationId: organization.id, teamId: team.id, projectId: project.id, role: 'assistant',
    visibility: 'team',
  } })
  // The ticket, and the work the person's move started on it, in a project room.
  const room = await prisma.channel.create({ data: { label: 'engineering', slug: `engineering-${suffix}`,
    organizationId: organization.id, projectId: project.id, teamId: team.id } })
  const task = await prisma.task.create({ data: { organizationId: organization.id, projectId: project.id,
    title: 'Fix login redirect' } })
  const workThread = await prisma.thread.create({ data: { channelId: room.id, agentId: agent.id } })
  const work = await prisma.agentTicketWork.create({ data: {
    organizationId: organization.id, triggerId: null, agentId: agent.id, taskId: task.id, projectId: project.id,
    threadId: workThread.id, status: 'active', startedByUserId: person!.id,
  } })

  // The card, as its writer posts it in the person's DM with the agent, and one piece of news under it.
  const card = await prisma.$transaction((tx) =>
    ensureTicketWorkCard(tx, { organizationId: organization.id, workId: work.id, push: 'none' }))
  assert.equal(card.outcome, 'card')
  if (card.outcome !== 'card') return
  assert.equal(card.personUserId, person!.id)
  const question = async (at: Date) => {
    await prisma.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: at } })
    return { organizationId: organization.id, workId: work.id, event: 'question' as const,
      key: ticketWorkQuestionKey(at), push: 'none' as const }
  }
  const before = await question(new Date('2026-12-01T10:00Z'))
  assert.equal(await prisma.$transaction(tx => postTicketWorkNews(tx, before)), 'posted')
  const cardRow = await prisma.message.findUniqueOrThrow({ where: { id: card.messageId } })

  // An ordinary agent message in the same DM, and the same card in a group DM the person started from it.
  const generalId = await ensureDefaultThread(prisma, card.channelId)
  const ordinaryId = randomUUID()
  const group = await createGroupFromDm(prisma, { dmChannelId: card.channelId, newUserId: teammate!.id,
    currentUserId: person!.id })
  assert.ok(group)
  const groupThreadId = await ensureDefaultThread(prisma, group.id)
  const groupCardId = randomUUID()
  await prisma.$transaction(async (tx) => {
    await persistAgentNoticeMessage(tx, { messageId: ordinaryId, agentId: agent.id, channelId: card.channelId,
      threadId: generalId, organizationId: organization.id, content: 'Morning summary.', basis: [],
      privateSources: [], push: 'none' })
    await persistAgentNoticeMessage(tx, { messageId: groupCardId, agentId: agent.id, channelId: group.id,
      threadId: groupThreadId, organizationId: organization.id, content: cardRow.content, basis: [],
      privateSources: [], metadata: cardRow.metadata as Prisma.InputJsonObject, push: 'none' })
  })

  let signedIn: { userId: string; role: 'member' | 'admin'; teamId: string } =
    { userId: person!.id, role: 'member', teamId: team.id }
  let via: 'session' | 'bearer' | 'credential' = 'session'
  const published: string[] = []
  const actorContext = () => ({
    actionContext: { requestId: randomUUID(), ...(via === 'credential' ? { agentCredentialId: randomUUID() } : {}) },
    actor: { actorId: signedIn.userId, actorType: 'user', roles: [signedIn.role] },
    tenant: { organizationId: organization.id, teamId: signedIn.teamId },
  }) as unknown as AuthorizedActionContext
  const app = Fastify({ logger: false })
  // Every door but the bearer token is a session, so the credential case is refused by its credential alone.
  app.addHook('onRequest', async (request) => {
    if (via !== 'bearer') request.authenticatedWith = 'session'
  })
  registerThreadRoutes(app, {
    allowedCorsOrigins: [],
    buildChannelRealtimeScopes: () => [],
    config: { mode: 'selfHosted' },
    personDisplays: createLivePersonDisplayResolver(),
    prisma,
    realtimeHub: { publishWs: async (_scopes: unknown, input: { event: string }) => {
      published.push(input.event)
      return input
    } },
    requireActorContext: actorContext,
  } as unknown as Parameters<typeof registerThreadRoutes>[1])
  await app.ready()
  t.after(() => app.close())

  const remove = (threadId: string, messageId: string) =>
    app.inject({ method: 'DELETE', url: `/api/v1/messaging/threads/${threadId}/messages/${messageId}` })
  const refused = async (threadId: string, messageId: string, status: number, label: string) => {
    const response = await remove(threadId, messageId)
    assert.equal(response.statusCode, status, `${label}: ${response.body}`)
    const row = await prisma.message.findUniqueOrThrow({ where: { id: messageId } })
    assert.equal(row.deletedAt, null, `${label}: nothing was deleted`)
  }

  // ── Another member, an admin, and the person in another team cannot open the DM ──
  for (const other of [
    { userId: teammate!.id, role: 'member' as const, teamId: team.id },
    { userId: admin!.id, role: 'admin' as const, teamId: team.id },
    { userId: person!.id, role: 'member' as const, teamId: otherTeam.id },
  ]) {
    signedIn = other
    await refused(card.threadId, card.messageId, 404, `${other.userId} in ${other.teamId}`)
  }
  signedIn = { userId: person!.id, role: 'member', teamId: team.id }

  // ── An admin asking the rule itself, even claiming their own session, is not the DM's person ──
  const asAdmin = { actionContext: { requestId: randomUUID() },
    actor: { actorId: admin!.id, actorType: 'user', roles: ['admin'] },
    tenant: { organizationId: organization.id, teamId: team.id } } as unknown as AuthorizedActionContext
  assert.equal((await softDeleteMessage(prisma, { messageId: card.messageId, threadId: card.threadId,
    userId: admin!.id, actorContext: asAdmin, personsOwnSession: true })).kind, 'forbidden')

  // ── The person, but through their token or a program acting for them ──
  for (const door of ['bearer', 'credential'] as const) {
    via = door
    await refused(card.threadId, card.messageId, 403, door)
  }
  via = 'session'

  // ── The person, on anything but their card in their own DM ──
  await refused(generalId, ordinaryId, 403, 'an ordinary agent message')
  await refused(groupThreadId, groupCardId, 403, 'the card in a group DM')
  signedIn = { userId: teammate!.id, role: 'member', teamId: team.id }
  await refused(groupThreadId, groupCardId, 403, 'the group DM\'s other member')
  signedIn = { userId: person!.id, role: 'member', teamId: team.id }
  assert.deepEqual(published, [], 'a refusal announces nothing')
  const audits = () => prisma.auditLog.findMany({ where: { organizationId: organization.id,
    action: 'ticket_work.card_deleted' } })
  assert.deepEqual(await audits(), [], 'a refusal is not audited as a deletion')

  // ── The person deletes their card twice at once while news is being written under it: each deletion waits
  // for the card's lock, so the news lands whole before them and nothing after, and the second finds the card
  // deleted and writes nothing ──
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  let taken!: () => void
  const lockTaken = new Promise<void>((resolve) => { taken = resolve })
  const during = await question(new Date('2026-12-01T11:00Z'))
  const writing = prisma.$transaction(async (tx) => {
    await lockTicketWorkCard(tx, work.id)
    taken()
    await held
    return postTicketWorkNews(tx, during)
  }, { timeout: 20_000 })
  await lockTaken
  const deleting = remove(card.threadId, card.messageId)
  const deletingAgain = remove(card.threadId, card.messageId)
  let written: Awaited<typeof writing>
  try {
    // The contention itself: both deletions are queued on the card's lock.
    await waitForCardLockWaiters(prisma, work.id, 2)
    assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: card.messageId } })).deletedAt, null,
      'the deletion waits for the news being written')
  } finally {
    release()
    written = await writing
  }
  assert.equal(written, 'posted')
  const answers = await Promise.all([deleting, deletingAgain])
  assert.deepEqual(answers.map((answer) => answer.statusCode).sort(), [200, 404],
    `one deletion wins and the other finds the card deleted: ${answers.map((answer) => answer.body).join(' ')}`)
  const tombstone = await prisma.message.findUniqueOrThrow({ where: { id: card.messageId } })
  assert.ok(tombstone.deletedAt)
  assert.equal(tombstone.content, '')
  assert.deepEqual(published, ['message.deleted'])
  const after = await question(new Date('2026-12-01T12:00Z'))
  assert.equal(await prisma.$transaction(tx => postTicketWorkNews(tx, after)), 'skipped', 'deleted card stays muted')
  const again = await prisma.$transaction((tx) =>
    ensureTicketWorkCard(tx, { organizationId: organization.id, workId: work.id, push: 'none' }))
  assert.deepEqual(again, { outcome: 'none', reason: 'muted' }, 'and no fresh card')
  assert.equal(await prisma.message.count({ where: { rootMessageId: card.messageId } }), 2,
    'the news already posted stays under it')

  // ── Deleting somebody else's message leaves its record ──
  const [audit] = await audits()
  assert.ok(audit, 'the deletion is audited')
  assert.equal(audit.actorType, 'user')
  assert.equal(audit.actorId, person!.id)
  assert.equal(audit.resourceType, 'ticket_work')
  assert.equal(audit.resourceId, work.id)
  assert.equal(audit.channelId, card.channelId)
  assert.deepEqual(audit.metadata, { messageId: card.messageId, taskId: task.id })
  assert.equal(audit.teamId, team.id)
  assert.equal((await audits()).length, 1, 'the deletion that lost the race is not audited')

  // ── The record names the room's team, never the channel's own column, which for a Personal Assistant's DM or
  // a global agent's home is a hidden system team the audit log of the selected team never reads ──
  const hidden = await prisma.team.create({ data: { name: 'Hidden system team', projectId: otherProject.id } })
  const secondTask = await prisma.task.create({ data: { organizationId: organization.id, projectId: project.id,
    title: 'Rotate keys' } })
  const secondWork = await prisma.agentTicketWork.create({ data: {
    organizationId: organization.id, triggerId: null, agentId: agent.id, taskId: secondTask.id, projectId: project.id,
    threadId: (await prisma.thread.create({ data: { channelId: room.id, agentId: agent.id } })).id,
    status: 'active', startedByUserId: person!.id,
  } })
  const secondCard = await prisma.$transaction((tx) =>
    ensureTicketWorkCard(tx, { organizationId: organization.id, workId: secondWork.id, push: 'none' }))
  assert.equal(secondCard.outcome, 'card')
  if (secondCard.outcome !== 'card') return
  await prisma.channel.update({ where: { id: secondCard.channelId }, data: { teamId: hidden.id } })
  assert.equal((await softDeleteMessage(prisma, { messageId: secondCard.messageId, threadId: secondCard.threadId,
    userId: person!.id, actorContext: actorContext(), personsOwnSession: true })).kind, 'deleted')
  const secondAudit = await prisma.auditLog.findFirstOrThrow({ where: { organizationId: organization.id,
    action: 'ticket_work.card_deleted', resourceId: secondWork.id } })
  assert.equal(secondAudit.teamId, team.id, 'the room\'s team, not the channel\'s hidden one')
})

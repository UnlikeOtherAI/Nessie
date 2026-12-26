import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { getAttentionSummary, listUserAlerts, markUserAlertsRead } from '../src/services/alerts.js'
import { createThreadMessage } from '../src/services/message-create.js'

// DB-backed coverage for the user_alerts migration (#246): real FKs, the real
// message-create transaction, and the real list/read queries (including the
// channel/actor relation hydration the in-memory stores cannot exercise).
// Runs only when DATABASE_URL points at a live database.
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Seed = {
  organizationId: string
  projectId: string
  teamId: string
  channelId: string
  threadId: string
  authorId: string
  mentionedId: string
}

const seedTeam = async (prisma: PrismaClient): Promise<Seed> => {
  const org = await prisma.organization.create({ data: { name: `alerts ${randomUUID()}` } })
  const project = await prisma.project.create({
    data: { name: 'p', organizationId: org.id },
  })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  const author = await prisma.user.create({
    data: { email: `alerts-author-${randomUUID()}@example.com`, displayName: 'Author One' },
  })
  const mentioned = await prisma.user.create({
    data: { email: `alerts-mentioned-${randomUUID()}@example.com`, displayName: 'Mentioned One' },
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: org.id, userId: author.id },
      { organizationId: org.id, userId: mentioned.id },
    ],
  })
  const channel = await prisma.channel.create({
    data: {
      label: 'alerts-channel',
      slug: `alerts-${randomUUID()}`,
      organizationId: org.id,
      projectId: project.id,
      teamId: team.id,
      members: { create: [{ userId: author.id }, { userId: mentioned.id }] },
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  return {
    organizationId: org.id,
    projectId: project.id,
    teamId: team.id,
    channelId: channel.id,
    threadId: thread.id,
    authorId: author.id,
    mentionedId: mentioned.id,
  }
}

const cleanup = async (prisma: PrismaClient, seed: Seed) => {
  // The organization delete cascades to channels/threads/messages/user_alerts.
  await prisma.organization.delete({ where: { id: seed.organizationId } }).catch(() => undefined)
  await prisma.user.deleteMany({ where: { id: { in: [seed.authorId, seed.mentionedId] } } })
}

runDatabaseTest('an assignment follows the ticket project in the bell, unread badge and board read action', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  t.after(() => cleanup(prisma, seed).then(() => prisma.$disconnect()))
  const { organizationId, teamId, mentionedId: userId } = seed
  const destination = await prisma.project.create({ data: { organizationId, teamId, name: 'Destination' } })
  await prisma.projectMember.createMany({
    data: [seed.projectId, destination.id].map(projectId => ({ projectId, userId })),
  })
  const ticket = await prisma.task.create({
    data: { organizationId, projectId: seed.projectId, assigneeUserId: userId, title: 'Review the schedule' },
  })
  const alert = await prisma.userAlert.create({
    data: { organizationId, userId, projectId: seed.projectId, taskId: ticket.id, kind: 'task_assigned', eventKey: randomUUID() },
  })
  await prisma.task.update({ where: { id: ticket.id }, data: { projectId: destination.id } })

  const reader = { organizationId, teamId, userId }
  const page = await listUserAlerts(prisma, reader)
  assert.equal(page.data.find(row => row.id === alert.id)?.projectId, destination.id)
  const summary = await getAttentionSummary(prisma, reader)
  assert.deepEqual(summary.assignedWork.projects, { [destination.id]: 1 })
  const clearBoard = (projectId: string) => markUserAlertsRead(prisma, {
    ...reader, surface: { kind: 'task_assigned', projectId },
  })
  assert.equal((await clearBoard(seed.projectId)).read, 0)
  assert.equal((await clearBoard(destination.id)).read, 1)
  assert.equal((await getAttentionSummary(prisma, reader)).assignedWork.total, 0)
})

runDatabaseTest('mention alerts persist in the message-create transaction and drive list/read', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  t.after(() => cleanup(prisma, seed).then(() => prisma.$disconnect()))

  // A direct mention (plus a self-mention and a broadcast, which must NOT
  // create rows) commits the alert atomically with the message.
  const result = await createThreadMessage(prisma, {
    content: '@Mentioned One @Author One @channel heads up',
    threadId: seed.threadId,
    userId: seed.authorId,
  })
  assert.equal(result.kind, 'created')
  if (result.kind !== 'created') return
  assert.deepEqual(result.alertedUserIds, [seed.mentionedId])

  const rows = await prisma.userAlert.findMany({
    where: { organizationId: seed.organizationId },
  })
  assert.equal(rows.length, 1)
  const row = rows[0]!
  assert.equal(row.userId, seed.mentionedId)
  assert.equal(row.kind, 'mention')
  assert.equal(row.messageId, result.message.id)
  assert.equal(row.threadId, seed.threadId)
  assert.equal(row.channelId, seed.channelId)
  assert.equal(row.actorUserId, seed.authorId)
  assert.equal(row.actorAgentId, null)
  assert.equal(row.readAt, null)

  // The list hydrates channel + actor display names for bell/dropdown rendering.
  const list = await listUserAlerts(prisma, {
    organizationId: seed.organizationId,
    userId: seed.mentionedId,
  })
  assert.equal(list.data.length, 1)
  // The unread count is the attention summary's fact, not a field inside the
  // page — the list route answers the shared paged-list contract.
  const summary = await getAttentionSummary(prisma, {
    organizationId: seed.organizationId,
    userId: seed.mentionedId,
  })
  assert.equal(summary.unreadCount, 1)
  assert.equal(list.data[0]?.channelLabel, 'alerts-channel')
  assert.equal(list.data[0]?.actorDisplayName, 'Author One')

  // The author sees no alert for their own message.
  const authorList = await listUserAlerts(prisma, {
    organizationId: seed.organizationId,
    userId: seed.authorId,
  })
  assert.equal(authorList.data.length, 0)
  const authorSummary = await getAttentionSummary(prisma, {
    organizationId: seed.organizationId,
    userId: seed.authorId,
  })
  assert.equal(authorSummary.unreadCount, 0)

  // Marking read persists readAt and zeroes the unread count.
  const marked = await markUserAlertsRead(prisma, {
    organizationId: seed.organizationId,
    userId: seed.mentionedId,
    all: true,
  })
  assert.equal(marked.read, 1)
  assert.equal(marked.unreadCount, 0)
  const reread = await prisma.userAlert.findUniqueOrThrow({ where: { id: row.id } })
  assert.ok(reread.readAt instanceof Date)
})

runDatabaseTest('automatic-membership health alerts retain their rule doorway until repair or revocation', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  t.after(() => cleanup(prisma, seed).then(() => prisma.$disconnect()))

  await prisma.organizationMember.update({
    data: { role: 'owner' },
    where: {
      organizationId_userId: {
        organizationId: seed.organizationId,
        userId: seed.mentionedId,
      },
    },
  })
  const team = await prisma.team.findFirstOrThrow({
    where: { project: { organizationId: seed.organizationId } },
  })
  const now = new Date()
  const domain = await prisma.automaticMembershipDomain.create({
    data: {
      challenge: `challenge-${randomUUID()}`,
      challengeExpiresAt: new Date(now.getTime() + 60_000),
      challengeIssuedAt: now,
      domain: `alerts-${randomUUID()}.example.com`,
      organizationId: seed.organizationId,
      status: 'active',
    },
  })
  const rule = await prisma.automaticMembershipRule.create({
    data: {
      authorizedAt: now,
      authorizedByUoaSub: `uoa-${randomUUID()}`,
      authorizedTeamId: `team-${randomUUID()}`,
      authorizedTokenVersion: 1,
      createdScope: 'organization',
      domainId: domain.id,
      healthReason: 'The administrator authorization was rejected.',
      healthState: 'needs_reauthorization',
      healthRevision: 1,
      teamId: team.id,
    },
  })
  await prisma.userAlert.create({
    data: {
      automaticMembershipRuleId: rule.id,
      eventKey: `automatic-membership:rule:${rule.id}:1`,
      kind: 'automatic_membership_health',
      organizationId: seed.organizationId,
      userId: seed.mentionedId,
    },
  })

  const beforeRepair = await listUserAlerts(prisma, {
    organizationId: seed.organizationId,
    userId: seed.mentionedId,
  })
  assert.equal(beforeRepair.data.length, 1)
  assert.equal(beforeRepair.data[0]?.automaticMembershipRuleId, rule.id)
  assert.equal(beforeRepair.data[0]?.automaticMembershipRuleTeamName, team.name)

  // Reauthorization is explicit: the repaired health state removes the
  // durable signal rather than leaving a bell item whose action is complete.
  await prisma.automaticMembershipRule.update({
    data: { healthReason: null, healthState: 'ok' },
    where: { id: rule.id },
  })
  assert.equal((await listUserAlerts(prisma, {
    organizationId: seed.organizationId,
    userId: seed.mentionedId,
  })).data.length, 0)

  // A rule can fail again, but a recipient who loses the repair role no longer
  // sees its alert even if the old row still exists for audit/history.
  await prisma.automaticMembershipRule.update({
    data: { healthState: 'needs_reauthorization' },
    where: { id: rule.id },
  })
  await prisma.organizationMember.update({
    data: { role: 'member' },
    where: {
      organizationId_userId: {
        organizationId: seed.organizationId,
        userId: seed.mentionedId,
      },
    },
  })
  assert.equal((await listUserAlerts(prisma, {
    organizationId: seed.organizationId,
    userId: seed.mentionedId,
  })).data.length, 0)
})

runDatabaseTest('a stored alert of the retired machine-access kind is neither listed nor counted', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  t.after(() => cleanup(prisma, seed).then(() => prisma.$disconnect()))
  const { organizationId, teamId, mentionedId: userId } = seed
  await prisma.userAlert.createMany({
    data: [
      { organizationId, userId, channelId: seed.channelId, kind: 'mention', eventKey: randomUUID() },
      { organizationId, userId, kind: 'trigger_machine_access', eventKey: randomUUID() },
    ],
  })

  const reader = { organizationId, teamId, userId }
  const page = await listUserAlerts(prisma, { ...reader, includeTotal: true })

  assert.deepEqual(page.data.map((alert) => alert.kind), ['mention'])
  assert.equal(page.meta.total, 1)
  assert.equal((await getAttentionSummary(prisma, reader)).unreadCount, 1)
})

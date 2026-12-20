import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

import {
  cancelPendingConversationReminder,
  listPendingConversationReminders,
} from '../src/conversation-reminders.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('conversation reminders stay in their team, author and originating run', async (t) => {
  // The package test script shares one process, and UOA tests configure it at
  // import time. This fixture is an unbound local organization, as in the
  // other local-identity DB fixtures in this package.
  const uoa = { config: process.env.UOA_CONFIG_URL, domain: process.env.UOA_DOMAIN }
  delete process.env.UOA_CONFIG_URL
  delete process.env.UOA_DOMAIN
  t.after(() => {
    if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
    if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
  })
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `reminders-${randomUUID()}` } })
  const [author, peer, outsider] = await Promise.all(['Author', 'Peer', 'Outsider'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `reminders-${randomUUID()}@test.local` } })))
  await prisma.organizationMember.createMany({ data: [author, peer].map(({ id: userId }) => ({
    organizationId: org.id, userId, role: 'member',
  })) })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Reminders' } })
  const otherProject = await prisma.project.create({ data: { organizationId: org.id, name: 'Other team' } })
  const [team, otherTeam] = await Promise.all([
    prisma.team.create({ data: { projectId: project.id, name: 'A' } }),
    prisma.team.create({ data: { projectId: otherProject.id, name: 'B' } }),
  ])
  await prisma.teamMember.createMany({ data: [author, peer].map(({ id: userId }) => ({
    teamId: team.id, userId, role: 'member',
  })) })
  const room = await prisma.channel.create({ data: {
    organizationId: org.id, projectId: project.id, teamId: team.id,
    slug: `reminders-${randomUUID()}`, label: 'Reminders', type: 'standard', visibility: 'public',
  } })
  const dm = await prisma.channel.create({ data: {
    organizationId: org.id, projectId: project.id, teamId: team.id,
    slug: `reminders-dm-${randomUUID()}`, label: 'Private', type: 'dm', visibility: 'private',
  } })
  const agent = await prisma.agent.create({ data: {
    organizationId: org.id, ownerUserId: author.id, teamId: team.id, name: 'Reminder agent',
  } })
  await prisma.channelMember.createMany({ data: [room.id, dm.id].flatMap((channelId) =>
    [author.id, peer.id].map((userId) => ({ channelId, userId }))) })
  const [thread, privateThread, dmDefaultThread] = await Promise.all([
    prisma.thread.create({ data: { channelId: room.id, agentId: agent.id, startedByUserId: author.id } }),
    prisma.thread.create({ data: { channelId: dm.id, agentId: agent.id, startedByUserId: author.id } }),
    prisma.thread.create({ data: { channelId: dm.id, title: 'General' } }),
  ])
  const [run, privateRun] = await Promise.all([thread.id, privateThread.id].map((threadId) =>
    prisma.run.create({ data: { agentId: agent.id, threadId, status: 'completed' } })))
  t.after(async () => {
    await prisma.agentReminder.deleteMany({ where: { agentId: agent.id } })
    await prisma.runBasisScope.deleteMany({ where: { runId: { in: [run.id, privateRun.id] } } })
    await prisma.run.deleteMany({ where: { id: { in: [run.id, privateRun.id] } } })
    await prisma.thread.deleteMany({ where: { id: { in: [thread.id, privateThread.id, dmDefaultThread.id] } } })
    await prisma.channel.deleteMany({ where: { id: { in: [room.id, dm.id] } } })
    await prisma.agent.delete({ where: { id: agent.id } })
    await prisma.teamMember.deleteMany({ where: { teamId: team.id } })
    await prisma.team.deleteMany({ where: { id: { in: [team.id, otherTeam.id] } } })
    await prisma.project.deleteMany({ where: { id: { in: [project.id, otherProject.id] } } })
    await prisma.organizationMember.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [author.id, peer.id, outsider.id] } } })
    await prisma.$disconnect()
  })
  const dueAt = new Date(Date.now() + 30 * 60_000)
  const current = await prisma.agentReminder.create({ data: {
    agentId: agent.id, threadId: thread.id, dueAt, note: 'visible', createdByRunId: run.id,
  } })
  const privateReminder = await prisma.agentReminder.create({ data: {
    agentId: agent.id, threadId: privateThread.id, dueAt, note: 'private', createdByRunId: privateRun.id,
  } })
  const unknown = await prisma.agentReminder.create({ data: {
    agentId: agent.id, threadId: thread.id, dueAt, note: 'unknown author',
  } })
  await prisma.runBasisScope.create({ data: {
    runId: run.id, organizationId: org.id, scopeType: 'user', scopeId: author.id,
  } })
  const scope = { organizationId: org.id, teamId: team.id, threadId: thread.id, userId: author.id }
  assert.deepEqual((await listPendingConversationReminders(prisma, scope))?.reminders.map((row) => row.id), [current.id])
  assert.deepEqual(await listPendingConversationReminders(prisma, { ...scope, userId: peer.id }),
    { reminders: [], nextCursor: null })
  assert.equal(await listPendingConversationReminders(prisma, { ...scope, teamId: otherTeam.id }), null)
  assert.equal(await listPendingConversationReminders(prisma, { ...scope, userId: outsider.id }), null)
  assert.equal(await cancelPendingConversationReminder(prisma, { ...scope, reminderId: unknown.id }), 'not_found')
  assert.equal(await cancelPendingConversationReminder(prisma, { ...scope, reminderId: privateReminder.id }), 'not_found')
  assert.equal(await listPendingConversationReminders(prisma, { ...scope, threadId: privateThread.id, userId: peer.id }), null)
  assert.deepEqual((await listPendingConversationReminders(prisma,
    { ...scope, threadId: privateThread.id }))?.reminders.map((row) => row.id), [privateReminder.id])
  // A DM's default General thread (`startedByUserId: null`, created by `ensureDefaultThread`)
  // is readable by live DM participants without 404, while outsiders stay denied.
  assert.deepEqual(await listPendingConversationReminders(prisma, { ...scope, threadId: dmDefaultThread.id }),
    { reminders: [], nextCursor: null })
  assert.equal(await listPendingConversationReminders(prisma,
    { ...scope, threadId: dmDefaultThread.id, userId: outsider.id }), null)

  assert.equal(await cancelPendingConversationReminder(prisma,
    { ...scope, reminderId: current.id }), 'cancelled')
  assert.equal(await cancelPendingConversationReminder(prisma,
    { ...scope, reminderId: current.id }), 'not_found')
  const saved = await prisma.agentReminder.findUniqueOrThrow({ where: { id: current.id } })
  assert.deepEqual([saved.status, saved.cancelledReason], ['cancelled', 'person'])
  assert.equal((await prisma.agentReminder.findUniqueOrThrow({ where: { id: unknown.id } })).status, 'pending')

  const racing = await prisma.agentReminder.create({ data: {
    agentId: agent.id, threadId: thread.id, dueAt, note: 'racing', createdByRunId: run.id,
  } })
  const [cancelOutcome, fireOutcome] = await Promise.all([
    cancelPendingConversationReminder(prisma, { ...scope, reminderId: racing.id }),
    prisma.agentReminder.updateMany({
      where: { id: racing.id, status: 'pending' },
      data: { status: 'fired', firedAt: new Date() },
    }),
  ])
  assert.equal(Number(cancelOutcome === 'cancelled') + fireOutcome.count, 1)
  const raced = await prisma.agentReminder.findUniqueOrThrow({ where: { id: racing.id } })
  assert.equal(raced.status === 'cancelled' || raced.status === 'fired', true)
  assert.equal(await cancelPendingConversationReminder(prisma, { ...scope, reminderId: racing.id }), 'not_found')

  await prisma.agentReminder.createMany({ data: Array.from({ length: 51 }, (_, index) => ({
    agentId: agent.id, threadId: thread.id,
    dueAt: new Date(dueAt.getTime() + index + 1),
    note: `page ${index}`, createdByRunId: run.id,
  })) })
  const firstPage = await listPendingConversationReminders(prisma, scope)
  assert.equal(firstPage?.reminders.length, 49)
  assert.ok(firstPage?.nextCursor)
  const secondPage = await listPendingConversationReminders(prisma, { ...scope, cursor: firstPage.nextCursor })
  assert.equal(secondPage?.reminders.length, 2)
  assert.equal(secondPage.nextCursor, null)

  // Changing the same run's audience withdraws its already-saved notes.
  await prisma.runBasisScope.updateMany({
    where: { runId: run.id }, data: { scopeId: outsider.id },
  })
  assert.deepEqual(await listPendingConversationReminders(prisma, scope),
    { reminders: [], nextCursor: firstPage.nextCursor })
  assert.equal(await cancelPendingConversationReminder(prisma,
    { ...scope, reminderId: secondPage.reminders[0]!.id }), 'not_found')
})

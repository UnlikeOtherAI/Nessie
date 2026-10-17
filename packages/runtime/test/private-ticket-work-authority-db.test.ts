import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { privateAgentHomeKey } from '@nessie/schemas'
import { resolvePrivateTicketWorkAuthority } from '../src/private-ticket-work-authority.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('private work derives board scope, admits only durable live lineage and revokes immediately', async t => {
  const prisma = new PrismaClient()
  const user = await prisma.user.create({ data: { displayName: 'Owner', email: `${randomUUID()}@example.test` } })
  const org = await prisma.organization.create({ data: { name: 'Private work fixture' } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  await prisma.organizationPrincipal.create({ data: { organizationId: org.id, userId: user.id } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id } })
  const homeProject = await prisma.project.create({ data: { organizationId: org.id, name: 'Home' } })
  const team = await prisma.team.create({ data: { name: 'Team', projectId: homeProject.id } })
  await prisma.project.update({ where: { id: homeProject.id }, data: { teamId: team.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const project = await prisma.project.create({ data: { organizationId: org.id, teamId: team.id, name: 'Dev' } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'member' } })
  const board = await prisma.board.create({ data: { organizationId: org.id, projectId: project.id, name: 'Dev', position: 0 } })
  const agent = await prisma.agent.create({ data: { name: 'Private', visibility: 'private',
    organizationId: org.id, teamId: team.id, ownerUserId: user.id } })
  const channel = await prisma.channel.create({ data: { organizationId: org.id, teamId: team.id,
    projectId: homeProject.id, label: 'Home', slug: randomUUID(), type: 'dm', visibility: 'private',
    dmKey: privateAgentHomeKey({ organizationId: org.id, agentId: agent.id, ownerUserId: user.id }) } })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: user.id } })
  await prisma.agentBinding.create({ data: { channelId: channel.id, agentId: agent.id } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const trigger = await prisma.agentTrigger.create({ data: { agentId: agent.id, type: 'ticket_changed',
    enabled: true, status: 'active', targetChannelId: channel.id, scopeProjectId: project.id, scopeBoardId: board.id,
    config: { boardId: board.id, onAssignment: true } } })
  const task = await prisma.task.create({ data: { organizationId: org.id, projectId: project.id,
    boardId: board.id, title: 'Own ticket', purpose: 'Test', assigneeAgentId: agent.id } })
  const work = await prisma.agentTicketWork.create({ data: { organizationId: org.id, projectId: project.id,
    agentId: agent.id, taskId: task.id, threadId: thread.id, triggerId: trigger.id, status: 'active' } })
  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id,
    triggerId: trigger.id, ticketWorkId: work.id, status: 'running' } })
  const input = { organizationId: org.id, agentId: agent.id, runId: run.id, threadId: thread.id,
    ticketWorkId: work.id, taskId: task.id, mode: 'mutate' as const }
  const resolve = () => resolvePrivateTicketWorkAuthority(prisma, input, { uoaConfigured: false })
  const allowed = await resolve()
  assert.equal(allowed?.projectId, project.id)
  assert.equal(allowed?.channelId, channel.id)
  assert.notEqual(allowed?.projectId, homeProject.id)
  assert.equal(await resolvePrivateTicketWorkAuthority(prisma,
    { ...input, taskId: randomUUID() }, { uoaConfigured: false }), null)
  await prisma.run.update({ where: { id: run.id }, data: { ticketWorkId: null } })
  assert.equal(await resolve(), null)
  await prisma.run.update({ where: { id: run.id }, data: { ticketWorkId: work.id } })
  await prisma.projectMember.deleteMany({ where: { projectId: project.id, userId: user.id } })
  assert.equal(await resolve(), null)
  await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'member' } })
  await prisma.agentTrigger.update({ where: { id: trigger.id }, data: { enabled: false } })
  assert.equal(await resolve(), null)
  await prisma.agentTrigger.update({ where: { id: trigger.id }, data: { enabled: true } })
  await prisma.organizationMember.update({
    where: { organizationId_userId: { organizationId: org.id, userId: user.id } },
    data: { deactivatedAt: new Date() } })
  assert.equal(await resolve(), null)
  await prisma.organizationMember.update({
    where: { organizationId_userId: { organizationId: org.id, userId: user.id } },
    data: { deactivatedAt: null } })
  assert.equal(await resolvePrivateTicketWorkAuthority(prisma, input, { uoaConfigured: true, settings: null }), null)
  await prisma.agentTicketWork.update({ where: { id: work.id },
    data: { status: 'cancelled', endedAt: new Date(), endedReason: 'left_flow', endedBy: 'system' } })
  assert.equal(await resolve(), null)
})

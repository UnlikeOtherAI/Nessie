import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { createFileService, getStorage } from '@nessie/runtime'
import { privateAgentHomeKey } from '@nessie/schemas'
import { createLocalPrincipals } from './local-principal-fixture.js'

export const seedTicketPublication = async (options: { bound?: boolean } = {}) => {
  const externalOrgId = options.bound ? `uoa-org-${randomUUID()}` : null
  const externalTeamId = options.bound ? `uoa-team-${randomUUID()}` : null
  const ownerSubject = options.bound ? `uoa-sub-${randomUUID()}` : null
  const prisma = new PrismaClient()
  const user = await prisma.user.create({ data: options.bound
    ? { uoaSub: ownerSubject }
    : { displayName: 'Owner', email: `${randomUUID()}@example.test` } })
  const org = await prisma.organization.create({ data: {
    externalOrgId,
    name: options.bound ? null : 'Private publication fixture',
  } })
  if (options.bound) {
    await prisma.organizationPrincipal.create({ data: {
      organizationId: org.id, userId: user.id, uoaSub: ownerSubject,
    } })
    await prisma.productAccountLink.create({ data: {
      activeOrgId: externalOrgId!, activeTeamId: externalTeamId!, organizationId: org.id,
      productSlug: 'nessie', status: 'linked', uoaSub: ownerSubject!, uoaTokenVersion: 7,
      userId: user.id,
    } })
  } else {
    await createLocalPrincipals(prisma, org.id, [user.id])
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id } })
  }
  const homeProject = await prisma.project.create({ data: {
    organizationId: org.id, name: options.bound ? null : 'Home',
  } })
  const team = await prisma.team.create({ data: {
    externalOrgId, externalTeamId, name: options.bound ? null : 'Team', projectId: homeProject.id,
  } })
  await prisma.project.update({ where: { id: homeProject.id }, data: { teamId: team.id } })
  if (!options.bound) await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const project = await prisma.project.create({ data: { organizationId: org.id, teamId: team.id, name: 'Dev' } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'member' } })
  const board = await prisma.board.create({ data: { organizationId: org.id, projectId: project.id, name: 'All', position: 0 } })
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
    boardId: board.id, title: 'Login fails', purpose: 'Test', assigneeAgentId: agent.id } })
  const work = await prisma.agentTicketWork.create({ data: { organizationId: org.id, projectId: project.id,
    agentId: agent.id, taskId: task.id, threadId: thread.id, triggerId: trigger.id, status: 'active' } })
  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id,
    triggerId: trigger.id, ticketWorkId: work.id, status: 'running' } })
  const connection = await prisma.boardSourceConnection.create({ data: {
    organizationId: org.id, ownerUserId: user.id, provider: 'linear', externalAccountId: randomUUID(),
    externalTenantId: randomUUID(), grantedScopes: ['read', 'write'],
  } })
  const source = await prisma.boardSource.create({ data: { organizationId: org.id,
    projectId: project.id, boardId: board.id, connectionId: connection.id, provider: 'linear',
    name: 'KM', container: { teamId: randomUUID(), teamKey: 'KM' }, containerKey: randomUUID(),
    writeMode: 'read_write', createdByUserId: user.id,
  } })
  await prisma.taskExternalLink.create({ data: { organizationId: org.id, sourceId: source.id, taskId: task.id,
    externalId: randomUUID(), externalKey: 'KM-1', externalUrl: 'https://linear.app/fixture/issue/KM-1',
    inboundFingerprint: 'fixture', outboundFingerprint: 'fixture' } })
  const storageDir = await mkdtemp(join(tmpdir(), 'nessie-ticket-publication-'))
  const files = createFileService({ prisma, storage: getStorage({ provider: 'filesystem', localPath: storageDir }), maxUploadBytes: 4 * 1024 * 1024 })
  const input = { organizationId: org.id, agentId: agent.id, runId: run.id,
    threadId: thread.id, ticketWorkId: work.id, ticketId: task.id, body: 'The login error is fixed.',
    basis: [{ scopeType: 'agent', scopeId: agent.id }, { scopeType: 'channel', scopeId: channel.id }],
    privateSources: [{ sourceChannelId: channel.id, sourceAuthorUserId: user.id }],
  }
  const cleanup = async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
    await rm(storageDir, { recursive: true, force: true })
  }
  return { prisma, user, org, team, project, board, agent, channel, thread, trigger, task, work,
    bound: options.bound ?? false,
    run, connection, source, files, storageDir, input, cleanup }
}

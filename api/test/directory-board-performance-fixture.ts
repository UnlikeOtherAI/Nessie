import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { findBoard, seedBoardTaskTypes } from '@nessie/team-admin'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { createDisclosureFixtureScope, seed } from './disclosure-read-fixtures.js'

/** Synthetic local install. Every durable write belongs to this organization. */
export const seedDirectoryBoardPerformance = async (prisma: PrismaClient, count: number) => {
  const suffix = randomUUID()
  const scope = createDisclosureFixtureScope(prisma)
  try {
    const s = await seed(prisma, suffix, scope)
    await prisma.project.update({ where: { id: s.projectId }, data: { teamId: s.teamId } })
    // This fixture is created after API startup, so it must perform the same
    // organization-policy bootstrap as a normal new local organization.
    await prisma.$transaction((tx) => seedDefaultPolicies(tx, s.organizationId, s.insiderId))
    const admin = await prisma.user.create({ data: {
      id: scope.allocateUserId(), displayName: 'Performance admin', email: `admin-${suffix}@example.test`,
    } })
    await prisma.organizationMember.create({ data: {
      organizationId: s.organizationId, userId: admin.id, role: 'admin',
    } })
    const users = [s.outsiderId, s.insiderId, admin.id]
    const otherProject = await prisma.project.create({ data: {
      organizationId: s.organizationId, name: 'Independent team',
    } })
    const otherTeam = await prisma.team.create({ data: { projectId: otherProject.id, name: 'Independent team' } })
    await prisma.project.update({ where: { id: otherProject.id }, data: { teamId: otherTeam.id } })
    const secret = await prisma.project.create({ data: {
      organizationId: s.organizationId, teamId: s.teamId, name: 'Secret',
    } })
    const revoked = await prisma.project.create({ data: {
      organizationId: s.organizationId, teamId: s.teamId, name: 'Revoked',
    } })
    for (const [teamId, projectId] of [[s.teamId, s.projectId], [otherTeam.id, otherProject.id]]) {
      await prisma.teamMember.createMany({ data: users.map((userId) => ({ teamId: teamId!, userId })) })
      await prisma.projectMember.createMany({ data: users.map((userId) => ({ projectId: projectId!, userId })) })
    }
    await prisma.projectMember.createMany({ data: [secret, revoked].map((project) => ({
      projectId: project.id, userId: s.insiderId,
    })) })
    const room = async (label: string, projectId = s.projectId, teamId = s.teamId, visibility = 'public') => {
      const channel = await prisma.channel.create({ data: {
        organizationId: s.organizationId, projectId, teamId, label, slug: `${label}-${suffix.slice(0, 8)}`, visibility,
      } })
      const thread = await prisma.thread.create({ data: { channelId: channel.id } })
      return { channel, thread }
    }
    const second = await room('second')
    const privateRoom = await room('private', s.projectId, s.teamId, 'private')
    await prisma.channelMember.create({ data: { channelId: privateRoom.channel.id, userId: s.insiderId } })
    const foreign = await room('foreign', otherProject.id, otherTeam.id)
    // Membership of both teams cannot authorize a foreign run attached to a local card.
    await prisma.channelMember.createMany({ data: users.map((userId) => ({ channelId: foreign.channel.id, userId })) })
    const grant = await prisma.scopeDisclosureGrant.create({ data: {
      organizationId: s.organizationId, destinationChannelId: s.channelId, agentId: s.agentId,
      sourceScopeId: secret.id, sourceScopeType: 'project', grantedByUserId: s.insiderId,
    } })
    await prisma.scopeDisclosureGrant.create({ data: {
      organizationId: s.organizationId, destinationChannelId: s.channelId, agentId: s.agentId,
      sourceScopeId: revoked.id, sourceScopeType: 'project', grantedByUserId: s.insiderId, revokedAt: new Date(),
    } })
    const boardRow = await prisma.board.create({ data: {
      organizationId: s.organizationId, projectId: s.projectId, name: 'Performance board', isDefault: true, position: 0,
    } })
    await prisma.boardColumn.createMany({ data: ['todo', 'done'].map((category, position) => ({
      organizationId: s.organizationId, boardId: boardRow.id, category, name: category, position,
    })) })
    await prisma.$transaction((tx) => seedBoardTaskTypes(tx, boardRow))
    const epicType = await prisma.taskType.findFirstOrThrow({ where: { boardId: boardRow.id, role: 'epic' } })
    const epic = await prisma.task.create({ data: {
      organizationId: s.organizationId, projectId: s.projectId, typeId: epicType.id, title: 'Visible performance epic',
    } })
    const rows = Array.from({ length: count }, (_, index) => ({
      id: randomUUID(), runId: randomUUID(), kind: index % 10, index,
    }))
    const triggers = rows.filter((row) => row.kind === 6 || row.kind === 7).map((row) => ({
      id: randomUUID(), row, threadId: s.threadId, role: 'system', content: 'Synthetic trigger',
    }))
    await prisma.message.createMany({ data: triggers.map(({ row: _row, ...message }) => message) })
    await prisma.messageBasisScope.createMany({ data: triggers.map((message) => ({
      organizationId: s.organizationId, messageId: message.id, scopeId: privateRoom.channel.id, scopeType: 'channel',
    })) })
    await prisma.messageDisclosureSource.createMany({ data: triggers.map((message) => ({
      organizationId: s.organizationId, messageId: message.id,
      sourceChannelId: privateRoom.channel.id, sourceAuthorUserId: s.insiderId,
    })) })
    await prisma.disclosureGrant.createMany({
      data: triggers.filter((message) => message.row.kind === 6).map((message) => ({
        organizationId: s.organizationId, messageId: message.id, grantedByUserId: s.insiderId,
        audienceKind: 'channel', audienceId: s.channelId,
      })),
    })
    await prisma.run.createMany({ data: rows.filter((row) => row.kind !== 9).map((row) => ({
      id: row.runId, agentId: s.agentId, status: 'completed',
      threadId: row.kind === 8 ? foreign.thread.id : row.kind === 4 ? second.thread.id : s.threadId,
      triggerMessageId: triggers.find((trigger) => trigger.row === row)?.id,
    })) })
    await prisma.runBasisScope.createMany({
      data: rows.filter((row) => [1, 2, 3, 4, 5].includes(row.kind)).map((row) => ({
        organizationId: s.organizationId, runId: row.runId,
        scopeType: row.kind === 1 ? 'user' : row.kind === 5 ? 'channel' : 'project',
        scopeId: row.kind === 1 ? s.insiderId : row.kind === 3 ? revoked.id
          : row.kind === 5 ? privateRoom.channel.id : secret.id,
      })),
    })
    const at = new Date('2026-10-16T09:00:00Z')
    await prisma.task.createMany({ data: rows.map((row) => ({
      id: row.id, organizationId: s.organizationId, projectId: s.projectId, teamId: s.teamId,
      boardId: row.index % 2 ? boardRow.id : null, runId: row.kind === 9 ? null : row.runId,
      title: `Performance card ${row.index + 1}`, parentTaskId: epic.id,
      status: row.index % 2 ? 'inbox' : 'done', updatedAt: at,
    })) })
    const board = (await findBoard(prisma, s.projectId, boardRow.id))!
    const expected = rows.filter((row) => [0, 2, 6, 9].includes(row.kind))
    return {
      ...s, adminId: admin.id, board, epicId: epic.id, grantId: grant.id, rows, expected,
      secretProjectId: secret.id, foreignTeamId: otherTeam.id, foreignProjectId: otherProject.id,
      epicTypeId: epicType.id,
      viewer: (userId = s.outsiderId) => ({
        organizationId: s.organizationId, teamId: s.teamId, userId, uoaIdentity: undefined,
      }),
      cleanup: scope.cleanup,
    }
  } catch (error) {
    try { await scope.cleanup() } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Directory/board fixture construction and scoped cleanup failed')
    }
    throw error
  }
}

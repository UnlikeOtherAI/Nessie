import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { captureScheduledLaunchOrigin, createAgentTrigger, seedBoardTaskTypes } from '@nessie/team-admin'
import { localFixtureAdmission, prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'

export const seedSentry = async (prisma: PrismaClient, options: { defaultBoard?: boolean } = {}) => {
  const organization = await prisma.organization.create({ data: { name: 'sentry-grouping-' + randomUUID() } })
  const user = await prisma.user.create({ data: { displayName: 'Editor', email: randomUUID() + '@example.test' } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'owner' } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Nessie' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Engineering' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id } })
  const board = await prisma.board.create({ data: { organizationId: organization.id, projectId: project.id,
    isDefault: options.defaultBoard ?? true, name: 'Nessie', position: 0 } })
  await prisma.boardColumn.create({ data: { organizationId: organization.id, boardId: board.id,
    name: 'Backlog', category: 'todo', position: 0 } })
  await prisma.$transaction(tx => seedBoardTaskTypes(tx, board))
  const types = await prisma.taskType.findMany({ where: { boardId: board.id } })
  const bug = types.find(type => type.systemNameKey === 'bug')!
  const epic = types.find(type => type.role === 'epic')!
  const routes = []
  for (const [slug, title] of [['nessie-server', 'Bugs - API'], ['nessie-admin', 'Bugs - Admin'], ['nessie-mobile', 'Bugs - Apps']]) {
    const task = await prisma.task.create({ data: { organizationId: organization.id, projectId: project.id,
      boardId: board.id, typeId: epic.id, title, status: 'inbox' } })
    routes.push({ projectSlug: slug!, epicId: task.id })
  }
  const channel = await prisma.channel.create({ data: { organizationId: organization.id, projectId: project.id,
    teamId: team.id, slug: randomUUID(), label: 'Sentry' } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: user.id } })
  const agent = await prisma.agent.create({ data: { organizationId: organization.id, projectId: project.id,
    teamId: team.id, name: 'Sentry', agentKind: 'shared' } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  const actorContext = await prepareLocalFixtureActor(prisma, AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id }, tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: randomUUID() } }))
  const captured = captureScheduledLaunchOrigin({ actorContext, ledgerSigningConfigured: false })
  assert.equal(captured.kind, 'captured')
  if (captured.kind !== 'captured') throw new Error('fixture authorizer missing')
  const settings = { organizationSlug: 'unlikeotherai', mode: 'every_event' as const,
    projectId: project.id, boardId: board.id, bugTypeId: bug.id, routes }
  const secret = randomUUID()
  const trigger = await createAgentTrigger(prisma, agent.id, { type: 'webhook', name: 'Sentry issues',
    webhookSigningSecret: secret, config: { sentry: settings }, targetChannelId: channel.id,
    targetThreadId: thread.id }, { actorContext, launchOrigin: captured.launchOrigin })
  assert.ok(trigger)
  return { organization, user, project, team, board, bug, agent, channel, thread, settings, trigger, secret,
    admission: localFixtureAdmission(prisma), actorContext,
    cleanup: async () => {
      await prisma.queueJob.deleteMany({ where: { OR: [
        { payload: { path: ['triggerId'], equals: trigger.id } },
        { payload: { path: ['organizationId'], equals: organization.id } },
        { payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: organization.id } },
      ] } })
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.delete({ where: { id: user.id } })
    } }
}

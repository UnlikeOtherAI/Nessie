import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { privateAgentHomeKey } from '@nessie/schemas'
import { resolveTicketChangedTrigger } from '@nessie/team-admin'
import type { TicketWorkSeed } from './ticket-work-fixture.js'

export async function preparePrivateTicketHome(prisma: PrismaClient, s: TicketWorkSeed) {
  await prisma.agentBinding.deleteMany({ where: { agentId: s.agentId } })
  await prisma.agent.update({ where: { id: s.agentId }, data: { visibility: 'private', ownerUserId: s.editorId } })
  await prisma.project.update({ where: { id: s.projectId }, data: { teamId: s.teamId } })
  const home = await prisma.project.create({ data: { organizationId: s.organizationId, teamId: s.teamId, name: 'Home' } })
  await prisma.team.update({ where: { id: s.teamId }, data: { projectId: home.id } })
  const channel = await prisma.channel.create({ data: { organizationId: s.organizationId, teamId: s.teamId,
    projectId: home.id, type: 'dm', visibility: 'private', label: 'Private CTO home', slug: randomUUID(),
    dmKey: privateAgentHomeKey({ organizationId: s.organizationId, agentId: s.agentId, ownerUserId: s.editorId }) } })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: s.editorId } })
  await prisma.agentBinding.create({ data: { channelId: channel.id, agentId: s.agentId } })
  const input = { agent: { id: s.agentId, name: s.agentName, organizationId: s.organizationId },
    config: { boardId: s.boardId, onAssignment: true, endOn: [{ category: 'done' }],
      instructions: { general: 'Keep the internal process private.' } },
    enabled: true, excludeTriggerId: s.triggerId, targetChannelId: channel.id }
  const resolved = await prisma.$transaction(tx => resolveTicketChangedTrigger(tx, input))
  const original = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.triggerId } })
  const authorizerOrigin = (original.config as Record<string, unknown>)['authorizerOrigin']
  await prisma.agentTrigger.update({ where: { id: s.triggerId }, data: { ...resolved,
    config: { ...(resolved.config as Record<string, unknown>), authorizerOrigin } } })
  return { home, channel, input, resolved }
}

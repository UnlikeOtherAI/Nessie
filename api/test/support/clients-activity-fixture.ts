import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { ensureCommsEndpointRoom } from '@nessie/team-admin'

import { registerAgentConversationRoutes } from '../../src/routes/agent-conversations.js'
import { registerChannelDirectoryRoutes } from '../../src/routes/channel-directory.js'
import { registerThreadRoutes } from '../../src/routes/threads.js'
import type { RouteDeps } from '../../src/routes/types.js'
import { createRequestHelpers } from '../../src/lib/request-helpers.js'

/** Real, isolated mailbox activity; shared by the API regression and browser journey. */
export const createClientsActivityFixture = async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const org = await prisma.organization.create({ data: { name: `Activity ${suffix}` } })
  const user = await prisma.user.create({ data: {
    email: `activity-${suffix}@example.test`, displayName: 'Activity reader',
  } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'admin' } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Support' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Support' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const endpoint = await prisma.commsEndpoint.create({ data: {
    organizationId: org.id, teamId: team.id, provider: 'email', externalAccountId: suffix,
    address: 'support@example.test', label: 'Support', status: 'active',
  } })
  const room = await prisma.$transaction((tx) => ensureCommsEndpointRoom(tx, endpoint))
  const thread = await prisma.thread.findFirstOrThrow({ where: { channelId: room.id } })
  const message = await prisma.message.create({ data: {
    threadId: thread.id, role: 'assistant', content: 'Support activity is reachable',
  } })
  const viewer = { isOrganizationAdmin: true, organizationId: org.id, teamId: team.id, userId: user.id }
  const actor = { actor: { actorType: 'user', actorId: user.id, roles: ['admin'] },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: suffix } }
  const app = Fastify()
  const deps = { ...createRequestHelpers(prisma), prisma,
    realtimeHub: { publishWs: async () => {} },
    requireActorContext: () => actor, requireUserActor: () => true } as unknown as RouteDeps
  registerThreadRoutes(app, deps)
  registerChannelDirectoryRoutes(app, deps)
  registerAgentConversationRoutes(app, deps)
  app.get('/health', () => ({ status: 'ok' }))
  return {
    app, endpoint, message, org, prisma, room, team, thread, user, viewer,
    close: async () => {
      await app.close()
      await prisma.agent.deleteMany({ where: { organizationId: org.id } })
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.user.delete({ where: { id: user.id } })
      await prisma.$disconnect()
    },
  }
}

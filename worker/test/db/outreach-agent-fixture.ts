import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { createLivePersonDisplayResolver, setCommsEndpointAgentAccess } from '@nessie/team-admin'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

/*
 * One local team for the outreach agent tools: Mia manages its SMS channel,
 * Rafa answers on it, and the team agent Scout was added to it. Scout works in
 * the team's public room, where its proposal's card is posted. Everything is
 * removed with the organisation.
 */

export type OutreachAgentFixture = {
  prisma: PrismaClient
  organizationId: string
  teamId: string
  managerId: string
  responderId: string
  agentId: string
  smsEndpointId: string
  roomId: string
  threadId: string
  /** A run of Scout's in the room: a person's live turn, or one nobody is in. */
  toolContext: (input: { userId?: string | null; toolCallId?: string; runId?: string }) =>
  Promise<BuiltinToolRuntimeContext>
}

export const withOutreachAgent = async (run: (fixture: OutreachAgentFixture) => Promise<void>): Promise<void> => {
  const prisma = new PrismaClient()
  const suffix = randomUUID().slice(0, 8)
  const organization = await prisma.organization.create({ data: { name: `Outreach agent ${suffix}` } })
  const people = await Promise.all(['Mia Manager', 'Rafa Responder'].map((displayName) => prisma.user.create({
    data: { displayName, email: `${displayName.split(' ')[0]!.toLowerCase()}-${suffix}@example.test` } })))
  const [manager, responder] = people as [typeof people[number], typeof people[number]]
  try {
    const project = await prisma.project.create({ data: { name: 'Front desk', organizationId: organization.id } })
    const team = await prisma.team.create({ data: { name: 'Front desk', projectId: project.id } })
    for (const person of people) {
      // An SMS channel's agent stands on a grantor who manages it and administers the team.
      await prisma.organizationMember.create({ data: { organizationId: organization.id,
        role: person.id === manager.id ? 'admin' : 'member', userId: person.id } })
      await prisma.teamMember.create({ data: { teamId: team.id, userId: person.id } })
    }
    const sms = await prisma.commsEndpoint.create({ data: {
      address: '+447700900100', externalAccountId: randomUUID(), label: 'Front desk SMS',
      organizationId: organization.id, provider: 'sms', status: 'active', teamId: team.id,
      grants: { create: [
        { grantedByUserId: manager.id, role: 'manager', userId: manager.id },
        { grantedByUserId: manager.id, role: 'responder', userId: responder.id },
      ] },
    } })
    const agent = await prisma.agent.create({ data: { agentKind: 'shared', name: 'Scout',
      organizationId: organization.id, ownerUserId: manager.id, teamId: team.id, visibility: 'team' } })
    await setCommsEndpointAgentAccess(prisma, { actorUserId: manager.id, agentId: agent.id,
      endpointId: sms.id, mode: 'on_request', organizationId: organization.id })
    const room = await prisma.channel.create({ data: { label: 'front-desk', organizationId: organization.id,
      projectId: project.id, slug: `front-desk-${suffix}`, teamId: team.id, visibility: 'public' } })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: room.id } })
    const thread = await prisma.thread.create({ data: { channelId: room.id, title: 'Saturday' } })
    const personDisplays = createLivePersonDisplayResolver()
    await run({
      agentId: agent.id, managerId: manager.id, organizationId: organization.id, prisma, responderId: responder.id,
      roomId: room.id, smsEndpointId: sms.id, teamId: team.id, threadId: thread.id,
      toolContext: async (input) => {
        const agentRun = await prisma.run.create({ data: { agentId: agent.id, status: 'running',
          threadId: thread.id, ...(input.runId ? { id: input.runId } : {}) } })
        return {
          actorContext: {
            actor: input.userId ? { actorId: input.userId, actorType: 'user', roles: ['member'] }
              : { actorId: agent.id, actorType: 'agent', roles: ['system'] },
            actionContext: { requestId: randomUUID(), ...(input.userId ? { effectiveUserId: input.userId } : {}) },
            tenant: { organizationId: organization.id, projectId: project.id, teamId: team.id },
          },
          agentId: agent.id,
          agentKind: 'shared',
          channel: { id: room.id, organizationId: organization.id, owningTeamId: team.id, projectId: project.id,
            systemChannelType: null, teamId: team.id },
          consumedSources: createConsumedSourceSink(),
          ledgerIdentity: null,
          personDisplays,
          prisma,
          realtimeTransport: { publishWs: async () => undefined },
          run: { id: agentRun.id, interactive: Boolean(input.userId), messageId: randomUUID(), threadId: thread.id },
          runContext: { commsConversationId: null },
          toolCallId: input.toolCallId ?? randomUUID(),
        } as unknown as BuiltinToolRuntimeContext
      },
    })
  } finally {
    await prisma.approvalRequest.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: people.map((person) => person.id) } } })
    await prisma.$disconnect()
  }
}

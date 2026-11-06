import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'

import type { RouteDeps } from '../src/routes/types.js'

export type CommsFixture = {
  prisma: PrismaClient
  organizationId: string
  teamId: string
  memberId: string
  outsiderId: string
  mailboxId: string
  endpointId: string
  streamId: string
  conversationId: string
}

export const enableCommsMonitor = async (
  { prisma, endpointId, memberId }: CommsFixture,
): Promise<void> => {
  await prisma.commsEndpoint.update({
    where: { id: endpointId }, data: { monitorUserId: memberId },
  })
  await prisma.commsEndpointGrant.create({ data: {
    endpointId, userId: memberId, role: 'manager', grantedByUserId: memberId,
  } })
}

export const withFixture = async (run: (fixture: CommsFixture) => Promise<void>) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const member = await prisma.user.create({
    data: { email: `comms-member-${suffix}@example.test`, displayName: 'Comms member' },
  })
  const outsider = await prisma.user.create({
    data: { email: `comms-outsider-${suffix}@example.test`, displayName: 'Other member' },
  })
  const organization = await prisma.organization.create({
    data: { name: `Comms fixture ${suffix}` },
  })
  try {
    await prisma.organizationMember.createMany({
      data: [
        { organizationId: organization.id, userId: member.id, role: 'admin' },
        { organizationId: organization.id, userId: outsider.id, role: 'admin' },
      ],
    })
    const project = await prisma.project.create({
      data: { organizationId: organization.id, name: 'Support' },
    })
    const team = await prisma.team.create({
      data: { projectId: project.id, name: 'Support' },
    })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: member.id } })
    fixtureTeams.set(organization.id, team.id)
    const mailbox = await prisma.mailboxConnection.create({
      data: {
        organizationId: organization.id,
        teamId: team.id,
        label: 'Help',
        address: `help-${suffix}@example.test`,
        imapHost: 'imap.example.test',
        imapPort: 993,
        smtpHost: 'smtp.example.test',
        smtpPort: 587,
        username: `help-${suffix}@example.test`,
        status: 'active',
      },
    })
    const endpoint = await prisma.commsEndpoint.create({
      data: {
        organizationId: organization.id,
        teamId: team.id,
        provider: 'email',
        externalAccountId: mailbox.id,
        mailboxConnectionId: mailbox.id,
        label: 'Help',
        address: mailbox.address,
        status: 'read_only',
        createdAt: new Date(Date.now() - 86_400_000),
      },
    })
    const conversation = await prisma.commsConversation.create({
      data: { organizationId: organization.id, topic: 'Printer support', state: 'resolved' },
    })
    const stream = await prisma.commsStream.create({
      data: {
        endpointId: endpoint.id,
        externalStreamId: 'existing-thread',
        customerAddress: 'customer@example.test',
        conversations: { create: { conversationId: conversation.id } },
      },
    })
    await run({
      prisma,
      organizationId: organization.id,
      teamId: team.id,
      memberId: member.id,
      outsiderId: outsider.id,
      mailboxId: mailbox.id,
      endpointId: endpoint.id,
      streamId: stream.id,
      conversationId: conversation.id,
    })
  } finally {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [member.id, outsider.id] } } })
    await prisma.$disconnect()
  }
}

// The team each fixture organisation's people stand in, so an actor built from
// an organisation alone selects it (docs/standards/team-model.md).
const fixtureTeams = new Map<string, string>()

export const actor = (organizationId: string, userId: string, teamId?: string): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId, roles: ['admin'] },
  tenant: { organizationId, teamId: (teamId ?? fixtureTeams.get(organizationId)) as never },
  actionContext: { requestId: randomUUID() },
})

/** Route dependencies for `app.inject`: the fixture's database, signed in as `userId`. */
export const commsRouteDeps = (fixture: CommsFixture, userId: string): RouteDeps => ({
  prisma: fixture.prisma,
  personDisplays: createLivePersonDisplayResolver(),
  requireActorContext: () => actor(fixture.organizationId, userId),
  requireUserActor: () => true,
  // The Inbox routes build their contact service's CRM reader at registration.
  encryptionKeyRing: 'isolated-test-encryption-key',
  config: { integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' } },
}) as unknown as RouteDeps


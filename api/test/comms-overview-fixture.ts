import { randomUUID } from 'node:crypto'

import { PrismaClient, type CommsConversationState } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

/**
 * One unbound organisation for the Clients overview suites: team A holds the
 * caller and two teammates (one deactivated in the organisation), team B is a
 * team the caller cannot see. Conversation `mixed` has a stream on each team,
 * so it must stay invisible even though half of it belongs to team A.
 */
export type OverviewFixture = Awaited<ReturnType<typeof createOverviewFixture>>

const BASE_CREATED_AT = new Date('2026-09-01T08:00:00Z')

export const createOverviewFixture = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const user = (name: string) => prisma.user.create({
    data: { email: `overview-${name}-${suffix}@example.test`, displayName: name },
  })
  const [me, mate, gone, outsider] = await Promise.all([
    user('Me'), user('Mate'), user('Gone'), user('Outsider'),
  ])
  const org = await prisma.organization.create({ data: { name: `Overview ${suffix}` } })
  await prisma.organizationMember.createMany({ data: [
    { organizationId: org.id, userId: me.id, role: 'member' },
    { organizationId: org.id, userId: mate.id, role: 'member' },
    { organizationId: org.id, userId: gone.id, role: 'member', deactivatedAt: new Date() },
    { organizationId: org.id, userId: outsider.id, role: 'member' },
  ] })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Service' } })
  const teamA = await prisma.team.create({ data: { projectId: project.id, name: 'Customer service' } })
  const teamB = await prisma.team.create({ data: { projectId: project.id, name: 'Sales' } })
  await prisma.teamMember.createMany({ data: [
    { teamId: teamA.id, userId: me.id },
    { teamId: teamA.id, userId: mate.id },
    { teamId: teamA.id, userId: gone.id },
    { teamId: teamB.id, userId: outsider.id },
  ] })
  for (const [userId, teamId] of [[me.id, teamA.id], [mate.id, teamA.id], [gone.id, teamA.id], [outsider.id, teamB.id]]) {
    fixturePersonTeams.set(userId!, teamId!)
  }
  const endpoint = (teamId: string, provider: 'email' | 'whatsapp', label: string) =>
    prisma.commsEndpoint.create({ data: {
      organizationId: org.id, teamId, provider, label,
      externalAccountId: `${label}-${suffix}`, address: `${label}@example.test`,
    } })
  const emailA = await endpoint(teamA.id, 'email', 'help')
  const chatA = await endpoint(teamA.id, 'whatsapp', 'chat')
  const emailB = await endpoint(teamB.id, 'email', 'sales')
  let streamNumber = 0
  const conversation = async (input: {
    endpoints: string[]
    state: CommsConversationState
    assignedUserId?: string
    oldestNeedsReplyAt?: Date
    customer?: string
    createdAt?: Date
    resolutionOutcome?: string
  }) => {
    const created = await prisma.commsConversation.create({ data: {
      organizationId: org.id,
      topic: 'Question',
      state: input.state,
      assignedUserId: input.assignedUserId ?? null,
      oldestNeedsReplyAt: input.oldestNeedsReplyAt ?? null,
      resolutionOutcome: input.resolutionOutcome ?? null,
      createdAt: input.createdAt ?? BASE_CREATED_AT,
    } })
    for (const endpointId of input.endpoints) {
      streamNumber += 1
      await prisma.commsStream.create({ data: {
        endpointId,
        externalStreamId: `stream-${streamNumber}-${suffix}`,
        customerAddress: input.customer ?? `customer-${streamNumber}@example.test`,
        conversations: { create: { conversationId: created.id } },
      } })
    }
    return created.id
  }
  const hours = (count: number) => new Date(Date.UTC(2026, 8, 27, 12 - count))
  const ids = {
    mineOldest: await conversation({
      endpoints: [emailA.id], state: 'needs_reply', assignedUserId: me.id,
      oldestNeedsReplyAt: hours(3), customer: '  Customer.One@Example.TEST ',
    }),
    mateWaiting: await conversation({
      endpoints: [emailA.id], state: 'waiting_on_customer', assignedUserId: mate.id,
    }),
    snoozed: await conversation({ endpoints: [chatA.id], state: 'snoozed' }),
    routing: await conversation({
      endpoints: [chatA.id], state: 'needs_routing', oldestNeedsReplyAt: hours(5),
    }),
    mineRecent: await conversation({
      endpoints: [chatA.id], state: 'needs_reply', assignedUserId: me.id, oldestNeedsReplyAt: hours(1),
    }),
    resolved: await conversation({ endpoints: [emailA.id], state: 'resolved', assignedUserId: me.id }),
    inactive: await conversation({ endpoints: [emailA.id], state: 'closed_inactivity' }),
    hidden: await conversation({ endpoints: [emailB.id], state: 'needs_reply' }),
    mixed: await conversation({ endpoints: [emailA.id, emailB.id], state: 'needs_reply' }),
  }
  return {
    prisma, org, me, mate, gone, outsider, teamA, teamB, emailA, chatA, emailB, ids, conversation,
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.user.deleteMany({ where: { id: { in: [me.id, mate.id, gone.id, outsider.id] } } })
    },
  }
}

// The team each fixture person stands in — their one team — so an actor built
// from a person selects it (docs/standards/team-model.md).
const fixturePersonTeams = new Map<string, string>()

export const overviewActor = (organizationId: string, userId: string): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId, roles: ['member'] },
  tenant: { organizationId, teamId: fixturePersonTeams.get(userId) as never },
  actionContext: { requestId: randomUUID() },
})

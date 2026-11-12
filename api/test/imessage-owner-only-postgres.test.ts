import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { canAccessAttachment } from '@nessie/dashboard'
import { commsConversationAudience } from '@nessie/team-admin'

import { clientsConversationTools } from '../src/mcp/tools/clients-conversations.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { countCommsAccountAttention } from '../src/services/comms/account-attention.js'
import { enqueueConversationSuggestionReviews } from '../src/services/comms/crm-message-suggestions.js'
import { loadCommsConversationAccess, visibleCommsEndpointIds } from '../src/services/comms/access.js'
import { listClientsChannels } from '../src/services/comms/channels.js'
import { commsConversationWhere, resolveCommsConversationScope } from '../src/services/comms/conversation-query.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

/**
 * iMessage's owner-only Clients channel (docs/standards/imessage.md): the
 * owner lists, reads, counts and searches it; a teammate, an organisation
 * admin and the owner's own paired agent (an MCP client acting for them) see
 * none of it, while the team's shared channel stays visible to all of them.
 */
const actorOf = (organizationId: string, teamId: string, userId: string, role: 'member' | 'admin',
  agentCredentialId?: string): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId, roles: [role] },
  tenant: { organizationId, teamId: teamId as never },
  actionContext: { requestId: randomUUID(), ...(agentCredentialId ? { agentCredentialId } : {}) },
} as AuthorizedActionContext)

const mcpGet = (prisma: PrismaClient, actor: AuthorizedActionContext, conversationId: string) =>
  clientsConversationTools().find((tool) => tool.name === 'nessie_clients_conversation_get')!.run(
    { actorContext: actor, prisma, scopes: ['clients_read'] } as unknown as McpToolContext, { conversationId })

const createWorld = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const user = (name: string) => prisma.user.create({ data: { email: `imessage-${name}-${suffix}@example.test`, displayName: name } })
  const [owner, mate, admin] = await Promise.all([user('Owner'), user('Mate'), user('Admin')])
  const org = await prisma.organization.create({ data: { name: `iMessage ${suffix}` } })
  await prisma.organizationMember.createMany({ data: [
    { organizationId: org.id, userId: owner.id, role: 'member' },
    { organizationId: org.id, userId: mate.id, role: 'member' },
    { organizationId: org.id, userId: admin.id, role: 'admin' },
  ] })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Work' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Everyone' } })
  await prisma.teamMember.createMany({
    data: [owner, mate, admin].map((person) => ({ teamId: team.id, userId: person.id })),
  })
  const endpoint = (provider: 'email' | 'imessage', ownerUserId: string | null) => prisma.commsEndpoint.create({ data: {
    organizationId: org.id, teamId: team.id, provider, label: `${provider}-${suffix}`, status: 'active',
    externalAccountId: `${provider}-${suffix}`, address: provider === 'email' ? `help-${suffix}@example.test` : '+447700900500',
    ownerUserId, ...(ownerUserId ? { grants: { create: { userId: ownerUserId, role: 'manager', grantedByUserId: ownerUserId } } } : {}),
  } })
  const shared = await endpoint('email', null)
  const own = await endpoint('imessage', owner.id)
  const conversation = async (endpointId: string, customer: string) => {
    const stream = await prisma.commsStream.create({ data: {
      endpointId, externalStreamId: customer, customerAddress: customer,
      conversations: { create: { conversation: { create: {
        organizationId: org.id, topic: customer, state: 'needs_reply', assignedUserId: owner.id,
        oldestNeedsReplyAt: new Date(), latestMessageAt: new Date(),
      } } } },
    }, include: { conversations: true } })
    const conversationId = stream.conversations[0]!.conversationId
    await prisma.commsMessage.create({ data: {
      streamId: stream.id, conversationId, kind: 'inbound', body: 'Hello', occurredAt: new Date(),
      providerMessageId: randomUUID(),
    } })
    return conversationId
  }
  const sharedConversation = await conversation(shared.id, `customer-${suffix}@example.test`)
  const privateConversation = await conversation(own.id, '+447700900123')
  const cleanup = async () => {
    await prisma.commsConversation.deleteMany({ where: { organizationId: org.id } })
    await prisma.commsEndpoint.deleteMany({ where: { organizationId: org.id } })
    await prisma.teamMember.deleteMany({ where: { teamId: team.id } })
    await prisma.team.delete({ where: { id: team.id } })
    await prisma.project.delete({ where: { id: project.id } })
    await prisma.organizationMember.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, mate.id, admin.id] } } })
  }
  return { org, team, owner, mate, admin, shared, own, sharedConversation, privateConversation, cleanup }
}

databaseTest('only its owner lists, reads, counts and searches an owner-only iMessage channel', async () => {
  const prisma = new PrismaClient()
  const world = await createWorld(prisma)
  try {
    const privateMessage = await prisma.commsMessage.findFirstOrThrow({
      where: { conversationId: world.privateConversation }, select: { id: true } })
    const viewers = [
      { name: 'owner', actor: actorOf(world.org.id, world.team.id, world.owner.id, 'member'), sees: true },
      { name: 'teammate', actor: actorOf(world.org.id, world.team.id, world.mate.id, 'member'), sees: false },
      { name: 'organisation admin', actor: actorOf(world.org.id, world.team.id, world.admin.id, 'admin'), sees: false },
      { name: 'the owner’s paired agent', sees: false,
        actor: actorOf(world.org.id, world.team.id, world.owner.id, 'member', 'paired-credential') },
    ]
    for (const viewer of viewers) {
      const endpoints = await visibleCommsEndpointIds(prisma, viewer.actor)
      assert.ok(endpoints.includes(world.shared.id), `${viewer.name} sees the shared channel`)
      assert.equal(endpoints.includes(world.own.id), viewer.sees, `${viewer.name} listing the iMessage channel`)

      const channels = (await listClientsChannels(prisma, viewer.actor)).channels.map((channel) => channel.id)
      assert.equal(channels.includes(world.own.id), viewer.sees, `${viewer.name} channel list`)

      const scope = await resolveCommsConversationScope(prisma, viewer.actor)
      assert.ok(scope)
      const listed = await prisma.commsConversation.findMany({
        where: commsConversationWhere(scope, {}), select: { id: true },
      })
      assert.equal(listed.some((row) => row.id === world.privateConversation), viewer.sees, `${viewer.name} inbox`)
      assert.ok(listed.some((row) => row.id === world.sharedConversation), `${viewer.name} still sees the shared inbox`)
      const found = await prisma.commsConversation.count({ where: commsConversationWhere(scope, { search: '+447700900123' }) })
      assert.equal(found, viewer.sees ? 1 : 0, `${viewer.name} search`)

      const read = await loadCommsConversationAccess(prisma, viewer.actor, world.privateConversation)
      assert.equal(read !== null, viewer.sees, `${viewer.name} reading the conversation`)

      const attention = await countCommsAccountAttention(prisma, viewer.actor)
      assert.equal(attention.some((row) => row.endpointId === world.own.id), viewer.sees, `${viewer.name} unread count`)

      const tool = await mcpGet(prisma, viewer.actor, world.privateConversation) as { code?: string }
      assert.equal(tool.code === 'NOT_FOUND', !viewer.sees, `${viewer.name} through the MCP conversation tool`)

      const userId = viewer.actor.actor.actorId
      const file = await canAccessAttachment(prisma, { id: randomUUID(), organizationId: world.org.id,
        commsMessageId: privateMessage.id, uploaderId: null } as never,
      { organizationId: world.org.id, teamId: world.team.id, userId })
      assert.equal(file, userId === world.owner.id, `${viewer.name} opening a file on the owner's channel`)
    }

    // Nobody's view of it reaches a CRM model, and its changes are announced to its owner alone.
    const owner = viewers[0]!.actor
    assert.equal(await enqueueConversationSuggestionReviews(prisma, owner, {} as never, {} as never,
      world.privateConversation, world.team.id), 'done')
    const messages = await prisma.commsMessage.findMany({ where: { conversationId: world.privateConversation },
      select: { id: true } })
    assert.equal(await prisma.queueJob.count({ where: { OR: messages.map((message) => ({
      idempotencyKey: { contains: message.id } })) } }), 0, 'no CRM suggestion review is queued')
    assert.deepEqual(await commsConversationAudience(prisma, { organizationId: world.org.id, teamId: world.team.id,
      conversationId: world.privateConversation }), { kind: 'user', organizationId: world.org.id, userId: world.owner.id })
    assert.deepEqual(await commsConversationAudience(prisma, { organizationId: world.org.id, teamId: world.team.id,
      conversationId: world.sharedConversation }), { kind: 'team', organizationId: world.org.id, teamId: world.team.id })
  } finally {
    await world.cleanup()
    await prisma.$disconnect()
  }
})

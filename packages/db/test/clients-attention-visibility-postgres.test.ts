import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { visibleUserAlertWhere } from '../src/user-alerts.js'

/*
 * docs/plans/2026-09-28-comms/meta-channel-agents.md §7: a `clients_attention`
 * row surfaces while its recipient still holds a grant on the channel, the
 * channel is not disconnected, and the cause still stands. Fixing the cause is
 * the whole of making it go away — nothing deletes the row.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Fixture = {
  prisma: PrismaClient
  organizationId: string
  managerId: string
  endpointId: string
  count: (userId?: string) => Promise<number>
}

const withClientsChannel = async (run: (fixture: Fixture) => Promise<void>): Promise<void> => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `Klienti ${suffix}` } })
  const manager = await prisma.user.create({
    data: { displayName: 'Zoë Nováková', email: `clients-visibility-${suffix}@example.test` },
  })
  try {
    await prisma.organizationMember.create({
      data: { organizationId: organization.id, userId: manager.id, role: 'member' },
    })
    const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Podpora' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Podpora' } })
    const endpoint = await prisma.commsEndpoint.create({ data: {
      organizationId: organization.id, teamId: team.id, provider: 'facebook',
      externalAccountId: `page-${suffix}`, label: 'Knihkupectví Přístav', address: 'facebook.com/pristav',
      status: 'active', syncHealthCode: 'provider_needs_reauthorization', healthRevision: 1,
      grants: { create: { userId: manager.id, role: 'manager', grantedByUserId: manager.id } },
    } })
    await run({
      prisma,
      organizationId: organization.id,
      managerId: manager.id,
      endpointId: endpoint.id,
      count: (userId = manager.id) => prisma.userAlert.count({
        where: visibleUserAlertWhere({ organizationId: organization.id, userId }),
      }),
    })
  } finally {
    await prisma.commsConversation.deleteMany({ where: { organizationId: organization.id } })
    await prisma.commsEndpoint.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: manager.id } })
    await prisma.$disconnect()
  }
}

const channelAlert = (fixture: Fixture) => fixture.prisma.userAlert.create({ data: {
  organizationId: fixture.organizationId,
  userId: fixture.managerId,
  kind: 'clients_attention',
  commsEndpointId: fixture.endpointId,
  eventKey: `clients-attention:endpoint:${fixture.endpointId}:1`,
  metadata: { reason: 'channel_needs_reconnecting' },
} })

/** A conversation on the channel, paused for `pausedReason`, and its alert. */
const conversationAlert = async (
  fixture: Fixture,
  reason: 'agent_needs_help' | 'auto_replies_paused',
  pausedReason: string,
) => {
  const { prisma, organizationId, managerId, endpointId } = fixture
  const stream = await prisma.commsStream.create({ data: {
    endpointId, externalStreamId: `psid-${randomUUID()}`, customerAddress: `psid-${randomUUID()}`,
    customerDisplayName: 'さくら 田中',
  } })
  const conversation = await prisma.commsConversation.create({ data: {
    organizationId, topic: 'Où est ma commande ?', revision: 4,
    automationPausedAt: new Date(), automationPausedReason: pausedReason,
    streams: { create: { streamId: stream.id } },
  } })
  await prisma.userAlert.create({ data: {
    organizationId, userId: managerId, kind: 'clients_attention',
    commsEndpointId: endpointId, commsConversationId: conversation.id,
    eventKey: `clients-attention:conversation:${conversation.id}:4`,
    metadata: { reason },
  } })
  return conversation
}

runDatabaseTest('a reconnect alert surfaces while the channel needs reconnecting, and goes when it is reconnected', async () => {
  await withClientsChannel(async (fixture) => {
    const { prisma, endpointId } = fixture
    await channelAlert(fixture)
    assert.equal(await fixture.count(), 1)

    await prisma.commsEndpoint.update({
      where: { id: endpointId }, data: { syncHealthCode: 'healthy', healthRevision: 2 },
    })
    assert.equal(await fixture.count(), 0, 'reconnecting removes the attention without a delete')

    await prisma.commsEndpoint.update({
      where: { id: endpointId }, data: { syncHealthCode: 'provider_needs_reauthorization', healthRevision: 3 },
    })
    assert.equal(await fixture.count(), 1)
  })
})

runDatabaseTest('a Clients alert surfaces only while its recipient holds a grant on a connected channel', async () => {
  await withClientsChannel(async (fixture) => {
    const { prisma, organizationId, managerId, endpointId } = fixture
    await channelAlert(fixture)
    const conversation = await conversationAlert(fixture, 'agent_needs_help', 'agent')
    assert.equal(await fixture.count(), 2)

    // Another active member of the organisation, without a grant, sees none of it.
    const colleague = await prisma.user.create({
      data: { displayName: 'Олег', email: `clients-colleague-${randomUUID()}@example.test` },
    })
    try {
      await prisma.organizationMember.create({ data: { organizationId, userId: colleague.id } })
      await prisma.userAlert.create({ data: {
        organizationId, userId: colleague.id, kind: 'clients_attention', commsEndpointId: endpointId,
        eventKey: `clients-attention:endpoint:${endpointId}:1`, metadata: { reason: 'channel_needs_reconnecting' },
      } })
      assert.equal(await fixture.count(colleague.id), 0)
    } finally {
      await prisma.user.delete({ where: { id: colleague.id } })
    }

    // The recipient's grant is removed: both go.
    const grant = await prisma.commsEndpointGrant.findFirstOrThrow({ where: { endpointId, userId: managerId } })
    await prisma.commsEndpointGrant.delete({ where: { id: grant.id } })
    assert.equal(await fixture.count(), 0)
    await prisma.commsEndpointGrant.create({
      data: { endpointId, userId: managerId, role: 'responder', grantedByUserId: managerId },
    })
    assert.equal(await fixture.count(), 2, 'any grant keeps the doorway')

    // The channel is disconnected: both go.
    await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { status: 'disconnected' } })
    assert.equal(await fixture.count(), 0)
    await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { status: 'active' } })
    assert.equal(await fixture.count(), 2)

    // A deleted conversation takes its row with it.
    await prisma.commsConversation.delete({ where: { id: conversation.id } })
    assert.equal(await prisma.userAlert.count({ where: { commsConversationId: conversation.id } }), 0)
    assert.equal(await fixture.count(), 1)
  })
})

runDatabaseTest('a conversation alert goes when somebody takes it over or resumes automatic replies', async () => {
  await withClientsChannel(async (fixture) => {
    const { prisma, managerId } = fixture
    // The channel itself is healthy: only the conversations need anyone.
    await prisma.commsEndpoint.update({ where: { id: fixture.endpointId }, data: { syncHealthCode: 'healthy' } })

    const help = await conversationAlert(fixture, 'agent_needs_help', 'agent')
    const limit = await conversationAlert(fixture, 'auto_replies_paused', 'limit')
    const authority = await conversationAlert(fixture, 'auto_replies_paused', 'authority')
    assert.equal(await fixture.count(), 3)

    // Claimed: somebody is assigned, even before the pause's reason changes.
    await prisma.commsConversation.update({ where: { id: help.id }, data: { assignedUserId: managerId } })
    assert.equal(await fixture.count(), 2)

    // Resumed: the pause is cleared.
    await prisma.commsConversation.update({
      where: { id: limit.id },
      data: { automationPausedAt: null, automationPausedReason: null },
    })
    assert.equal(await fixture.count(), 1)

    // Paused again, but for another reason than the one the alert names.
    await prisma.commsConversation.update({
      where: { id: authority.id }, data: { automationPausedReason: 'agent' },
    })
    assert.equal(await fixture.count(), 0)
  })
})

runDatabaseTest('a website chat\'s CRM identity alert surfaces while the problem stands, and goes on a take-over', async () => {
  await withClientsChannel(async (fixture) => {
    const { prisma, organizationId, managerId } = fixture
    const project = await prisma.project.findFirstOrThrow({ where: { organizationId } })
    const team = await prisma.team.findFirstOrThrow({ where: { projectId: project.id } })
    const key = `wc_${randomUUID()}`
    const web = await prisma.commsEndpoint.create({ data: {
      organizationId, teamId: team.id, provider: 'web', externalAccountId: key, label: 'pristav.cz',
      address: 'pristav.cz', status: 'active',
      grants: { create: { userId: managerId, role: 'manager', grantedByUserId: managerId } },
    } })
    await prisma.commsWebsiteChatWidget.create({ data: {
      endpointId: web.id, organizationId, teamId: team.id, key, appearance: {}, intake: {}, limits: {},
      crmIdentityUserId: managerId, crmIdentityProblem: 'identity_lost', crmIdentityProblemAt: new Date(),
      crmIdentityHealthRevision: 1,
    } })
    // The Facebook channel next to it is healthy: only the website chat needs anyone.
    await prisma.commsEndpoint.update({ where: { id: fixture.endpointId }, data: { syncHealthCode: 'healthy' } })
    await prisma.userAlert.create({ data: {
      organizationId, userId: managerId, kind: 'clients_attention', commsEndpointId: web.id,
      eventKey: `clients-attention:website-chat-crm:${web.id}:1`, metadata: { reason: 'crm_identity_lost' },
    } })
    // Only an owner or admin can take the CRM identity over: a manager who is neither keeps no doorway.
    assert.equal(await fixture.count(), 0)
    await prisma.organizationMember.updateMany({ where: { organizationId, userId: managerId }, data: { role: 'admin' } })
    assert.equal(await fixture.count(), 1)

    // A manager took the CRM identity over: the problem is cleared, and the row stops surfacing.
    await prisma.commsWebsiteChatWidget.update({
      where: { endpointId: web.id }, data: { crmIdentityProblem: null, crmIdentityProblemAt: null },
    })
    assert.equal(await fixture.count(), 0, 'the take-over removes the attention without a delete')

    // Another reason's row on the same channel never borrows this one's cause.
    await prisma.commsWebsiteChatWidget.update({
      where: { endpointId: web.id },
      data: { crmIdentityProblem: 'identity_refused', crmIdentityProblemAt: new Date(), crmIdentityHealthRevision: 2 },
    })
    await prisma.userAlert.create({ data: {
      organizationId, userId: managerId, kind: 'clients_attention', commsEndpointId: web.id,
      eventKey: `clients-attention:endpoint:${web.id}:9`, metadata: { reason: 'channel_needs_reconnecting' },
    } })
    assert.equal(await fixture.count(), 1, 'only the CRM identity alert surfaces for its problem')
  })
})

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { UserAlertRecordSchema } from '@nessie/schemas'

import { listUserAlerts } from '../src/services/alerts.js'
import { withMetaFixture, type MetaFixture } from './comms-meta-fixture.js'

/*
 * docs/plans/2026-09-28-comms/meta-channel-agents.md §7: the bell reads a
 * `clients_attention` row with its channel, its conversation and what
 * happened — the provider, the channel's label, the customer's and the agent's
 * names — read when the bell is, for a whole page at once.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const conversationOn = async (
  fixture: MetaFixture,
  input: { customerDisplayName: string | null; pausedReason: string },
) => {
  const { prisma, organizationId, facebookEndpointId } = fixture
  const stream = await prisma.commsStream.create({ data: {
    endpointId: facebookEndpointId, externalStreamId: `psid-${randomUUID()}`,
    customerAddress: `psid-${randomUUID()}`, customerDisplayName: input.customerDisplayName,
  } })
  return prisma.commsConversation.create({ data: {
    organizationId, topic: '¿Dónde está mi pedido?', revision: 2,
    automationPausedAt: new Date(), automationPausedReason: input.pausedReason,
    streams: { create: { streamId: stream.id } },
  } })
}

const conversationAlert = (
  fixture: MetaFixture,
  input: { conversationId: string; reason: 'agent_needs_help' | 'auto_replies_paused'; agentId?: string },
) => fixture.prisma.userAlert.create({ data: {
  organizationId: fixture.organizationId,
  userId: fixture.memberId,
  kind: 'clients_attention',
  commsEndpointId: fixture.facebookEndpointId,
  commsConversationId: input.conversationId,
  actorAgentId: input.agentId ?? null,
  eventKey: `clients-attention:conversation:${input.conversationId}:2`,
  metadata: { reason: input.reason },
} })

runDatabaseTest('the bell reads each Clients reason with its channel, customer and agent', async () => {
  await withMetaFixture(async (fixture) => {
    const { prisma, organizationId, memberId, facebookEndpointId, instagramEndpointId } = fixture
    await prisma.commsEndpoint.update({
      where: { id: instagramEndpointId },
      data: { syncHealthCode: 'provider_needs_reauthorization', healthRevision: 1 },
    })
    const reconnect = await prisma.userAlert.create({ data: {
      organizationId, userId: memberId, kind: 'clients_attention', commsEndpointId: instagramEndpointId,
      eventKey: `clients-attention:endpoint:${instagramEndpointId}:1`,
      metadata: { reason: 'channel_needs_reconnecting' },
    } })
    const agent = await prisma.agent.create({ data: { organizationId, name: 'Jūno' } })
    const named = await conversationOn(fixture, { customerDisplayName: 'Jiří Dvořák', pausedReason: 'agent' })
    const help = await conversationAlert(fixture, {
      conversationId: named.id, reason: 'agent_needs_help', agentId: agent.id,
    })
    const unnamed = await conversationOn(fixture, { customerDisplayName: null, pausedReason: 'limit' })
    const paused = await conversationAlert(fixture, { conversationId: unnamed.id, reason: 'auto_replies_paused' })

    // Read when the bell is: a channel renamed after the alert reads by its new name.
    await prisma.commsEndpoint.update({ where: { id: instagramEndpointId }, data: { label: 'Knihkupectví Přístav IG' } })

    const page = await listUserAlerts(prisma, { organizationId, userId: memberId })
    const byId = new Map(page.data.map((record) => [record.id, record]))
    assert.equal(page.data.length, 3)

    const reconnectRecord = byId.get(reconnect.id)
    assert.equal(reconnectRecord?.commsEndpointId, instagramEndpointId)
    assert.equal(reconnectRecord?.commsConversationId, null)
    assert.deepEqual(reconnectRecord?.clientsAttention, {
      reason: 'channel_needs_reconnecting', provider: 'instagram',
      channelLabel: 'Knihkupectví Přístav IG', customerLabel: null, agentName: null,
    })

    const helpRecord = byId.get(help.id)
    assert.equal(helpRecord?.commsEndpointId, facebookEndpointId)
    assert.equal(helpRecord?.commsConversationId, named.id)
    assert.deepEqual(helpRecord?.clientsAttention, {
      reason: 'agent_needs_help', provider: 'facebook',
      channelLabel: 'Harbour Books', customerLabel: 'Jiří Dvořák', agentName: 'Jūno',
    })
    assert.equal(helpRecord?.metadata, null, 'the reason travels in the summary, never as metadata')

    assert.deepEqual(byId.get(paused.id)?.clientsAttention, {
      reason: 'auto_replies_paused', provider: 'facebook',
      channelLabel: 'Harbour Books', customerLabel: null, agentName: null,
    })

    // What the route parses on the way out.
    for (const record of page.data) assert.doesNotThrow(() => UserAlertRecordSchema.parse(record))
  })
})

runDatabaseTest('the bell reads a website chat whose visitors stopped reaching the CRM by its channel alone', async () => {
  await withMetaFixture(async (fixture) => {
    const { prisma, organizationId, teamId, memberId } = fixture
    // The take-over the alert leads to is an owner's or admin's.
    await prisma.organizationMember.updateMany({ where: { organizationId, userId: memberId }, data: { role: 'admin' } })
    const key = `wc_${randomUUID()}`
    const web = await prisma.commsEndpoint.create({ data: {
      organizationId, teamId, provider: 'web', externalAccountId: key, label: 'harbour-books.example',
      address: 'harbour-books.example', status: 'active',
      grants: { create: { userId: memberId, role: 'manager', grantedByUserId: memberId } },
    } })
    await prisma.commsWebsiteChatWidget.create({ data: {
      endpointId: web.id, organizationId, teamId, key, appearance: {}, intake: {}, limits: {},
      crmIdentityUserId: memberId, crmIdentityProblem: 'identity_lost', crmIdentityProblemAt: new Date(),
      crmIdentityHealthRevision: 1,
    } })
    const alert = await prisma.userAlert.create({ data: {
      organizationId, userId: memberId, kind: 'clients_attention', commsEndpointId: web.id,
      eventKey: `clients-attention:website-chat-crm:${web.id}:1`, metadata: { reason: 'crm_identity_lost' },
    } })
    const page = await listUserAlerts(prisma, { organizationId, userId: memberId })
    const record = page.data.find((row) => row.id === alert.id)
    assert.deepEqual(record?.clientsAttention, {
      reason: 'crm_identity_lost', provider: 'web', channelLabel: 'harbour-books.example',
      customerLabel: null, agentName: null,
    })
    assert.equal(record?.commsConversationId, null)
    assert.doesNotThrow(() => UserAlertRecordSchema.parse(record))
  })
})

runDatabaseTest('a Clients row whose reason cannot be read has no summary, and other kinds are unchanged', async () => {
  await withMetaFixture(async (fixture) => {
    const { prisma, organizationId, memberId, facebookEndpointId } = fixture
    await prisma.commsEndpoint.update({
      where: { id: facebookEndpointId },
      data: { syncHealthCode: 'provider_needs_reauthorization', healthRevision: 1 },
    })
    const unreadable = await prisma.userAlert.create({ data: {
      organizationId, userId: memberId, kind: 'clients_attention', commsEndpointId: facebookEndpointId,
      eventKey: `clients-attention:endpoint:${facebookEndpointId}:1`, metadata: { reason: 'a_reason_from_later' },
    } })
    const invitation = await prisma.userAlert.create({ data: {
      organizationId, userId: memberId, kind: 'team_invitation', eventKey: `team-invite:${randomUUID()}`,
      metadata: {
        inviteId: `invite-${randomUUID()}`, organizationId: `uoa-org-${randomUUID()}`,
        teamId: `uoa-team-${randomUUID()}`, teamName: 'Équipe Nord',
      },
    } })

    const page = await listUserAlerts(prisma, { organizationId, userId: memberId })
    const byId = new Map(page.data.map((record) => [record.id, record]))
    const unreadableRecord = byId.get(unreadable.id)
    assert.equal(unreadableRecord?.clientsAttention, null)
    assert.equal(unreadableRecord?.commsEndpointId, facebookEndpointId)

    const invitationRecord = byId.get(invitation.id)
    assert.ok(invitationRecord)
    for (const field of ['commsEndpointId', 'commsConversationId', 'clientsAttention']) {
      assert.equal(field in invitationRecord, false, `a team invitation gained ${field}`)
    }
    assert.equal(invitationRecord.metadata?.teamName, 'Équipe Nord')
    for (const record of page.data) assert.doesNotThrow(() => UserAlertRecordSchema.parse(record))
  })
})

runDatabaseTest('a page of Clients alerts is read without a query per row', async () => {
  await withMetaFixture(async (fixture) => {
    const { organizationId, memberId } = fixture
    const counted = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
    let queries = 0
    const barrierSql = 'SELECT 1 /* clients_alert_query_barrier */'
    let barrierDone: (() => void) | undefined
    counted.$on('query', (event) => {
      if (event.query === barrierSql) barrierDone?.()
      else queries += 1
    })
    const readMeasured = async () => {
      queries = 0
      const page = await listUserAlerts(counted, { organizationId, userId: memberId })
      // Results can overtake their query logs. The marker's own log event
      // drains the ordered event stream before this measurement is captured.
      const drained = new Promise<void>((resolve) => { barrierDone = resolve })
      await counted.$queryRawUnsafe(barrierSql)
      await drained
      barrierDone = undefined
      return { page, count: queries }
    }
    try {
      const agent = await fixture.prisma.agent.create({ data: { organizationId, name: 'Jūno' } })
      const addAlert = async (index: number) => {
        const conversation = await conversationOn(fixture, {
          customerDisplayName: `Zákazník č. ${index}`, pausedReason: 'agent',
        })
        await conversationAlert(fixture, { conversationId: conversation.id, reason: 'agent_needs_help', agentId: agent.id })
      }
      await addAlert(1)
      const { page: one, count: forOne } = await readMeasured()

      for (let index = 2; index <= 6; index += 1) await addAlert(index)
      const { page: six, count: forSix } = await readMeasured()
      assert.equal(one.data.length, 1)
      assert.equal(six.data.length, 6)
      assert.deepEqual(
        six.data.map((record) => record.clientsAttention?.customerLabel).sort(),
        ['Zákazník č. 1', 'Zákazník č. 2', 'Zákazník č. 3', 'Zákazník č. 4', 'Zákazník č. 5', 'Zákazník č. 6'],
      )
      assert.equal(forSix, forOne, `one row took ${forOne} queries, six took ${forSix}`)
    } finally {
      await counted.$disconnect()
    }
  })
})

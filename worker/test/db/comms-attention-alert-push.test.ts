import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { PushPayload, PushTarget } from '@nessie/push'
import { AT_REST_SECRET_PURPOSE, encryptWithKeyRing } from '@nessie/runtime'
import { claimCommsEndpointHealth } from '@nessie/team-admin'
import type { CommsAttentionAlertJobPayload } from '@nessie/schemas'

import { handleCommsAttentionAlert } from '../../src/control/comms-attention-alerts.js'
import type { PushSenders } from '../../src/control/push-delivery-core.js'
import { withWorkerMetaChannel } from './comms-meta-fixture.js'

/*
 * A Clients alert rings like every health alert: a generic line, the cause
 * behind the link, once per device however often the job is delivered. What
 * reaches a lock screen names no channel, customer or agent and carries none
 * of an agent's words.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const KEY_RING = {
  activeVersion: 'ci-test',
  keys: { 'ci-test': 'clients-attention-push-test-root' },
} as const

/** The real database, with the deployment's APNs credential read from a double. */
const withApnsCredential = (prisma: PrismaClient): PrismaClient => {
  const secret = encryptWithKeyRing(KEY_RING, AT_REST_SECRET_PURPOSE.pushCredential, '-----P8-----')
  const doubles: Record<string, unknown> = {
    pushCredential: {
      findMany: async () => [{
        provider: 'apns', secretRef: 'secret_push_apns_clients', apnsKeyId: 'KEY123',
        apnsTeamId: 'TEAM123', apnsTopic: 'com.example.nessie', apnsEnvironment: 'production',
      }],
    },
    mcpOAuthSecret: { findUnique: async () => ({ ref: 'secret_push_apns_clients', ...secret }) },
  }
  return new Proxy(prisma, {
    get: (target, property) => {
      if (typeof property === 'string' && property in doubles) return doubles[property]
      const value: unknown = Reflect.get(target, property)
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
    },
  })
}

const recordingSenders = () => {
  const sent: Array<{ target: PushTarget; payload: PushPayload }> = []
  const senders: PushSenders = {
    sendApns: async (_credentials, target, payload) => {
      sent.push({ target, payload })
      return { ok: true, status: 200, deadToken: false }
    },
    sendFcm: async () => ({ ok: false, status: 0, deadToken: false, error: 'no FCM here' }),
  }
  return { sent, senders }
}

runDatabaseTest('a conversation alert rings the monitor once, with nothing of the conversation in it', async () => {
  await withWorkerMetaChannel(async ({ prisma, organizationId, memberId, facebookEndpointId }) => {
    await prisma.deviceToken.create({
      data: { organizationId, userId: memberId, platform: 'ios', token: `apns-${randomUUID()}` },
    })
    const agent = await prisma.agent.create({ data: { organizationId, name: 'Jūno' } })
    const stream = await prisma.commsStream.create({ data: {
      endpointId: facebookEndpointId, externalStreamId: `psid-${randomUUID()}`,
      customerAddress: `psid-${randomUUID()}`, customerDisplayName: 'Jiří Dvořák',
    } })
    const conversation = await prisma.commsConversation.create({ data: {
      organizationId, topic: 'Vrácení peněz', revision: 3,
      automationPausedAt: new Date(), automationPausedReason: 'agent',
      automationPausedDetail: 'Zákazník chce vrátit peníze za objednávku 1182',
      streams: { create: { streamId: stream.id } },
    } })
    const job: CommsAttentionAlertJobPayload = {
      reason: 'agent_needs_help', conversationId: conversation.id, revision: 3, agentId: agent.id,
    }
    const { sent, senders } = recordingSenders()
    const deps = { prisma: withApnsCredential(prisma), encryptionKeyRing: KEY_RING, senders, retryDelayMs: () => 0 }

    await handleCommsAttentionAlert(deps, job)
    assert.equal(sent.length, 1)
    const [{ payload }] = sent as [{ payload: PushPayload }]
    assert.equal(payload.title, 'An agent needs help with a customer')
    assert.equal(payload.body, 'Open it to see what needs doing.')
    assert.equal(payload.data?.url, `/comms/conversations/${conversation.id}`)
    const wire = JSON.stringify(payload)
    for (const private_ of ['Jiří', 'Dvořák', 'Harbour Books', 'Jūno', '1182', 'clients_attention']) {
      assert.equal(wire.includes(private_), false, `the push carries "${private_}"`)
    }

    // A redelivered job rings nothing twice and writes no second row.
    await handleCommsAttentionAlert(deps, job)
    assert.equal(sent.length, 1)
    assert.equal(await prisma.userAlert.count({ where: { organizationId, kind: 'clients_attention' } }), 1)
  })
})

runDatabaseTest('a reconnect alert rings in the recipient\'s own language and opens the channel', async () => {
  await withWorkerMetaChannel(async ({ prisma, organizationId, memberId, facebookEndpointId }) => {
    await prisma.user.update({ where: { id: memberId }, data: { preferences: { language: 'cs' } } })
    await prisma.deviceToken.create({
      data: { organizationId, userId: memberId, platform: 'ios', token: `apns-${randomUUID()}` },
    })
    await claimCommsEndpointHealth(prisma, { endpointId: facebookEndpointId, next: 'provider_needs_reauthorization' })
    const { sent, senders } = recordingSenders()
    const deps = { prisma: withApnsCredential(prisma), encryptionKeyRing: KEY_RING, senders, retryDelayMs: () => 0 }

    await handleCommsAttentionAlert(deps, {
      reason: 'channel_needs_reconnecting', endpointId: facebookEndpointId, healthRevision: 1,
    })
    assert.equal(sent.length, 1)
    const [{ payload }] = sent as [{ payload: PushPayload }]
    assert.equal(payload.title, 'Kanál v sekci Klienti je třeba znovu připojit')
    assert.equal(payload.body, 'Otevřete upozornění a zjistěte, co je potřeba udělat.')
    assert.equal(payload.data?.url, `/comms/accounts/${facebookEndpointId}`)
    assert.equal(JSON.stringify(payload).includes('Harbour Books'), false)

    // Once the cause has passed, a late job writes nothing and rings nobody.
    await claimCommsEndpointHealth(prisma, { endpointId: facebookEndpointId, next: 'healthy' })
    await prisma.userAlert.deleteMany({ where: { organizationId } })
    await handleCommsAttentionAlert(deps, {
      reason: 'channel_needs_reconnecting', endpointId: facebookEndpointId, healthRevision: 1,
    })
    assert.equal(await prisma.userAlert.count({ where: { organizationId } }), 0)
    assert.equal(sent.length, 1)
  })
})

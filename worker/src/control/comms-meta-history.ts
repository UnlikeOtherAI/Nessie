import { randomUUID } from 'node:crypto'

import { MetaGraphError } from '@nessie/comms-meta'
import type { CommsMetaHistoryJobPayload } from '@nessie/schemas'
import {
  claimCommsEndpointHealth,
  importCommsMetaEvents,
  openCommsMetaPageToken,
  teamScope,
} from '@nessie/team-admin'

import type { CommsMetaJobDeps } from './comms-meta-webhook.js'

const SYNC_LEASE_MS = 10 * 60 * 1000
const RECENT_CONVERSATIONS = 20
const MESSAGES_EACH = 20

/**
 * Recent conversations for a newly connected channel, so the Inbox is not
 * empty on day one (docs/plans/2026-09-28-comms/meta-channels.md §8). It holds
 * the endpoint's sync lease, the one an email refresh uses, so two imports
 * never overlap, and it keeps only messages older than the endpoint: the
 * webhook owns everything after. History reopens nothing and wakes nobody.
 */
export const importCommsMetaHistoryJob = async (
  deps: CommsMetaJobDeps,
  payload: CommsMetaHistoryJobPayload,
): Promise<void> => {
  const { client, prisma } = deps
  if (!client) return
  const endpoint = await prisma.commsEndpoint.findUnique({
    where: { id: payload.endpointId },
    include: { metaPageConnection: { select: { id: true, status: true, pageId: true } } },
  })
  const connection = endpoint?.metaPageConnection
  const provider = endpoint?.provider === 'facebook' || endpoint?.provider === 'instagram'
    ? endpoint.provider : null
  if (!endpoint || !provider || endpoint.status === 'disconnected' || connection?.status !== 'active') return
  const claimId = randomUUID()
  const claimedAt = new Date()
  const claim = await prisma.commsEndpoint.updateMany({
    where: {
      id: endpoint.id,
      status: { not: 'disconnected' },
      OR: [{ syncClaimId: null }, { syncLeaseUntil: { lt: claimedAt } }],
    },
    data: {
      syncClaimId: claimId,
      syncLeaseUntil: new Date(claimedAt.getTime() + SYNC_LEASE_MS),
      lastSyncAttemptAt: claimedAt,
    },
  })
  // Another import holds the lease; it finishes the work this job asked for.
  if (claim.count !== 1) return
  const holdsLease = async (): Promise<boolean> => (await prisma.commsEndpoint.updateMany({
    where: { id: endpoint.id, syncClaimId: claimId, syncLeaseUntil: { gt: new Date() } },
    data: { syncLeaseUntil: new Date(Date.now() + SYNC_LEASE_MS) },
  })).count === 1
  try {
    const pageToken = await openCommsMetaPageToken(prisma, { connectionId: connection.id }, {
      encryptionSecret: deps.encryptionKeyRing,
    })
    if (!pageToken) return
    const conversations = await client.listConversations({
      provider,
      pageId: connection.pageId,
      pageToken,
      conversations: RECENT_CONVERSATIONS,
      messagesEach: MESSAGES_EACH,
    })
    for (const conversation of conversations) {
      if (!await holdsLease()) return
      const imported = await importCommsMetaEvents(prisma, {
        endpointId: endpoint.id,
        events: conversation.messages.filter((event) =>
          Date.parse(event.occurredAt) < endpoint.createdAt.getTime()),
        mode: 'history',
        // The conversation list already names its customer: no lookup is made.
        lookupCustomer: async (customerId) =>
          customerId === conversation.customerId ? { name: conversation.customerName } : null,
      })
      if (conversation.messages.length > 0 || imported.stored > 0 || imported.reconciled > 0) {
        await deps.realtimeTransport.publishWs([teamScope(endpoint.organizationId, endpoint.teamId)], {
          event: 'comms.contacts.updated', data: {},
        })
      }
    }
    const now = new Date()
    const finished = await prisma.commsEndpoint.updateMany({
      where: { id: endpoint.id, syncClaimId: claimId },
      data: { lastSyncedAt: now, historyCompleteAt: now },
    })
    if (finished.count === 1) {
      await claimCommsEndpointHealth(prisma, { endpointId: endpoint.id, next: 'healthy' })
    }
  } catch (error) {
    if (!(error instanceof MetaGraphError)) throw error
    await claimCommsEndpointHealth(prisma, {
      endpointId: endpoint.id,
      next: error.code === 'NEEDS_REAUTHORIZATION'
        ? 'provider_needs_reauthorization' : 'temporarily_unavailable',
    })
  } finally {
    await prisma.commsEndpoint.updateMany({
      where: { id: endpoint.id, syncClaimId: claimId },
      data: { syncClaimId: null, syncLeaseUntil: null },
    })
  }
}

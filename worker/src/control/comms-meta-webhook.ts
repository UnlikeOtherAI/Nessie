import type { PrismaClient } from '@prisma/client'
import {
  MetaGraphError,
  normalizeMetaCommentWebhook,
  normalizeMetaWebhook,
  type MetaGraphClient,
  type MetaInboundEvent,
} from '@nessie/comms-meta'
import type { EncryptionKeyRingInput, FileService } from '@nessie/runtime'
import type { CommsMetaWebhookJobPayload } from '@nessie/schemas'
import {
  claimCommsEndpointHealth,
  importCommsMetaEvents,
  openCommsMetaPageToken,
  settleCommsCustomerPicture,
} from '@nessie/team-admin'

import { queueClientsReplyRun } from './clients-reply-run.js'
import { importCommsMetaCommentEvents } from './comms-meta-comments.js'

/** What every Clients Meta job needs; `client` is null when Meta is not configured. */
export type CommsMetaJobDeps = {
  prisma: PrismaClient
  encryptionKeyRing: EncryptionKeyRingInput
  client: MetaGraphClient | null
  /** Stores a customer's profile picture; the one FileService. */
  fileService: Pick<FileService, 'store' | 'delete'>
}

const parseBody = (rawBody: string): unknown => {
  try {
    return JSON.parse(rawBody) as unknown
  } catch {
    return null
  }
}

/**
 * One signature-verified webhook delivery. A body that does not parse, or an
 * account nobody connected, is dropped rather than thrown: a poison job must
 * not retry forever. A database failure throws, so the queue retries it.
 */
export const processCommsMetaWebhookJob = async (
  deps: CommsMetaJobDeps,
  payload: CommsMetaWebhookJobPayload,
): Promise<void> => {
  const { client, prisma } = deps
  if (!client) return
  const body = parseBody(payload.rawBody)
  const events = normalizeMetaWebhook(body)
  const groups = new Map<string, MetaInboundEvent[]>()
  for (const event of events) {
    const key = `${event.provider}:${event.accountId}`
    groups.set(key, [...(groups.get(key) ?? []), event])
  }
  for (const group of groups.values()) {
    const { provider, accountId } = group[0]!
    // One live endpoint per account per deployment: the single-owner index.
    const endpoint = await prisma.commsEndpoint.findFirst({
      where: {
        provider,
        externalAccountId: accountId,
        status: { not: 'disconnected' },
        metaPageConnection: { status: 'active' },
      },
      select: { id: true, metaPageConnectionId: true },
    })
    if (!endpoint?.metaPageConnectionId) continue
    const connectionId = endpoint.metaPageConnectionId
    let pageToken: string | null | undefined
    let refused = false
    await importCommsMetaEvents(prisma, {
      endpointId: endpoint.id,
      events: group,
      mode: 'live',
      // In the transaction that stored the customer's message: the message and
      // its wake commit together (docs/plans/2026-09-28-comms/meta-channel-agents.md §6).
      onEligibleInbound: async (tx, arrival) => {
        await queueClientsReplyRun(tx, arrival)
      },
      lookupCustomer: async (customerId) => {
        pageToken ??= await openCommsMetaPageToken(prisma, { connectionId }, {
          encryptionSecret: deps.encryptionKeyRing,
        })
        if (!pageToken) return null
        try {
          const profile = await client.customerProfile({ provider, customerId, pageToken })
          return { name: profile.displayName, pictureUrl: profile.pictureUrl }
        } catch (error) {
          // The message is still stored; the name stays empty.
          if (error instanceof MetaGraphError && error.code === 'NEEDS_REAUTHORIZATION') refused = true
          return null
        }
      },
      // After the message has committed: a picture that cannot be fetched or
      // stored leaves the generated face, and the next lookup tries again.
      onCustomerPicture: async (claim) => {
        try {
          await settleCommsCustomerPicture(prisma, {
            files: deps.fileService,
            download: (url) => client.customerPicture({ url }),
          }, claim)
        } catch (error) {
          console.warn('[comms-meta] customer picture not stored:', error instanceof Error ? error.name : 'error')
        }
      },
    })
    if (refused) {
      await claimCommsEndpointHealth(prisma, {
        endpointId: endpoint.id, next: 'provider_needs_reauthorization',
      })
    }
  }
  // The same delivery's public comments: a Page's `feed`, an Instagram
  // account's `comments` (docs/plans/2026-09-28-comms/event-triggers.md §8).
  await importCommsMetaCommentEvents(prisma, normalizeMetaCommentWebhook(body))
}

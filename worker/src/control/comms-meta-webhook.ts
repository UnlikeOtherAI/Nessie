import type { PrismaClient } from '@prisma/client'
import {
  MetaGraphError,
  normalizeMetaCommentWebhook,
  normalizeMetaReceiptWebhook,
  normalizeMetaWebhook,
  normalizeWhatsAppWebhook,
  type MetaGraphClient,
  type MetaInboundEvent,
  type MetaProvider,
  type MetaReceiptEvent,
} from '@nessie/comms-meta'
import type { EncryptionKeyRingInput, FileService, PgRealtimeTransport } from '@nessie/runtime'
import type { CommsMetaWebhookJobPayload } from '@nessie/schemas'
import {
  claimCommsEndpointHealth,
  importCommsMetaEvents,
  importCommsMetaReceipts,
  importWhatsAppEvent,
  openCommsMetaPageToken,
  settleCommsCustomerPicture,
  teamScope,
} from '@nessie/team-admin'

import { queueClientsReplyRun, prepareClientsReplyAuthority } from './clients-reply-run.js'
import { importCommsMetaCommentEvents } from './comms-meta-comments.js'

/** What every Clients Meta job needs; `client` is null when Meta is not configured. */
export type CommsMetaJobDeps = {
  prisma: PrismaClient
  humanAuthorityAdmission?: import('@nessie/runtime').HumanAuthorityAdmission
  uoaAssuranceResolver?: import('@nessie/runtime').UoaAssuranceResolver
  encryptionKeyRing: EncryptionKeyRingInput
  client: MetaGraphClient | null
  /** Stores a customer's profile picture; the one FileService. */
  fileService: Pick<FileService, 'store' | 'delete'>
  realtimeTransport: Pick<PgRealtimeTransport, 'publishWs'>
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
  for (const event of normalizeWhatsAppWebhook(body)) {
    const authorityDeps = { humanAuthority: deps.humanAuthorityAdmission, assuranceResolver: deps.uoaAssuranceResolver }
    await importWhatsAppEvent(prisma, event, authorityDeps, async endpointId => {
      const authority = await prepareClientsReplyAuthority(prisma, endpointId, authorityDeps)
      return async (tx, arrival) => { await queueClientsReplyRun(tx, arrival, { authority }) }
    })
  }
  // A delivery's messages and receipts, by the account they are for.
  type Group = { provider: MetaProvider; accountId: string; events: MetaInboundEvent[]; receipts: MetaReceiptEvent[] }
  const groups = new Map<string, Group>()
  const groupOf = ({ provider, accountId }: { provider: MetaProvider; accountId: string }): Group => {
    const key = `${provider}:${accountId}`
    const group = groups.get(key) ?? { provider, accountId, events: [], receipts: [] }
    groups.set(key, group)
    return group
  }
  for (const event of normalizeMetaWebhook(body)) groupOf(event).events.push(event)
  for (const receipt of normalizeMetaReceiptWebhook(body)) groupOf(receipt).receipts.push(receipt)
  for (const group of groups.values()) {
    const { provider, accountId } = group
    // One live endpoint per account per deployment: the single-owner index.
    const endpoint = await prisma.commsEndpoint.findFirst({
      where: {
        provider,
        externalAccountId: accountId,
        status: { not: 'disconnected' },
        metaPageConnection: { status: 'active' },
      },
      select: { id: true, organizationId: true, teamId: true, metaPageConnectionId: true },
    })
    if (!endpoint?.metaPageConnectionId) continue
    const replyAuthority = await prepareClientsReplyAuthority(prisma, endpoint.id, {
      humanAuthority: deps.humanAuthorityAdmission, assuranceResolver: deps.uoaAssuranceResolver,
    })
    const connectionId = endpoint.metaPageConnectionId
    let pageToken: string | null | undefined
    let refused = false
    const imported = await importCommsMetaEvents(prisma, {
      endpointId: endpoint.id,
      events: group.events,
      mode: 'live',
      // In the transaction that stored the customer's message: the message and
      // its wake commit together (docs/plans/2026-09-28-comms/meta-channel-agents.md §6).
      onEligibleInbound: async (tx, arrival) => {
        await queueClientsReplyRun(tx, arrival, { authority: replyAuthority })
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
    if (group.events.length > 0 || imported.stored > 0 || imported.reconciled > 0) {
      await deps.realtimeTransport.publishWs([teamScope(endpoint.organizationId, endpoint.teamId)], {
        event: 'comms.contacts.updated', data: {},
      })
    }
    if (refused) {
      await claimCommsEndpointHealth(prisma, {
        endpointId: endpoint.id, next: 'provider_needs_reauthorization',
      })
    }
    // After the messages: an echo in this delivery settles a send before the receipt that covers it.
    await importCommsMetaReceipts(prisma, { endpointId: endpoint.id, receipts: group.receipts })
  }
  // The same delivery's public comments: a Page's `feed`, an Instagram
  // account's `comments` (docs/plans/2026-09-28-comms/event-triggers.md §8).
  await importCommsMetaCommentEvents(prisma, normalizeMetaCommentWebhook(body))
}

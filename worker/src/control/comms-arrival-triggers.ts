import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import type { NormalizedEvent } from '@nessie/comms-connect'
import {
  resolveMailAutomationAction,
  parseOrganizationId,
  parseUserId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { enqueueQueueJob } from '@nessie/db'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { resolveWorkerAtRestKeyRing } from '../at-rest-key-ring.js'
import { emailSenderKeys } from './arrival-watch-keys.js'

/** The topic the worker subscribes for event-trigger fan-out. */
const TRIGGER_EVENT_DISPATCH_TOPIC = 'trigger.event.dispatch'

/**
 * "Tell me when this arrives."
 *
 * A newly-arrived message becomes a `comms.email.received` event, which the
 * existing `event` trigger type already matches on — including its account
 * filter, without storing provider mail content in a notification.
 * This is deliberately NOT a new trigger type: `dispatchEventTriggers` was
 * built to fan out exactly this shape.
 *
 * Only the incremental path calls this. The initial history back-fill inserts
 * a whole mailbox, and firing a trigger per historical email would be a
 * thousand runs for a schedule somebody set up expecting one.
 */

export const EMAIL_RECEIVED_EVENT_TYPE = 'comms.email.received'

export type ArrivalConnection = {
  id: string
  organizationId: string
  ownerUserId: string
  provider: string
  externalUserId: string
  teamId?: string
  mailAutomationSettings?: unknown
}

/**
 * The payload a trigger's `filter` can match on. Flat and scalar by design:
 * `matchesEventTriggerConfig` compares `payload[key] === value`, so a nested
 * object would be unmatchable.
 *
 * Subjects, sender profiles and message bodies stay at the provider. A trigger
 * payload is durable; the agent fetches content with the authorized mail tools
 * under the run's own basis instead of copying it into queue/delivery records.
 * The From address travels only as keyed digests, which an arrival watch's
 * senders are compared with (docs/standards/arrival-watches.md).
 */
const arrivalPayload = (
  connection: ArrivalConnection,
  event: NormalizedEvent,
  keyRing: () => EncryptionKeyRingInput,
): Record<string, unknown> => ({
  connectionId: connection.id,
  observedAt: new Date().toISOString(),
  provider: connection.provider,
  threadId: event.threadId ?? event.conversationId,
  messageId: event.messageId,
  receivedAt: event.occurredAt,
  folderIds: event.mailFolderIds ?? [],
  automationExcluded: event.automationExcluded ?? false,
  excludedFolderIds: event.mailExcludedFolderIds ?? [],
  hasAttachments: (event.attachments ?? []).length > 0,
  ...emailSenderKeys(event.senderEmail, keyRing),
})

/**
 * Dispatch rechecks this connection owner's live authority and admits only
 * that person's private assistant destination. The trigger keeps its own
 * captured launch identity; the event never lends the mailbox owner's identity.
 */
const arrivalActorContext = (
  connection: ArrivalConnection,
): AuthorizedActionContext => ({
  actor: {
    actorId: connection.ownerUserId,
    actorType: 'user',
    roles: [],
  },
  actionContext: {
    effectiveUserId: parseUserId(connection.ownerUserId),
    purpose: 'comms.email.received',
    requestId: randomUUID(),
  },
  tenant: {
    organizationId: parseOrganizationId(connection.organizationId),
  },
})

/**
 * Fan newly-arrived messages out to matching event triggers.
 *
 * The caller commits this queue write with the content-free receipt and page
 * checkpoint. Enqueue failures must propagate so the entire page can retry.
 */
export const dispatchEmailArrivals = async (
  prisma: Pick<PrismaClient, '$executeRaw'>,
  connection: ArrivalConnection,
  events: readonly NormalizedEvent[],
  resolveKeyRing: () => EncryptionKeyRingInput = resolveWorkerAtRestKeyRing,
): Promise<number> => {
  if (connection.provider !== 'google' && connection.provider !== 'microsoft') return 0
  const actorContext = arrivalActorContext(connection)
  let ring: EncryptionKeyRingInput | undefined
  const keyRing = () => ring ??= resolveKeyRing()
  const arrivals = events
    // Normalizers use the same vocabulary for mail and Slack. Only this
    // connection's new mail counts; tombstones, edits and own sends do not.
    .filter((event) => !event.isDeleted && event.eventType === 'message.created'
      && event.provider === connection.provider
      && event.senderEmail?.toLowerCase() !== connection.externalUserId.toLowerCase())

  let dispatched = 0
  for (const event of arrivals) {
    if (event.automationExcluded && resolveMailAutomationAction(connection.mailAutomationSettings, connection.teamId ?? '',
      event.mailFolderIds ?? [], { automationExcluded: event.automationExcluded, excludedFolderIds: event.mailExcludedFolderIds }) === 'none') continue
    await enqueueQueueJob(prisma, {
      topic: TRIGGER_EVENT_DISPATCH_TOPIC,
      payload: {
        actorContext,
        dedupeKey: `email-arrival:${connection.id}:${event.canonicalMessageId}`,
        eventType: EMAIL_RECEIVED_EVENT_TYPE,
        payload: arrivalPayload(connection, event, keyRing),
        source: 'comms.sync',
      },
    })
    dispatched += 1
  }
  return dispatched
}

import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  COMMS_ATTENTION_ALERT_TOPIC,
  CommsAttentionAlertJobPayloadSchema,
} from '@nessie/schemas'

/*
 * A Clients channel that stops working owns the way a person finds out
 * (docs/standards/capability-health-alerts.md). The transition is claimed by
 * one conditional UPDATE whose WHERE carries the decision, so however many
 * workers and requests observe the same failure, exactly one of them gets the
 * new `healthRevision` back and queues the alert.
 */

export type CommsEndpointSyncHealth = Prisma.CommsEndpointGetPayload<{
  select: { syncHealthCode: true }
}>['syncHealthCode']

type Client = PrismaClient | Prisma.TransactionClient

/**
 * What `lastSyncError` says for each state. Always one of these fixed
 * sentences, never a provider's text.
 */
export const COMMS_ENDPOINT_HEALTH_SENTENCES: Readonly<Record<CommsEndpointSyncHealth, string | null>> = {
  not_synced: null,
  healthy: null,
  catching_up: null,
  monitor_needs_reauthorization: 'The named monitor must reconnect or be replaced.',
  provider_needs_reauthorization:
    'Facebook stopped accepting Nessie\'s access to this account. Reconnect it.',
  temporarily_unavailable: 'Facebook could not be reached. Nessie will try again.',
}

/** `lastSyncError` for a WhatsApp number whose token Meta refused. */
export const COMMS_WHATSAPP_REFUSED_SENTENCE =
  'WhatsApp stopped accepting Nessie\'s access to this number. Reconnect it.'

/** Why a connection stopped being usable: a code this codebase owns. */
export const COMMS_META_CONNECTION_REFUSED_REASON = 'provider_refused_access'

/**
 * Serialises everything that writes a Page connection's row together with its
 * endpoints' rows — a refusal claimed for both channels, a disconnect, a
 * reconnect — so none of them can lock those rows in the other's order. Taken
 * after an endpoint's own advisory lock, never before it.
 */
export const lockCommsMetaConnection = async (
  tx: Prisma.TransactionClient,
  connectionId: string,
): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`comms-meta-connection:${connectionId}`}))`
}

type ClaimedRow = { health_revision: number }

const claimOne = async (
  tx: Prisma.TransactionClient,
  where: Prisma.Sql,
  next: CommsEndpointSyncHealth,
  error: string | null,
): Promise<Array<ClaimedRow & { id: string }>> => tx.$queryRaw<Array<ClaimedRow & { id: string }>>`
  UPDATE "comms_endpoints"
  SET "sync_health_code" = ${next}::"CommsEndpointSyncHealth",
      "last_sync_error" = ${error},
      "health_revision" = "health_revision" + 1,
      "updated_at" = CURRENT_TIMESTAMP
  WHERE ${where}
    AND "sync_health_code" <> ${next}::"CommsEndpointSyncHealth"
  RETURNING "id"::text AS "id", "health_revision"`

const enqueueReconnectAlert = async (
  tx: Prisma.TransactionClient,
  endpointId: string,
  healthRevision: number,
): Promise<void> => {
  await enqueueQueueJob(tx, {
    topic: COMMS_ATTENTION_ALERT_TOPIC,
    payload: CommsAttentionAlertJobPayloadSchema.parse({
      reason: 'channel_needs_reconnecting', endpointId, healthRevision,
    }),
    idempotencyKey: `clients-attention:endpoint:${endpointId}:${healthRevision}`,
  })
}

/**
 * The Page's token no longer works: the connection stops being `active`, so
 * nothing opens its token again until someone reconnects it. A disconnected
 * connection stays disconnected.
 */
export const markCommsMetaConnectionNeedsReauthorization = async (
  client: Client,
  connectionId: string,
): Promise<boolean> => {
  const marked = await client.commsMetaPageConnection.updateMany({
    where: { id: connectionId, status: 'active' },
    data: { status: 'needs_reauthorization', statusReason: COMMS_META_CONNECTION_REFUSED_REASON },
  })
  return marked.count === 1
}

const claimInTransaction = async (
  tx: Prisma.TransactionClient,
  input: { endpointId: string; next: CommsEndpointSyncHealth; error?: string | null },
): Promise<number | null> => {
  const endpoint = await tx.commsEndpoint.findUnique({
    where: { id: input.endpointId },
    select: { metaPageConnectionId: true, provider: true },
  })
  if (!endpoint) return null
  const connectionId = endpoint.metaPageConnectionId
  const reauthorization = input.next === 'provider_needs_reauthorization'
  const whatsApp = endpoint.provider === 'whatsapp'
  const error = input.error !== undefined ? input.error
    : whatsApp && reauthorization ? COMMS_WHATSAPP_REFUSED_SENTENCE : COMMS_ENDPOINT_HEALTH_SENTENCES[input.next]
  // Both endpoints of one Page share its token, so a refusal seen through one
  // is claimed for both. The connection lock orders two such claims arriving
  // through different endpoints, which would otherwise lock the two endpoint
  // rows in opposite orders, and orders them against a disconnect.
  if (reauthorization && connectionId) await lockCommsMetaConnection(tx, connectionId)
  const [claimed] = await claimOne(
    tx, Prisma.sql`"id" = ${input.endpointId}::uuid`, input.next, error,
  )
  if (!claimed || !reauthorization) return claimed?.health_revision ?? null
  // A WhatsApp number's subscription is no longer confirmed: replies, agent work and media wait for
  // the same member, team and number to reconnect (`completeWhatsApp`), which confirms it again.
  if (whatsApp) {
    await tx.$executeRaw(Prisma.sql`
      UPDATE comms_endpoints
      SET whatsapp_connection = jsonb_set(whatsapp_connection, '{subscribedAt}', 'null'::jsonb, true)
      WHERE id = ${input.endpointId}::uuid
        AND whatsapp_connection IS NOT NULL
    `)
  }
  const siblings = connectionId ? await claimOne(tx, Prisma.sql`
    "meta_page_connection_id" = ${connectionId}::uuid
    AND "id" <> ${input.endpointId}::uuid
    AND "status" <> 'disconnected'::"CommsEndpointStatus"`, input.next, error) : []
  if (connectionId) await markCommsMetaConnectionNeedsReauthorization(tx, connectionId)
  for (const transition of [{ id: input.endpointId, health_revision: claimed.health_revision }, ...siblings]) {
    await enqueueReconnectAlert(tx, transition.id, transition.health_revision)
  }
  return claimed.health_revision
}

/**
 * Move one endpoint to a sync health state, once. Returns the new
 * `healthRevision` to the one caller that made the transition, and null when
 * the endpoint was already there or another caller got in first.
 *
 * A transition into `provider_needs_reauthorization` also marks the Meta
 * connection, moves the connection's other live endpoint with it, and queues
 * one `clients_attention` alert per endpoint that transitioned — in the same
 * transaction as the claim, so a crash cannot claim without alerting. A
 * WhatsApp number's alert goes to its managers too: the personal owner, or
 * the member who connected a Team number. Its subscription stops counting as
 * confirmed, so nothing sends or fetches media until it is reconnected.
 */
export const claimCommsEndpointHealth = async (
  client: Client,
  input: { endpointId: string; next: CommsEndpointSyncHealth; error?: string | null },
): Promise<number | null> => '$transaction' in client
  ? client.$transaction((tx) => claimInTransaction(tx, input))
  : claimInTransaction(client, input)

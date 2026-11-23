import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { captureSavedActorAuthority } from '@nessie/runtime'
import { OUTREACH_CHANNELS, type AuthorizedActionContext } from '@nessie/schemas'

import { OutreachError, type OutreachDb, type OutreachScope } from './errors.js'

/**
 * Who a batch is sent as (docs/standards/outreach.md → "Send authority"). A
 * person's Send appends an epoch holding their captured original authority;
 * the worker sends only under the batch's current epoch, so a Resume by
 * somebody else is a new epoch and never a rewrite of the first.
 */

export type OutreachAuthorityCapture = typeof captureSavedActorAuthority

/** Product channel configuration only; never credentials or a copy of a person. */
export const outreachSenderBinding = (endpoint: {
  address: string; externalAccountId: string; id: string; organizationId: string; provider: string; teamId: string
}): string => createHash('sha256').update(JSON.stringify([endpoint.id, endpoint.organizationId, endpoint.teamId,
  endpoint.provider, endpoint.externalAccountId, endpoint.address])).digest('hex')

/**
 * The channel a person may send this batch from: an active endpoint of the
 * selected team, on a channel batches use, on which they hold a responder or
 * manager grant — the rule every first message to a customer follows. A
 * WhatsApp number connected through Meta's Cloud API is one-to-one only.
 */
export const outreachSenderUsable = async (
  db: OutreachDb, scope: OutreachScope, endpointId: string, options: { managersOnly?: boolean } = {},
) => {
  const endpoint = await db.commsEndpoint.findFirst({ where: { id: endpointId, organizationId: scope.organizationId,
    status: 'active', teamId: scope.teamId, provider: { in: [...OUTREACH_CHANNELS] }, whatsAppConnection: null },
  select: { address: true, externalAccountId: true, id: true, organizationId: true, provider: true, teamId: true } })
  const grant = endpoint ? await db.commsEndpointGrant.findUnique({ where: { endpointId_userId: {
    endpointId: endpoint.id, userId: scope.userId } }, select: { role: true } }) : null
  if (!endpoint || (grant?.role !== 'manager' && (options.managersOnly || grant?.role !== 'responder'))) {
    throw new OutreachError('OUTREACH_SENDER_UNAVAILABLE', 'You cannot send from this channel')
  }
  return endpoint
}

/** A new epoch keeps its original source forever; the batch's pointer is what moves. */
export const createOutreachSendAuthority = async (
  tx: Prisma.TransactionClient,
  scope: OutreachScope,
  input: { actor: AuthorizedActionContext; batchId: string; contentRevision: number; endpointId: string;
    kind: 'initial' | 'resume'; previousEpochId: string | null; managersOnly?: boolean },
  capture: OutreachAuthorityCapture = captureSavedActorAuthority,
) => {
  const endpoint = await outreachSenderUsable(tx, scope, input.endpointId, { managersOnly: input.managersOnly })
  const captured = await capture(tx, scope, input.actor)
  if (captured.decision.status !== 'allowed' || !captured.origin) {
    throw new OutreachError('OUTREACH_NOT_AUTHORIZED', 'Your current sign-in could not authorize this send')
  }
  return tx.outreachSendAuthorityEpoch.create({ data: {
    actorContext: captured.origin, batchId: input.batchId, contentRevision: input.contentRevision,
    endpointId: endpoint.id, kind: input.kind, organizationId: scope.organizationId,
    previousEpochId: input.previousEpochId, senderBinding: outreachSenderBinding(endpoint), teamId: scope.teamId,
    userId: scope.userId,
  } })
}

/**
 * The epoch a worker may send under: the batch's current one, still bound to
 * the same channel configuration. Null means stop and pause for authorization.
 */
export const currentOutreachSendAuthority = async (db: OutreachDb, batchId: string, epochId: string) => {
  const batch = await db.outreachBatch.findUnique({ where: { id: batchId }, select: {
    currentAuthority: true, endpoint: { select: { address: true, externalAccountId: true, id: true,
      organizationId: true, provider: true, status: true, teamId: true } } } })
  const epoch = batch?.currentAuthority
  if (!batch || !epoch || epoch.id !== epochId || batch.endpoint.status !== 'active'
    || epoch.senderBinding !== outreachSenderBinding(batch.endpoint)) return null
  return epoch
}

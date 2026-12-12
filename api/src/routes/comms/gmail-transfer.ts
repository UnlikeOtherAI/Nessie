import type { ConnectResult } from '@nessie/comms-connect'
import { OPERATION_RECEIPT_SCOPE, enqueueQueueJob, writeAuditEntryInTransaction } from '@nessie/db'
import { COMMS_SUBSCRIPTIONS_RENEW_TOPIC, COMMS_SYNC_INCREMENTAL_TOPIC, type GoogleCapabilityId } from '@nessie/schemas'
import { scopesForCapabilities, usableCapabilities } from '@nessie/schemas/google-capabilities'
import { deleteProgramMailboxGrants, prepareCommsSourceAuthority } from '@nessie/team-admin'
import { Prisma, type PrismaClient } from '@prisma/client'

import type { RouteDeps } from '../types.js'

type Scope = { organizationId: string; teamId: string; userId: string }
const strings = (value: Prisma.JsonValue): string[] =>
  Array.isArray(value) ? value.filter((s): s is string => typeof s === 'string') : []

export class GmailTransferError extends Error {
  constructor(readonly reason: 'account_mismatch' | 'transfer_unavailable' | 'transfer_busy' | 'scope_mismatch') {
    super(reason)
  }
}

export const transferSourceWhere = (actor: Scope) => ({
  organizationId: actor.organizationId, teamId: actor.teamId, ownerUserId: actor.userId,
  provider: 'google' as const, status: 'active' as const, transferredAt: null, providerAccountId: { not: null },
})

export const transferMailCapabilities = (row: {
  grantedScopes: Prisma.JsonValue; disabledCapabilities: Prisma.JsonValue
}) =>
  usableCapabilities({ grantedScopes: strings(row.grantedScopes),
    disabledCapabilities: strings(row.disabledCapabilities) as GoogleCapabilityId[],
  }).filter((id) => id.startsWith('gmail.'))

export type StoredGmailTransfer = {
  id: string
  recipientUserId: string
  authorizationRevision: number
  consentOrigin: Prisma.JsonValue
}

export const parseStoredGmailTransfer = (value: unknown): StoredGmailTransfer | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const t = value as Record<string, unknown>
  if (typeof t.id !== 'string' || typeof t.recipientUserId !== 'string'
    || typeof t.authorizationRevision !== 'number') return null
  return {
    id: t.id,
    recipientUserId: t.recipientUserId,
    authorizationRevision: t.authorizationRevision,
    consentOrigin: (t.consentOrigin ?? null) as Prisma.JsonValue,
  }
}

export const recipientTransfer = async (prisma: PrismaClient, actor: Scope, id: string) => {
  const sources = await prisma.commsConnection.findMany({
    where: {
      organizationId: actor.organizationId, teamId: actor.teamId, provider: 'google',
      status: 'active', transferredAt: null, providerAccountId: { not: null },
      pendingTransferExpiresAt: { gt: new Date() },
    },
  })
  const match = sources
    .map((source) => ({ source, transfer: parseStoredGmailTransfer(source.pendingTransfer) }))
    .find(({ transfer }) => transfer && transfer.id === id && transfer.recipientUserId === actor.userId)
  if (!match?.transfer || match.transfer.authorizationRevision !== match.source.authorizationRevision) {
    throw new GmailTransferError('transfer_unavailable')
  }
  return {
    ...match.transfer,
    sourceId: match.source.id,
    expiresAt: match.source.pendingTransferExpiresAt!,
    source: match.source,
  }
}

/** A fresh grant for the named recipient. Neither ordinary reconnect nor a token refresh can complete a transfer. */
export const prepareGmailCutover = async (
  deps: RouteDeps, recipient: Scope, transferId: string, connect: ConnectResult,
) => {
  const transfer = await recipientTransfer(deps.prisma, recipient, transferId)
  const source = transfer.source
  const capabilities = transferMailCapabilities(source)
  const approvedScopes = new Set([...scopesForCapabilities(capabilities),
    'https://www.googleapis.com/auth/userinfo.email', 'https://www.googleapis.com/auth/userinfo.profile'])
  if (!source.providerAccountId || source.providerAccountId !== connect.providerAccountId
    || source.externalUserId.toLowerCase() !== connect.externalUserId.toLowerCase()
    || !connect.credential.refreshToken) throw new GmailTransferError('account_mismatch')
  if (!capabilities.includes('gmail.read') || !usableCapabilities({ grantedScopes: connect.grantedScopes,
    disabledCapabilities: [] }).includes('gmail.read')
    || [...connect.grantedScopes, ...connect.credential.scopes].some((scope) => !approvedScopes.has(scope))) {
    throw new GmailTransferError('scope_mismatch')
  }
  const consumeOwner = await prepareCommsSourceAuthority(deps.prisma, {
    organizationId: source.organizationId, teamId: source.teamId, userId: source.ownerUserId,
  }, transfer.consentOrigin, { humanAuthority: deps.humanAuthority })
  return { sourceId: source.id, ownerUserId: source.ownerUserId, async retire(tx: Prisma.TransactionClient) {
    await tx.$queryRaw`SELECT id FROM comms_connections WHERE id = ${source.id}::uuid FOR UPDATE`
    const currentSource = await tx.commsConnection.findFirst({ where: {
      id: source.id, status: 'active', authorizationRevision: transfer.authorizationRevision,
      transferredAt: null, providerAccountId: connect.providerAccountId, externalUserId: source.externalUserId,
      pendingTransferExpiresAt: { gt: new Date() },
    } })
    const current = currentSource ? parseStoredGmailTransfer(currentSource.pendingTransfer) : null
    if (!current || current.id !== transfer.id || current.recipientUserId !== recipient.userId) {
      throw new GmailTransferError('transfer_unavailable')
    }
    await consumeOwner(tx, current.consentOrigin)
    const duplicate = await tx.commsConnection.count({ where: {
      id: { not: source.id }, organizationId: source.organizationId, teamId: source.teamId,
      provider: 'google', transferredAt: null, OR: [
        { providerAccountId: source.providerAccountId }, { externalUserId: { equals: source.externalUserId, mode: 'insensitive' } },
      ],
    } })
    if (duplicate) throw new GmailTransferError('transfer_unavailable')
    // An admitted provider send or an active sync finishes before ownership changes.
    // Existing draft edits and held sends claim their row before contacting Gmail.
    // Lock those rows before inspecting state so a dispatch cannot slip past this check.
    await tx.$queryRaw`SELECT id FROM gmail_draft_actions WHERE connection_id = ${source.id}::uuid
      AND state NOT IN ('sent', 'discarded') ORDER BY id FOR UPDATE`
    const busy = await tx.gmailDraftAction.count({ where: { connectionId: source.id,
      state: { in: ['creating', 'updating', 'dispatching', 'update_unknown', 'delivery_unknown'] } } })
    if (busy || await tx.commsConnection.count({ where: { id: source.id, syncLeaseUntil: { gt: new Date() } } })) {
      throw new GmailTransferError('transfer_busy')
    }
    await tx.gmailDraftAction.updateMany({ where: { connectionId: source.id, state: { in: ['draft', 'sending'] } },
      data: { state: 'discarded', claimedAt: null, sendAfter: null, heldHumanSendFingerprint: null } })
    await tx.operationReceipt.deleteMany({
      where: { scopeKind: OPERATION_RECEIPT_SCOPE.GMAIL_MAILBOX_AGENT_ACCESS, scopeId: source.id },
    })
    await deleteProgramMailboxGrants(tx, { commsConnectionId: source.id })
    await tx.sendAuthorizationGrant.deleteMany({ where: { connectionId: source.id } })
    await tx.commsSubscription.updateMany({ where: { connectionId: source.id }, data: { status: 'expired' } })
    await tx.commsConnection.update({ where: { id: source.id }, data: {
      transferredAt: new Date(), authorizationRevision: { increment: 1 }, status: 'disconnected',
      externalTenantId: `transferred:${source.id}`, mailAutomationSettings: {}, grantedScopes: [],
      syncClaimId: null, syncLeaseUntil: null, pendingTransfer: Prisma.DbNull, pendingTransferExpiresAt: null,
      credentialAccessTokenCiphertext: null, credentialRefreshTokenCiphertext: null,
      credentialExpiresAt: null, credentialKeyVersion: null, credentialScopeHash: null,
    } })
  }, async finish(tx: Prisma.TransactionClient, destinationId: string) {
    await enqueueQueueJob(tx, { topic: COMMS_SYNC_INCREMENTAL_TOPIC, payload: { connectionId: destinationId } })
    await enqueueQueueJob(tx, { topic: COMMS_SUBSCRIPTIONS_RENEW_TOPIC, payload: { connectionId: destinationId } })
    await writeAuditEntryInTransaction(tx, {
      action: 'mailbox.connection.transferred', actorId: recipient.userId, actorType: 'user',
      organizationId: recipient.organizationId, teamId: recipient.teamId, outcome: 'success',
      resourceType: 'comms_connection', resourceId: source.id,
      requestId: transfer.id,
      metadata: { previousOwnerUserId: source.ownerUserId, ownerUserId: recipient.userId, destinationId },
    })
  } }
}

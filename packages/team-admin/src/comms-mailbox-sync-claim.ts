import { randomUUID } from 'node:crypto'

import type { Prisma, PrismaClient } from '@prisma/client'

/*
 * The lease one mailbox sync holds on its endpoint. Exactly one sync claims an
 * enrolled, still-bound endpoint at a time; it renews the lease before every
 * provider read and loses it as soon as the binding, its manager grant or
 * (for a monitor-only sweep) its monitor changes.
 */

export class CommsMailboxSyncInProgressError extends Error {
  constructor() {
    super('COMMS_ENDPOINT_SYNC_IN_PROGRESS')
  }
}

export class CommsMailboxSyncClaimLostError extends Error {
  constructor() {
    super('COMMS_ENDPOINT_SYNC_CLAIM_LOST')
  }
}

const SYNC_LEASE_MS = 10 * 60 * 1000

/** The mailbox the endpoint must still read from: a shared IMAP connection, or a shared Gmail grant. */
export type CommsMailboxSyncBinding =
  | { mailboxConnectionId: string }
  | { gmailConnectionId: string; gmailProviderAccountId: string | null }

export const claimCommsMailboxSync = async (prisma: PrismaClient, input: {
  endpointId: string
  binding: CommsMailboxSyncBinding
  actorUserId: string
  monitorOnly: boolean
  reconcile?: boolean
  /** Whether this run counts as the endpoint's sync attempt for its health line. */
  recordAttempt: boolean
}): Promise<{ claimId: string; renew: () => Promise<void> }> => {
  const claimId = randomUUID()
  const claimTime = new Date()
  const claim = await prisma.commsEndpoint.updateMany({
    where: {
      id: input.endpointId,
      status: { in: ['read_only', 'active'] },
      ...input.binding,
      OR: [{ syncClaimId: null }, { syncLeaseUntil: { lt: claimTime } }],
    },
    data: {
      ...(input.reconcile ? { lastReconciledAt: claimTime } : {}),
      syncClaimId: claimId,
      syncLeaseUntil: new Date(claimTime.getTime() + SYNC_LEASE_MS),
      ...(input.recordAttempt ? { lastSyncAttemptAt: claimTime } : {}),
    },
  })
  if (claim.count !== 1) throw new CommsMailboxSyncInProgressError()
  const renew = async (): Promise<void> => {
    const now = new Date()
    const where: Prisma.CommsEndpointWhereInput = {
      id: input.endpointId,
      syncClaimId: claimId,
      syncLeaseUntil: { gt: now },
      status: { in: ['read_only', 'active'] },
      ...input.binding,
      grants: { some: { userId: input.actorUserId, role: 'manager' } },
      ...(input.monitorOnly ? { monitorUserId: input.actorUserId } : {}),
    }
    const renewed = await prisma.commsEndpoint.updateMany({
      where, data: { syncLeaseUntil: new Date(now.getTime() + SYNC_LEASE_MS) },
    })
    if (renewed.count !== 1) throw new CommsMailboxSyncClaimLostError()
  }
  return { claimId, renew }
}

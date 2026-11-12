import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import type { AutomaticGrantOutcome, AutomaticGrantPrisma, AutomaticGrantSource } from './automatic-membership-grant.js'

const LEASE_MS = 120_000
export class AutomaticGrantLeaseLost extends Error {
  constructor() { super('Automatic membership lease was lost.') }
}
export type AutomaticGrantLease = { ruleId: string; uoaSub: string; leaseToken: string }
type Claim = { lease: AutomaticGrantLease; grantId: string }
  | { outcome: AutomaticGrantOutcome; grantId?: string; grantReconciliationId?: string | null }

/** Commit ownership before any remote call. Each replacement gets a fresh fence. */
export const claimAutomaticGrant = async (
  prisma: AutomaticGrantPrisma, ruleId: string, uoaSub: string, source: AutomaticGrantSource,
): Promise<Claim> => {
  const now = new Date()
  const existing = await prisma.automaticMembershipGrant.findUnique({
    where: { ruleId_uoaSub: { ruleId, uoaSub } },
    select: { id: true, outcome: true, leaseExpiresAt: true, reconciliationId: true },
  })
  if (existing?.outcome === 'granted') return { outcome: 'replayed_grant', grantId: existing.id,
    grantReconciliationId: existing.reconciliationId }
  if (existing?.outcome === 'skipped_existing') return { outcome: 'skipped_existing' }
  if (existing?.outcome === 'skipped_no_such_team') return { outcome: 'skipped_no_such_team' }
  if (existing?.leaseExpiresAt && existing.leaseExpiresAt > now) return { outcome: 'in_flight' }
  const lease = { ruleId, uoaSub, leaseToken: randomUUID() }
  const data = { leaseToken: lease.leaseToken, leaseExpiresAt: new Date(now.getTime() + LEASE_MS),
    outcome: 'attempted', source }
  if (existing) {
    const claimed = await prisma.automaticMembershipGrant.updateMany({
      where: { ruleId, uoaSub, outcome: { in: ['attempted', 'failed'] },
        OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }] },
      data: { ...data, attempts: { increment: 1 } },
    })
    return claimed.count === 1 ? { lease, grantId: existing.id } : { outcome: 'in_flight' }
  }
  try {
    const row = await prisma.automaticMembershipGrant.create({
      data: { ...data, ruleId, uoaSub, attempts: 1 }, select: { id: true },
    })
    return { lease, grantId: row.id }
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') return { outcome: 'in_flight' }
    throw error
  }
}

export const renewAutomaticGrant = async (prisma: AutomaticGrantPrisma, lease: AutomaticGrantLease): Promise<void> => {
  const now = new Date()
  const renewed = await prisma.automaticMembershipGrant.updateMany({
    where: { ...lease, outcome: 'attempted', leaseExpiresAt: { gt: now } },
    data: { leaseExpiresAt: new Date(now.getTime() + LEASE_MS) },
  })
  if (renewed.count !== 1) throw new AutomaticGrantLeaseLost()
}

/** A stale success or failure can never clear a successor's lease or result. */
export const settleAutomaticGrant = async (
  prisma: AutomaticGrantPrisma, lease: AutomaticGrantLease,
  data: Pick<Prisma.AutomaticMembershipGrantUpdateManyMutationInput,
    'outcome' | 'failureReason' | 'auditIntent' | 'reconciliationId'>,
): Promise<void> => {
  const settled = await prisma.automaticMembershipGrant.updateMany({
    where: { ...lease, outcome: 'attempted', leaseExpiresAt: { gt: new Date() } },
    data: { failureReason: null, ...data, leaseExpiresAt: null, leaseToken: null },
  })
  if (settled.count !== 1) throw new AutomaticGrantLeaseLost()
}

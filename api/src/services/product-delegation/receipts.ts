import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'

/** Kept a little longer than the signature is good for. */
const RETAIN_MS = 60_000
const PRUNE_AT_ONCE = 100

/**
 * Takes a signed call's request id once, for every replica. False means it was used before.
 * The table is the only record, and a failure to write it throws: an unrecorded call never runs.
 */
export const consumeProductRequest = async (
  prisma: Pick<PrismaClient, 'productDelegationReceipt' | '$executeRaw'>,
  input: { now: Date; product: string; requestId: string; usableUntil: Date },
): Promise<boolean> => {
  // Skips rows another replica is already removing, so two calls never wait for each other's sweep.
  await prisma.$executeRaw`
    DELETE FROM product_delegation_receipts WHERE (product, request_id_hash) IN (
      SELECT product, request_id_hash FROM product_delegation_receipts WHERE expires_at < ${input.now}
      ORDER BY expires_at LIMIT ${PRUNE_AT_ONCE} FOR UPDATE SKIP LOCKED)`
  const { count } = await prisma.productDelegationReceipt.createMany({
    data: [{
      product: input.product,
      requestIdHash: createHash('sha256').update(input.requestId, 'utf8').digest('hex'),
      expiresAt: new Date(input.usableUntil.getTime() + RETAIN_MS),
    }],
    skipDuplicates: true,
  })
  return count === 1
}

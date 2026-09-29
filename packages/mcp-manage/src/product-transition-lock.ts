import { Prisma, type PrismaClient } from '@prisma/client'

/**
 * The per-team transition lock of a first-party managed product: enabling,
 * disabling, re-projecting and granting its tools serialise on it, so no
 * reader sees half a transition. The key is `<org>:<team>:<product slug>` —
 * one lock per product and team, so DeepWater and DeepCRM never wait for each
 * other, and the DeepWater key is unchanged from before it was generalised.
 */
export type ProductTransitionLockInput = {
  organizationId: string
  teamId: string
  productSlug: string
}

type LockClient = PrismaClient | Prisma.TransactionClient

const opensTransactions = (client: LockClient): client is PrismaClient =>
  typeof (client as Partial<PrismaClient>).$transaction === 'function'

/** Take the lock in a transaction the caller already holds; released at its commit. */
export const acquireProductTransitionLock = async (
  tx: Prisma.TransactionClient,
  input: ProductTransitionLockInput,
): Promise<void> => {
  const key = `${input.organizationId}:${input.teamId}:${input.productSlug}`
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`)
}

/**
 * Run `action` under the product's transition lock: in a new transaction when
 * given the client, or inside the caller's own when given a transaction (the
 * authority save and the projection already hold one).
 */
export const runWithProductTransitionLock = async <T>(
  client: LockClient,
  input: ProductTransitionLockInput,
  action: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> => {
  if (opensTransactions(client)) {
    return client.$transaction(async (tx) => {
      await acquireProductTransitionLock(tx, input)
      return action(tx)
    })
  }
  await acquireProductTransitionLock(client, input)
  return action(client)
}

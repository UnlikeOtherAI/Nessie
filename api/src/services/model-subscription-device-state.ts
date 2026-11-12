import { Prisma } from '@prisma/client'
import { retireSubscriptionSecret, type SubscriptionCoordinatorDeps } from '@nessie/model-subscriptions'

export const STATE_TTL_MS = 20 * 60_000
export const POLL_LEASE_MS = 120_000
export const deviceNow = (deps: SubscriptionCoordinatorDeps): Date => deps.now?.() ?? new Date()

export type DeviceOwner = { organizationId: string; userId: string; stateToken: string }
export type StatePayload = {
  pollState: Record<string, unknown>
  intervalMs: number
  userCode: string
  verificationUri: string
  verificationUriComplete?: string
  pendingSecretName?: string
  pendingAccountId?: string
  pendingAccountLabel?: string
  targetSubscriptionId?: string
  expectedAccountId?: string
}

export const readPayload = (value: unknown): StatePayload => (value ?? {}) as StatePayload
export const deviceScope = (input: DeviceOwner) => ({
  token: input.stateToken, organizationId: input.organizationId, userId: input.userId,
})

/** Consumption, cleanup intent and erasure of the parked pointer are one transition. */
export const consumeDeviceState = async (
  tx: Prisma.TransactionClient, token: string, where: Prisma.ModelSubscriptionAuthStateWhereInput, now: Date,
): Promise<boolean> => {
  await tx.$queryRaw(Prisma.sql`SELECT token FROM model_subscription_auth_states WHERE token = ${token} FOR UPDATE`)
  const state = await tx.modelSubscriptionAuthState.findFirst({ where: { AND: [{ token }, where] } })
  if (!state) return false
  const payload = readPayload(state.payload)
  if (payload.pendingSecretName) await retireSubscriptionSecret(tx, state, payload.pendingSecretName)
  await tx.modelSubscriptionAuthState.update({ where: { token }, data: {
    payload: {}, consumedAt: now, leaseId: null, leaseKind: null, pollLeaseUntil: null,
  } })
  return true
}

/** A lost exchange may have consumed a one-shot code. Never steal its expired lease. */
export const sweepExpiredSubscriptionDeviceStates = async (
  deps: SubscriptionCoordinatorDeps, limit = 50,
): Promise<void> => {
  const now = deviceNow(deps)
  const expired: Prisma.ModelSubscriptionAuthStateWhereInput = { OR: [
    { consumedAt: null, OR: [{ expiresAt: { lte: now } }, { pollLeaseUntil: { lte: now } }] },
    // Reconcile legacy consumed rows that retained a parked credential without cleanup.
    { consumedAt: { not: null }, payload: { path: ['pendingSecretName'], not: Prisma.AnyNull } },
  ] }
  const rows = await deps.prisma.modelSubscriptionAuthState.findMany({
    where: expired, orderBy: { expiresAt: 'asc' }, take: Math.min(Math.max(limit, 1), 100),
  })
  for (const row of rows) await deps.prisma.$transaction(tx => consumeDeviceState(tx, row.token, expired, now))
}

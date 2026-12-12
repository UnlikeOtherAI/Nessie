import type { Prisma } from '@prisma/client'
import { EXISTING_CODING_SESSION_OWNER_KEY, type ExecutorCodingSessionSummary,
  type ExecutorSessionViewExchange } from '@nessie/schemas'
import { EXECUTOR_HEARTBEAT_FRESHNESS_MS } from './executor-liveness.js'

// session_inventory bounds both the managed registry projection and the merged snapshot at 5,000.
// Older bridges still mark the final page complete when either projection hits that ceiling.
const INVENTORY_LIMIT = 5_000

/** A snapshot taken before a dispatched command finishes cannot establish its final local effects. */
export const withdrawalCommandBoundaries = async (tx: Prisma.TransactionClient, executorId: string,
  requests: readonly { createdAt: Date; ownerKey: string }[]): Promise<Map<string, number>> => {
  const boundaries = new Map<string, number>()
  if (!requests.length) return boundaries
  const oldest = requests.reduce((a, b) => a.createdAt < b.createdAt ? a : b).createdAt
  const commands = await tx.executorCommand.findMany({
    where: { binding: { executorId, codingSessionOwnerKey: { in: requests.map(row => row.ownerKey) } },
      OR: [{ state: { not: 'result_acknowledged' } }, { updatedAt: { gte: oldest } }] },
    select: { state: true, startedAt: true, updatedAt: true, payloadExpiresAt: true,
      binding: { select: { codingSessionOwnerKey: true } } },
  })
  for (const command of commands) {
    const key = command.binding.codingSessionOwnerKey!
    // A leased envelope can still be held locally. Once it expires, the dispatcher cannot
    // start it. A recorded start can outlive that deadline until its result arrives.
    let boundary = +command.updatedAt
    if (command.state !== 'result_acknowledged') {
      boundary = command.startedAt || !command.payloadExpiresAt
        ? Infinity : Math.max(boundary, +command.payloadExpiresAt)
    }
    boundaries.set(key, Math.max(boundaries.get(key) ?? 0, boundary))
  }
  return boundaries
}

export const recordOpenCodingCloseTargets = async (tx: Prisma.TransactionClient, executorId: string,
  sessions: readonly ExecutorCodingSessionSummary[], observedAt: Date): Promise<void> => {
  const targets = sessions.filter(row => row.status !== 'closed' && row.ownerKey !== EXISTING_CODING_SESSION_OWNER_KEY)
  if (!targets.length) return
  await tx.executorCodingSessionCloseRequest.updateMany({
    where: { executorId, reason: 'access_revoked', resolvedAt: null, AND: [
      { OR: targets.map(({ ownerKey, sessionId }) => ({ ownerKey, OR: [{ sessionId: null }, { sessionId }] })) },
      { OR: [{ lastObservedOpenAt: null }, { lastObservedOpenAt: { lt: observedAt } }] },
    ] }, data: { lastObservedOpenAt: observedAt },
  })
}

export type CodingCloseInventoryState = {
  connectionEpoch: bigint
  inventoryId: string
  observedAt: Date
  previousAt: Date | null
  receivedRows: number
  confirmedAfter: Date | null
}

export const parseCodingCloseInventory = (value: unknown): CodingCloseInventoryState | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (typeof row.connectionEpoch !== 'string' || typeof row.inventoryId !== 'string'
    || typeof row.observedAt !== 'string' || typeof row.receivedRows !== 'number') return null
  return {
    connectionEpoch: BigInt(row.connectionEpoch),
    inventoryId: row.inventoryId,
    observedAt: new Date(row.observedAt),
    previousAt: typeof row.previousAt === 'string' ? new Date(row.previousAt) : null,
    receivedRows: row.receivedRows,
    confirmedAfter: typeof row.confirmedAfter === 'string' ? new Date(row.confirmedAfter) : null,
  }
}

/** Called inside the authenticated session-view transaction, under the same connection lock as the heartbeat. */
export const observeCodingCloseInventory = async (tx: Prisma.TransactionClient, input: ExecutorSessionViewExchange) => {
  const { executorId, inventory, sessions } = input
  if (!sessions) return
  if (!inventory) {
    await recordOpenCodingCloseTargets(tx, executorId, sessions, new Date(input.observedAt))
    return
  }
  const observedAt = new Date(inventory.observedAt)
  if (observedAt > new Date(input.observedAt)) return
  const pending = await tx.executorCodingSessionCloseRequest.findFirst({
    where: { executorId, reason: 'access_revoked', resolvedAt: null }, select: { id: true },
  })
  if (!pending) return
  const executor = await tx.executor.findUnique({ where: { id: executorId }, select: { codingCloseInventory: true } })
  const previous = parseCodingCloseInventory(executor?.codingCloseInventory)
  const connectionEpoch = BigInt(input.connectionEpoch)
  const currentEpoch = previous?.connectionEpoch === connectionEpoch ? previous : null
  const same = currentEpoch !== null && currentEpoch.inventoryId === inventory.id
  if (currentEpoch && (same ? +observedAt !== +currentEpoch.observedAt : observedAt <= currentEpoch.observedAt)) return

  await recordOpenCodingCloseTargets(tx, executorId, sessions, observedAt)
  // The relay advances its cursor only after this transaction commits. Count raw rows (including
  // duplicate deliveries), never mutable UI index rows. A retry can only make this more conservative.
  const receivedRows = Math.min(INVENTORY_LIMIT, (same ? currentEpoch.receivedRows : 0) + sessions.length)
  // The bridge timestamps a snapshot after collecting it. Its preceding snapshot bounds when
  // collection began. The first batch we see in an epoch might already be in progress.
  const previousAt = same ? currentEpoch.previousAt : currentEpoch?.observedAt ?? null
  const confirmedAfter = inventory.complete && receivedRows < INVENTORY_LIMIT && previousAt
    ? new Date(previousAt.getTime() - EXECUTOR_HEARTBEAT_FRESHNESS_MS) : currentEpoch?.confirmedAfter ?? null
  await tx.executor.update({
    where: { id: executorId },
    data: {
      codingCloseInventory: {
        connectionEpoch: connectionEpoch.toString(),
        inventoryId: inventory.id,
        observedAt: observedAt.toISOString(),
        previousAt: previousAt ? previousAt.toISOString() : null,
        receivedRows,
        confirmedAfter: confirmedAfter ? confirmedAfter.toISOString() : null,
      },
    },
  })
}

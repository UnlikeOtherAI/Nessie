import { Prisma } from '@prisma/client'
import { capturedExecutorSourcesWithdrawn } from './captured-executor-source-custody.js'

type Namespace = { executorId: string; ownerKey: string }

/** A namespace fence serializes capture and withdrawal without taking daemon executor locks. */
const closeNamespaces = async (tx: Prisma.TransactionClient, affected: Namespace[], now: Date): Promise<void> => {
  const namespaces = new Map(affected.map(row => [`${row.executorId}:${row.ownerKey}`, row]))
  for (const [key, { executorId, ownerKey }] of [...namespaces].sort(([a], [b]) => a.localeCompare(b))) {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`coding-source:${key}`}, 0))`)
    const executor = await tx.executor.findUnique({ where: { id: executorId }, select: { scopeKind: true } })
    if (executor?.scopeKind !== 'private') continue
    const sources = await tx.executorCodingSessionSource.findMany({ where: { executorId, ownerKey, withdrawnAt: null },
      select: { id: true, humanAuthority: true } })
    if (!sources.length || !await capturedExecutorSourcesWithdrawn(tx, sources, now)) continue
    // Coalesce the existing owner request. A fresh observation must follow this withdrawal.
    await tx.executorCodingSessionCloseRequest.updateMany({ where: {
      executorId, ownerKey, sessionId: null, resolvedAt: null, reason: { not: 'access_revoked' },
    }, data: { reason: 'access_revoked', createdAt: now, requestedByUserId: null } })
    await tx.executorCodingSessionCloseRequest.createMany({ data: [{ executorId, ownerKey,
      reason: 'access_revoked', requestedByUserId: null }], skipDuplicates: true })
    const pending = await tx.executorCodingSessionCloseRequest.findFirst({ where: {
      executorId, ownerKey, sessionId: null, resolvedAt: null, reason: 'access_revoked',
    }, select: { id: true } })
    if (pending) await tx.executorCodingSessionSource.updateMany({
      where: { id: { in: sources.map(source => source.id) }, withdrawnAt: null }, data: { withdrawnAt: now },
    })
  }
}

/** Persistent native sessions survive run retention; their original sources do not gain new authority. */
export const closeWithdrawnCodingNamespaces = async (
  tx: Prisma.TransactionClient, proofIds: readonly string[], now: Date,
): Promise<void> => {
  const affected = await tx.executorCodingSessionSource.findMany({ where: {
    proofIds: { hasSome: [...proofIds] }, withdrawnAt: null,
  }, select: { executorId: true, ownerKey: true } })
  await closeNamespaces(tx, affected, now)
}

/** The ordinary daemon heartbeat also discovers natural proof expiry, using only local custody. */
export const reconcilePersistentCodingSourceExpiry = async (
  tx: Prisma.TransactionClient, executorId: string, now: Date,
): Promise<void> => {
  const affected = await tx.executorCodingSessionSource.findMany({ where: { executorId, withdrawnAt: null },
    select: { executorId: true, ownerKey: true } })
  await closeNamespaces(tx, affected, now)
}

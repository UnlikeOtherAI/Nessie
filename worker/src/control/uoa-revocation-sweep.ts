import type { PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE, withSweepLock, type SweepLockPool } from '@nessie/db'
import { loadUoaDelegatedIdentitySettings, pullUoaRevocations, recheckUoaRevocationReceipt,
  pruneExpiredUoaAssurance, type UoaAssuranceResolver } from '@nessie/runtime'

/** Push and pull converge on the same durable receipts; use-time admission never waits for this sweep. */
export const startUoaRevocationSweep = (deps: {
  prisma: PrismaClient; pool: SweepLockPool; abortSignal: AbortSignal; uoaAssuranceResolver?: UoaAssuranceResolver
  /** Tells every API process to drop its held UOA decisions once a pull recorded new events. */
  realtimeTransport?: { publishUoaChange(organizationId: string | null): Promise<void> }
}): (() => void) => {
  const loadedSettings = loadUoaDelegatedIdentitySettings()
  const settings = loadedSettings ? { ...loadedSettings, assuranceResolver: deps.uoaAssuranceResolver } : null
  let running = false
  const tick = () => {
    if (deps.abortSignal.aborted || running) return
    running = true
    void withSweepLock(deps.pool, 'uoa-revocations', async () => {
      await pruneExpiredUoaAssurance(deps.prisma)
      if (!settings) return
      if (await pullUoaRevocations(deps.prisma, settings)) {
        // Announcement only: the receipts above are the record, and every use re-reads local custody.
        await deps.realtimeTransport?.publishUoaChange(null).catch(() => undefined)
      }
      const receipts = await deps.prisma.operationReceipt.findMany({
        where: { scopeKind: OPERATION_RECEIPT_SCOPE.UOA_REVOCATION_RECEIPT, scopeId: settings.sourceDomain, expiresAt: null },
        orderBy: { createdAt: 'asc' }, take: 2,
        select: { operationKey: true },
      })
      for (const receipt of receipts) {
        if (deps.abortSignal.aborted) return
        if (await recheckUoaRevocationReceipt(deps.prisma, settings, receipt.operationKey) === 'unavailable') return
      }
    }).catch((error: unknown) => {
      // Do not log provider payloads, cursors or credential material.
      console.warn('[worker.uoa-revocations] retry pending', { kind: error instanceof Error ? error.name : 'unknown' })
    }).finally(() => { running = false })
  }
  const timer = setInterval(tick, 30_000)
  timer.unref()
  tick()
  return () => clearInterval(timer)
}

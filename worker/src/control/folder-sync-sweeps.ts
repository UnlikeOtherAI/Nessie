import type { PrismaClient } from '@prisma/client'
import type { SweepLockPool } from '@nessie/db'
import { runFolderSyncSweeps } from '@nessie/executor-manage'
import type { FileService } from '@nessie/runtime'

/**
 * Folder-sync retention (docs/standards/folder-sync.md): abandoned upload
 * parts, completed sessions and operation receipts after 7 days, the bytes
 * of pages a sync archived after 30 days, and the change journal past its
 * retention. Every replica ticks; `withSweepLock` lets one run the body.
 */

const DEFAULT_TICK_MS = 15 * 60 * 1000

export const startFolderSyncSweeps = (deps: {
  prisma: PrismaClient
  pool: SweepLockPool
  fileService: FileService
  tickMs?: number
}): { stop: () => void } => {
  let inFlight = false
  const timer = setInterval(() => {
    if (inFlight) return
    inFlight = true
    void runFolderSyncSweeps({ prisma: deps.prisma, pool: deps.pool, files: deps.fileService })
      .catch((error: unknown) => console.error('[worker.folder-sync-sweeps] failed', error))
      .finally(() => { inFlight = false })
  }, deps.tickMs ?? DEFAULT_TICK_MS)
  timer.unref()
  return { stop: () => clearInterval(timer) }
}

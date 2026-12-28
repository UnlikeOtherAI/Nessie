import type { PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { sweepPendingThreadMessages as sweepPendingMessages } from '@nessie/db'
import { recoverUnstartedCoreRuns } from './core-instruction-recovery.js'
import { recoverClosedLocalRuns } from './local-inference-run-recovery.js'
import { recoverDrainedTicketRuns } from './ticket-drain-recovery.js'

// The claim/pend/drain primitives live in `@nessie/db`
// (`packages/db/src/thread-serialization.ts`) so the API's trigger-dispatch and
// restart paths share the exact same serialization seam. This module re-exports
// them so existing worker call sites (orchestrate, trigger-run, mailbox,
// terminal drain, tests) keep their import path.
export {
  claimThreadRunOrPend,
  drainPendingThreadMessages,
  drainPendingThreadMessagesBestEffort,
  isThreadRunSlotBusy,
  lockThreadRunSlot,
  type ThreadRunClaimOutcome,
} from '@nessie/db'

/** The existing worker progress sweep also restores abandoned preclaim source reads. */
export const sweepPendingThreadMessages = async (
  prisma: PrismaClient, options: Parameters<typeof sweepPendingMessages>[1] = {},
): Promise<number> => {
  await recoverUnstartedCoreRuns(prisma, options.limit ?? 20)
  return sweepPendingMessages(prisma, options)
}

// Resume stranded runs before draining messages left behind by a crash or
// cancellation. A failed recovery check must not suppress the next one.
export function startThreadProgressSweep(prisma: PrismaClient, ring: EncryptionKeyRingInput, signal: AbortSignal) {
  let busy = false
  const page = {}
  return setInterval(async () => {
    if (busy || signal.aborted) return
    busy = true
    try {
      await recoverClosedLocalRuns(prisma, ring).catch(error => {
        console.error('[worker.pending-batch-sweep] local recovery failed', error)
      })
      await recoverDrainedTicketRuns(prisma, ring, page).catch(() => {
        console.error('[worker.pending-batch-sweep] could not check interrupted ticket deliveries')
      })
      await sweepPendingThreadMessages(prisma, { limit: 20 })
    } catch (error) {
      console.error('[worker.pending-batch-sweep] failed', error)
    } finally {
      busy = false
    }
  }, 10_000)
}

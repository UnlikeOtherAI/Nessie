import type { PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { sweepPendingThreadMessages as sweepPendingMessages } from '@nessie/db'
import { recoverUnstartedCoreRuns } from './core-instruction-recovery.js'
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

/** Use the progress sweep to recover interrupted deliveries before draining pending messages. */
export const sweepPendingThreadMessages = async (
  prisma: PrismaClient, options: Parameters<typeof sweepPendingMessages>[1] = {},
  ring?: EncryptionKeyRingInput,
): Promise<number> => {
  await recoverUnstartedCoreRuns(prisma, options.limit ?? 20)
  await recoverDrainedTicketRuns(prisma, ring, options.limit ?? 20).catch(() => {
    console.error('[worker.pending-batch-sweep] could not check interrupted ticket deliveries')
  })
  return sweepPendingMessages(prisma, options)
}

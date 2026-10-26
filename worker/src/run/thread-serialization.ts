import type { PrismaClient } from '@prisma/client'
import { sweepPendingThreadMessages as sweepPendingMessages } from '@nessie/db'
import { recoverUnstartedCoreRuns } from './core-instruction-recovery.js'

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

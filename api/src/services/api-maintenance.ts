import type { PrismaClient } from '@prisma/client'
import { withSweepLock, type SweepLockPool } from '@nessie/db'
import type { CloudBrowserDeps } from '@nessie/browser-cloud'

import {
  sweepExpiredAgentCards,
  sweepExpiredTemporaryBrowserLoginCards,
} from './agent-card-sweep.js'
import { sweepExpiredApprovals } from './approvals.js'
import { requestRunCancellation } from './runs.js'
export { runRefreshCredentialSweep } from '../sections/identity/index.js'

/**
 * Horizontal-scaling invariant 2 (docs/standards/horizontal-scaling/overview.md, audit
 * 2.6): these maintenance sweeps had no leader, so every API replica ran each on
 * its own timer — N redundant DELETEs contending on the same rows every
 * minute. Each body is one indivisible pass rather than a batch of
 * independent rows, so the primitive is `withSweepLock`, and the lock names
 * below are the cluster-wide identity of each sweep: they must stay stable,
 * because renaming one is the same as taking no lock at all during a rolling
 * deploy.
 *
 * `withSweepLock` holds a *session* advisory lock on one connection out of a
 * `pg` pool for as long as the body runs, so the pool is a parameter here
 * rather than the Prisma client these bodies write through. The API already
 * owns one — the realtime hub's — and this shares it instead of opening a
 * third pool on the same URL; each sweep borrows a client for the milliseconds
 * its DELETE takes.
 */
const APPROVAL_SWEEP_LOCK = 'api-maintenance:expired-approvals'
const AGENT_CARD_SWEEP_LOCK = 'api-maintenance:expired-agent-cards'

const runApprovalSweep = async (
  prisma: PrismaClient,
  lockPool: SweepLockPool,
): Promise<void> => {
  try {
    await withSweepLock(lockPool, APPROVAL_SWEEP_LOCK, () => sweepExpiredApprovals(prisma))
  } catch {
    console.error('[approval-sweep] Failed to sweep expired approvals')
  }
}

const runAgentCardSweep = async (
  prisma: PrismaClient,
  lockPool: SweepLockPool,
  browserDeps: CloudBrowserDeps,
): Promise<void> => {
  try {
    await withSweepLock(lockPool, AGENT_CARD_SWEEP_LOCK, async () => {
      await sweepExpiredTemporaryBrowserLoginCards(browserDeps, async (input) => {
        await requestRunCancellation(prisma, {
          cancelledByUserId: input.userId,
          organizationId: input.organizationId,
          runId: input.runId,
        })
      })
      await sweepExpiredAgentCards(prisma)
    })
  } catch {
    console.error('[agent-card-sweep] Failed to expire lapsed cards')
  }
}

/** Start bounded API housekeeping and return one shutdown callback. */
export const startApiMaintenance = (
  prisma: PrismaClient,
  lockPool: SweepLockPool,
  browserDeps: Pick<CloudBrowserDeps, 'clientFactory' | 'connect' | 'encryptionSecret' | 'resolveSecret'>,
): (() => void) => {
  const approvalInterval = setInterval(() => {
    void runApprovalSweep(prisma, lockPool)
  }, 60_000)
  const agentCardInterval = setInterval(() => {
    void runAgentCardSweep(prisma, lockPool, { ...browserDeps, prisma })
  }, 60_000)
  return () => {
    clearInterval(agentCardInterval)
    clearInterval(approvalInterval)
  }
}

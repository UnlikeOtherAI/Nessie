import { sweepArchiveStaging } from './knowledge-archive-extraction.js'
import { sweepWorkflowExecutionIdentityFailures } from './workflow-execution-recovery.js'
import { createMaintenanceTimers } from './maintenance-timers.js'
import { sweepAppConnectionContinuations } from './app-connection-continuation.js'
import type { PrismaClient } from '@prisma/client'
import type { FileService, HumanAuthorityAdmission } from '@nessie/runtime'
import { cleanupTicketCommentPublications, sweepQueuedWorkflowRuns } from '@nessie/team-admin'
import { withSweepLock, type SweepLockPool } from '@nessie/db'
import { fenceExpiredSubscriptionRefreshes, sweepSubscriptionVaultTombstones,
  type SubscriptionSecretStore } from '@nessie/model-subscriptions'
import { sweepExpiredSubscriptionDeviceStates } from './model-subscription-device-state.js'

import { sweepExpiredAgentCards } from './agent-card-sweep.js'
import { sweepApprovalEffects } from './approval-effect-delivery.js'
import type { ApprovalEffectServices } from './approval-effects.js'
import { sweepExpiredApprovals } from './approvals.js'
import { sweepStalePushSurfacePresence } from './push-surface-presence.js'
import { sweepExpiredUoaSessionCredentials } from './refresh-session-management.js'
import { sweepExpiredLocalInferenceTransport } from './local-inference-transport-sweep.js'
import { sweepExpiredCustomerImports } from './comms/customer-import/cleanup.js'
import { sweepExpiredImportSourceSessions } from './comms/import-sources/sessions.js'
import { sweepExecutorPairingCodes } from '@nessie/executor-manage'
import { executorPairingAudit } from './executor-pairing-audit.js'
import { sweepAgentAuthorizations } from './mcp-agent/authorization-sweep.js'
import { sweepExpiredCrmCreateChallenges } from './comms/crm-records/create-attempt-cleanup.js'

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
const RECOVERY_SWEEP_LOCK = 'api-maintenance:workflow-approval-recovery'
const AGENT_CARD_SWEEP_LOCK = 'api-maintenance:expired-agent-cards'
const REFRESH_CREDENTIAL_SWEEP_LOCK = 'api-maintenance:expired-uoa-session-credentials'
const PUSH_SURFACE_SWEEP_LOCK = 'api-maintenance:stale-push-surface-presence'
const LOCAL_INFERENCE_TRANSPORT_SWEEP_LOCK = 'api-maintenance:expired-local-inference-transport'

const runApprovalSweep = async (
  prisma: PrismaClient,
  lockPool: SweepLockPool,
  fileService?: FileService,
  realtime?: CardSweepRealtime,
): Promise<void> => {
  try {
    await withSweepLock(lockPool, APPROVAL_SWEEP_LOCK, async () => {
      await sweepExpiredApprovals(prisma)
      await sweepExpiredCrmCreateChallenges(prisma)
      if (fileService) {
        try { await sweepArchiveStaging(prisma, fileService) } catch {
          console.error('[document-cleanup] Failed to retire expired archive staging')
        }
        try { await fileService.retryFileDeletions() } catch {
          console.error('[document-cleanup] Failed to retry attachment deletion')
        }
      }
      if (fileService) await cleanupTicketCommentPublications(prisma, fileService, new Date(), realtime?.realtimeHub)
    })
  } catch {
    console.error('[approval-sweep] Failed to sweep expired approvals')
  }
}

/** Recovery holds a different lock/timer, so failed effects never delay expiry. */
const runRecoverySweep = async (prisma: PrismaClient, lockPool: SweepLockPool,
  humanAuthority?: HumanAuthorityAdmission, effects?: ApprovalEffectServices,
  subscriptionSecrets: SubscriptionSecretStore | null = null): Promise<void> => {
  try {
    await withSweepLock(lockPool, RECOVERY_SWEEP_LOCK, async () => {
      const sweeps: Array<readonly [string, () => Promise<void>]> = [
        ['workflow queue', () => sweepQueuedWorkflowRuns(prisma)],
        ['workflow identity', () => sweepWorkflowExecutionIdentityFailures(prisma)],
        ['approval effects', () => sweepApprovalEffects(prisma, humanAuthority, effects)],
        ['personal subscriptions', async () => {
          const deps = { prisma, secretStore: subscriptionSecrets }
          await fenceExpiredSubscriptionRefreshes(deps, 50)
          await sweepExpiredSubscriptionDeviceStates(deps, 50)
          await sweepSubscriptionVaultTombstones(deps, { limit: 50 })
        }],
      ]
      for (const [label, sweep] of sweeps) {
        try { await sweep() } catch { console.error('[recovery-sweep] failed', label) }
      }
    })
  } catch { console.error('[recovery-sweep] Failed to acquire recovery sweep lock') }
}

export const runRefreshCredentialSweep = async (
  prisma: PrismaClient,
  lockPool: SweepLockPool,
  initial = false,
): Promise<void> => {
  try {
    await withSweepLock(lockPool, REFRESH_CREDENTIAL_SWEEP_LOCK, () =>
      sweepExpiredUoaSessionCredentials(prisma))
  } catch {
    console.error(
      initial
        ? '[refresh-credential-sweep] Initial credential cleanup failed'
        : '[refresh-credential-sweep] Failed to erase expired credentials',
    )
  }
}

/** What the card sweep tells a room after it expires a card or ends a run. */
type CardSweepRealtime = Omit<Parameters<typeof sweepExpiredAgentCards>[0], 'prisma'>

const runAgentCardSweep = async (
  prisma: PrismaClient,
  lockPool: SweepLockPool,
  realtime: CardSweepRealtime,
  humanAuthority?: HumanAuthorityAdmission,
): Promise<void> => {
  try {
    await withSweepLock(lockPool, AGENT_CARD_SWEEP_LOCK, async () => {
      await sweepExpiredAgentCards({ ...realtime, prisma })
      await sweepAppConnectionContinuations(prisma, { ...realtime, prisma }, humanAuthority)
    })
  } catch {
    console.error('[agent-card-sweep] Failed to expire lapsed cards')
  }
}

const runPushSurfaceSweep = async (
  prisma: PrismaClient,
  lockPool: SweepLockPool,
): Promise<void> => {
  try {
    await withSweepLock(lockPool, PUSH_SURFACE_SWEEP_LOCK, () =>
      sweepStalePushSurfacePresence(prisma))
  } catch {
    console.error('[push-surface-sweep] Failed to remove stale push surfaces')
  }
}

const runLocalInferenceTransportSweep = async (
  prisma: PrismaClient,
  lockPool: SweepLockPool,
): Promise<void> => {
  try {
    await withSweepLock(lockPool, LOCAL_INFERENCE_TRANSPORT_SWEEP_LOCK, () =>
      sweepExpiredLocalInferenceTransport(prisma))
  } catch {
    console.error('[local-inference-sweep] Failed to erase expired transport data')
  }
}

export const runCustomerImportSweep = async (prisma: PrismaClient, lockPool: SweepLockPool): Promise<void> => {
  try {
    await withSweepLock(lockPool, 'api-maintenance:expired-customer-imports', async () => {
      await sweepExpiredCustomerImports(prisma)
      // The sign-ins an import read through lapse with it: their tokens are erased in the same pass.
      await sweepExpiredImportSourceSessions(prisma)
    })
  } catch { console.error('[customer-import-sweep] Failed to erase expired staging') }
}

/** Retires lapsed pairings and deletes code rows past their retention window. */
export const runExecutorPairingCodeSweep = async (prisma: PrismaClient, lockPool: SweepLockPool): Promise<void> => {
  try {
    await withSweepLock(lockPool, 'api-maintenance:expired-executor-pairing-codes', () =>
      sweepExecutorPairingCodes(prisma, executorPairingAudit))
  } catch { console.error('[executor-pairing-sweep] Failed to retire expired pairing codes') }
}

/** Deletes lapsed MCP pairing requests and OAuth clients that never connected. */
export const runAgentAuthorizationSweep = async (prisma: PrismaClient, lockPool: SweepLockPool): Promise<void> => {
  try {
    await withSweepLock(lockPool, 'api-maintenance:expired-agent-authorizations', () =>
      sweepAgentAuthorizations(prisma))
  } catch { console.error('[agent-authorization-sweep] Failed to delete lapsed pairing requests') }
}

/** Start bounded API housekeeping and return one shutdown callback. */
export const startApiMaintenance = (
  prisma: PrismaClient,
  lockPool: SweepLockPool,
  cardRealtime: CardSweepRealtime,
  fileService?: FileService,
  humanAuthority?: HumanAuthorityAdmission,
  effects?: ApprovalEffectServices,
  subscriptionSecrets: SubscriptionSecretStore | null = null,
): (() => Promise<void>) => {
  const timers = createMaintenanceTimers()
  timers.every(60_000, () => runApprovalSweep(prisma, lockPool, fileService, cardRealtime))
  timers.every(60_000, () => runRecoverySweep(prisma, lockPool, humanAuthority, effects, subscriptionSecrets))
  if (fileService) timers.every(60_000, async () => {
    try {
      await withSweepLock(lockPool, 'api-maintenance:public-object-cleanup', () =>
        fileService.retryPublicObjectDeletions())
    } catch { console.error('[public-object-cleanup] Sweep failed') }
  })
  timers.every(60_000, () => runAgentCardSweep(prisma, lockPool, cardRealtime, humanAuthority))
  timers.every(5 * 60_000, () => runRefreshCredentialSweep(prisma, lockPool))
  timers.every(5 * 60_000, () => runPushSurfaceSweep(prisma, lockPool))
  timers.every(5 * 60_000, () => runLocalInferenceTransportSweep(prisma, lockPool))
  timers.every(60_000, () => runCustomerImportSweep(prisma, lockPool))
  timers.every(5 * 60_000, () => runExecutorPairingCodeSweep(prisma, lockPool))
  timers.every(60 * 60_000, () => runAgentAuthorizationSweep(prisma, lockPool))
  return timers.stop
}

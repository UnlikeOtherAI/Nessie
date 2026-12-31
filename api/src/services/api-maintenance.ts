import type { ApiSectionName } from '../contracts/api-sections.js'
import { reconcileParkedCards } from '@nessie/worker/parked-card'
import { sweepWorkflowExecutionIdentityFailures } from './workflow-execution-recovery.js'
import { sweepVoiceTranscripts, type VoiceRecoveryDeps } from './voice/voice-transcript-recovery.js'
import { createMaintenanceTimers } from './maintenance-timers.js'
import { sweepAppConnectionContinuations } from './app-connection-continuation.js'
import { captureApiFault } from '../lib/api-faults.js'
import type { PrismaClient } from '@prisma/client'
import type { FileService, HumanAuthorityAdmission } from '@nessie/runtime'
import { cleanupTicketCommentPublications, sweepQueuedWorkflowRuns } from '@nessie/team-admin'
import { withSweepLock, type SweepLockPool } from '@nessie/db'

import { sweepExpiredAgentCards } from './agent-card-sweep.js'
import { sweepApprovalEffects } from './approval-effect-delivery.js'
import type { ApprovalEffectServices } from './approval-effects.js'
import { sweepExpiredApprovals } from './approvals.js'
import { sweepStalePushSurfacePresence } from './push-surface-presence.js'
import { sweepExpiredUoaSessionCredentials } from './refresh-session-management.js'
import { sweepExpiredLocalInferenceTransport } from './local-inference-transport-sweep.js'
import { sweepExpiredCustomerImports } from './comms/customer-import/cleanup.js'
import { sweepExpiredImportSourceSessions } from './comms/import-sources/sessions.js'
import { sweepExecutorPairingCodes, sweepT3Broker } from '@nessie/executor-manage'
import { executorPairingAudit } from './executor-pairing-audit.js'
import { sweepAgentAuthorizations } from './mcp-agent/authorization-sweep.js'
import { sweepExpiredCrmCreateChallenges } from './comms/crm-records/create-attempt-cleanup.js'
import { sweepExpiredNativeDeltaSnapshots } from '../lib/native-delta/store.js'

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
      if (fileService) await cleanupTicketCommentPublications(prisma, fileService, new Date(), realtime?.realtimeHub)
    })
  } catch (error) {
    captureApiFault(error, 'maintenance', 'expired_approvals_sweep_failed')
    console.error('[approval-sweep] Failed to sweep expired approvals')
  }
}

/** Recovery holds a different lock/timer, so failed effects never delay expiry. */
const runRecoverySweep = async (prisma: PrismaClient, lockPool: SweepLockPool,
  humanAuthority?: HumanAuthorityAdmission, effects?: ApprovalEffectServices): Promise<void> => {
  try {
    await withSweepLock(lockPool, RECOVERY_SWEEP_LOCK, async () => {
      const sweeps: Array<readonly [string, () => Promise<void>]> = [
        ['workflow queue', () => sweepQueuedWorkflowRuns(prisma)],
        ['workflow identity', () => sweepWorkflowExecutionIdentityFailures(prisma)],
        ['approval effects', () => sweepApprovalEffects(prisma, humanAuthority, effects)],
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
    await withSweepLock(lockPool, REFRESH_CREDENTIAL_SWEEP_LOCK, async () => {
      await sweepExpiredUoaSessionCredentials(prisma)
      const expired = { expiresAt: { lte: new Date() } }
      await prisma.debugLoginRoute.deleteMany({ where: expired })
      await prisma.homeWidgetFeed.deleteMany({ where: expired })
      await prisma.homeWidgetDesign.deleteMany({ where: expired })
      await prisma.mailboxShareRequest.deleteMany({ where: expired })
      await prisma.gmailMailboxTransfer.deleteMany({ where: expired })
      await sweepExpiredNativeDeltaSnapshots(prisma)
    })
  } catch (error) {
    captureApiFault(error, 'maintenance', 'expired_refresh_credentials_sweep_failed')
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
      await reconcileParkedCards(prisma, humanAuthority)
      await sweepExpiredAgentCards({ ...realtime, prisma })
      await sweepAppConnectionContinuations(prisma, { ...realtime, prisma }, humanAuthority)
    })
  } catch (error) {
    captureApiFault(error, 'maintenance', 'expired_agent_cards_sweep_failed')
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
  } catch (error) {
    captureApiFault(error, 'maintenance', 'stale_push_surfaces_sweep_failed')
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
  } catch (error) {
    captureApiFault(error, 'maintenance', 'expired_local_inference_transport_sweep_failed')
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
  sections: ReadonlySet<ApiSectionName> | null = null,
  voice?: VoiceRecoveryDeps,
): (() => Promise<void>) => {
  const timers = createMaintenanceTimers()
  const schedule = (owner: ApiSectionName, ms: number, run: () => Promise<void>) => {
    if (!sections || sections.has(owner)) timers.every(ms, run)
  }
  if (voice) schedule('messaging', 30_000, () => sweepVoiceTranscripts(voice, console))
  schedule('executors', 15_000, async () => {
    await withSweepLock(lockPool, 'api-maintenance:t3-broker', () => sweepT3Broker(prisma))
  })
  schedule('workflows', 60_000, () => runApprovalSweep(prisma, lockPool, fileService, cardRealtime))
  schedule('workflows', 60_000, () => runRecoverySweep(prisma, lockPool, humanAuthority, effects))
  schedule('agents', 60_000, () => runAgentCardSweep(prisma, lockPool, cardRealtime, humanAuthority))
  schedule('identity', 5 * 60_000, () => runRefreshCredentialSweep(prisma, lockPool))
  schedule('identity', 5 * 60_000, () => runPushSurfaceSweep(prisma, lockPool))
  schedule('inference', 5 * 60_000, () => runLocalInferenceTransportSweep(prisma, lockPool))
  schedule('comms', 60_000, () => runCustomerImportSweep(prisma, lockPool))
  schedule('executors', 5 * 60_000, () => runExecutorPairingCodeSweep(prisma, lockPool))
  schedule('integrations', 60 * 60_000, () => runAgentAuthorizationSweep(prisma, lockPool))
  return timers.stop
}

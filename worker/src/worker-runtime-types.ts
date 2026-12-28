import { loadConfig } from '@nessie/config'
import { type CloudBrowserDeps } from '@nessie/browser-cloud'
import {
  createDeepSignalMcpIdentityServiceFromEnv,
  createFileService,
  createLedgerIdentityServiceFromEnv,
  createModelClient,
  createPgPool,
  PgQueueProvider,
  PgRealtimeTransport,
  type EncryptionKeyRingInput,
  type LocalInferenceFrameChannel,
  type PgListener,
  type UoaAssuranceResolver,
  type HumanAuthorityAdmission,
} from '@nessie/runtime'
import { getPrismaClient } from '@nessie/db'
import { createSubscriptionSecretStoreFromEnv } from '@nessie/model-subscriptions'
import { executeRunJob } from './run/execute.js'
import type { DeepCrmConnection } from './run/deepcrm-transport.js'
import type { TeamDataConnections } from '@nessie/team-data'

export type WorkerConfig = ReturnType<typeof loadConfig>
type RunDependencies = Parameters<typeof executeRunJob>[0]

export type WorkerCoreSubscriptionDeps = {
  clientsIdentityOperation?: RunDependencies['clientsIdentityOperation']
  abortSignal: AbortSignal
  cloudBrowser: CloudBrowserDeps
  config: WorkerConfig
  deepSignalMcpIdentity: ReturnType<typeof createDeepSignalMcpIdentityServiceFromEnv>
  deepCrm: DeepCrmConnection
  uoaAssuranceResolver?: UoaAssuranceResolver
  // Required: built once in `startWorker` and handed to every registration. Left
  // optional, a registration that was not given it re-admitted every saved UOA
  // source with nothing and paused it as `required` (Clients, 2026-11-23).
  humanAuthorityAdmission: HumanAuthorityAdmission
  personDisplays: import('@nessie/team-admin').LivePersonDisplayResolver
  encryptionKeyRing: EncryptionKeyRingInput
  fileService: ReturnType<typeof createFileService>
  ledgerIdentity: ReturnType<typeof createLedgerIdentityServiceFromEnv>
  // Where a local-device dispatch receives its frames, and the listener it
  // waits on; both built once per process in `index.ts`.
  localInferenceFrames: LocalInferenceFrameChannel
  mcpSecrets: RunDependencies['mcpSecrets']
  modelClient: ReturnType<typeof createModelClient>
  pgListener: PgListener
  pool: ReturnType<typeof createPgPool>
  prisma: ReturnType<typeof getPrismaClient>
  queueProvider: PgQueueProvider
  realtimeTransport: PgRealtimeTransport
  /** `NESSIE_WORKER_RUN_CONCURRENCY`: runs and engagement decisions held at once. */
  runConcurrency: number
  runnerLabelPrefix: string
  subscribe: PgQueueProvider['subscribe']
  subscriptionSecrets: ReturnType<typeof createSubscriptionSecretStoreFromEnv>
  /** This process's team-database connections, closed in the drain. */
  teamData: TeamDataConnections
}

export type WorkerIntegrationSubscriptionDeps = Pick<
  WorkerCoreSubscriptionDeps,
  'personDisplays' | 'humanAuthorityAdmission' | 'uoaAssuranceResolver' | 'abortSignal' | 'config' | 'encryptionKeyRing' | 'fileService' | 'modelClient' | 'ledgerIdentity' | 'pool' | 'prisma' | 'realtimeTransport' | 'runnerLabelPrefix' | 'subscribe'
>

export type WorkerSweepDeps = Pick<
  WorkerCoreSubscriptionDeps,
  'personDisplays' | 'humanAuthorityAdmission' | 'uoaAssuranceResolver' | 'abortSignal' | 'pgListener' | 'cloudBrowser' | 'encryptionKeyRing' | 'modelClient' | 'pool' | 'prisma' | 'realtimeTransport' | 'runnerLabelPrefix'
> & { automaticMembershipEnabled: boolean }

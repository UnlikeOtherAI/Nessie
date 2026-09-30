import { loadConfig } from '@nessie/config'
import { type CloudBrowserDeps } from '@nessie/browser-cloud'
import {
  createDeepSignalMcpIdentityServiceFromEnv,
  createFileService,
  createLedgerIdentityServiceFromEnv,
  createModelClient,
  createWorkerControlServices,
  createPgPool,
  PgQueueProvider,
  PgRealtimeTransport,
  type EncryptionKeyRingInput,
} from '@nessie/runtime'
import { getPrismaClient } from '@nessie/db'
import { createSubscriptionSecretStoreFromEnv } from '@nessie/model-subscriptions'
import { executeRunJob } from './run/execute.js'
import type { WorkerDispatchRuntime } from './sweeps/runtime.js'
import type { DeepCrmConnection } from './run/deepcrm-transport.js'

export type WorkerConfig = ReturnType<typeof loadConfig>
type RunDependencies = Parameters<typeof executeRunJob>[0]

export type WorkerCoreSubscriptionDeps = {
  abortSignal: AbortSignal
  dispatchRuntime: WorkerDispatchRuntime
  controlServices: ReturnType<typeof createWorkerControlServices>
  subscribeControlTick: PgQueueProvider['subscribeControlTick']
  cloudBrowser: CloudBrowserDeps
  config: WorkerConfig
  deepSignalMcpIdentity: ReturnType<typeof createDeepSignalMcpIdentityServiceFromEnv>
  deepCrm: DeepCrmConnection
  encryptionKeyRing: EncryptionKeyRingInput
  fileService: ReturnType<typeof createFileService>
  ledgerIdentity: ReturnType<typeof createLedgerIdentityServiceFromEnv>
  mcpSecrets: RunDependencies['mcpSecrets']
  modelClient: ReturnType<typeof createModelClient>
  pool: ReturnType<typeof createPgPool>
  prisma: ReturnType<typeof getPrismaClient>
  queueProvider: PgQueueProvider
  realtimeTransport: PgRealtimeTransport
  subscribe: PgQueueProvider['subscribe']
  subscriptionSecrets: ReturnType<typeof createSubscriptionSecretStoreFromEnv>
}

export type WorkerIntegrationSubscriptionDeps = Pick<
  WorkerCoreSubscriptionDeps,
  'abortSignal' | 'config' | 'encryptionKeyRing' | 'fileService' | 'prisma' | 'realtimeTransport' | 'subscribe' | 'subscribeControlTick' | 'dispatchRuntime'
>

export type WorkerSweepDeps = WorkerCoreSubscriptionDeps & { automaticMembershipEnabled: boolean }

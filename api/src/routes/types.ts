import type { SubscriptionSecretStore } from '@nessie/model-subscriptions'
import type { SessionFilesTransport } from '@nessie/executor-manage'
import type { PrismaClient } from '@prisma/client'
import type {
  DeepCrmMcpIdentityService,
  DeepSignalMcpIdentityService,
  DeepTestClient,
  DeepTestIdentityService,
  FileService,
  LedgerIdentityService,
  DecisionModelClient,
  ModelClient,
  UoaDeepTestComplianceClient,
  UoaOrgRequestDeps,
} from '@nessie/runtime'
import type { CaptureConfig } from '@nessie/memory'
import type { LifecycleState } from '../lifecycle.js'
import type { createRealtimeHub } from '../realtime/hub.js'
import type { createThoughtService } from '../services/thoughts.js'
import type { LocalInferenceRelayHub } from '../services/local-inference-wake.js'
import type { ExecutorDaemonWakeHub } from '../services/executor-daemon-wake.js'
import type { DeepCrmAnnounceDeps, SecretStore } from '@nessie/mcp-manage'
import type { ServerContext } from '../lib/server-context.js'
import type { LivePersonDisplayResolver, RecipientDomainDeps, UoaRosterDeps } from '@nessie/team-admin'
import type { UoaIdentityDirectory } from '../services/uoa-identity-directory.js'
import type { SiteAgentDecisionClient } from '../services/site-agent-decision-client.js'
import type { SiteAgentPilotConfig } from '../services/site-agent-pilot-config.js'
import type { TeamDataConnections } from '@nessie/team-data'

export type RealtimeHub = Awaited<ReturnType<typeof createRealtimeHub>>

export type ThoughtService = ReturnType<typeof createThoughtService>

/**
 * Everything a per-domain route module needs. Constructed once in `buildApp`
 * from the shared `ServerContext` (config/prisma/auth helpers) plus the
 * resources created inside `buildApp` itself (realtime hub, model client,
 * memory/thought services). Each `register<Domain>Routes(app, deps)` closes over
 * exactly this object — replacing the implicit closures the handlers used while
 * inlined in `index.ts`. Behaviour is unchanged.
 */
export type RouteDeps = ServerContext & RecipientDomainDeps & {
  /** Unbound until the canonical signed T3 resource broker is integrated. */
  sessionFilesTransport?: SessionFilesTransport
  prisma: PrismaClient
  deepCrmRosterTransport?: DeepCrmAnnounceDeps['rosterTransport']
  payrollRosterTransport?: Pick<UoaRosterDeps, 'fetchImpl' | 'resolveHost'>
  personDisplays: LivePersonDisplayResolver
  uoaIdentityDirectory: UoaIdentityDirectory
  /** Application-owned transport for pairing/step-up UOA requests, never request input. */
  executorAuthorityTransport?: UoaOrgRequestDeps
  /**
   * This server's own shutdown state, read by the health routes: once a drain
   * starts, `/api/health/ready` answers 503 and the load balancer stops sending
   * new work here (`src/lifecycle.ts`). Threaded through the deps rather than
   * kept in a module variable — see `LifecycleState`.
   */
  lifecycle: LifecycleState
  realtimeHub: RealtimeHub
  sharedModelClient: ModelClient | null
  siteAgentDecisionClient?: SiteAgentDecisionClient | null
  messageMemoryCaptureConfig: CaptureConfig | null
  thoughtService: ThoughtService | null
  ledgerIdentity: LedgerIdentityService | null
  decisionClient?: DecisionModelClient
  siteAgentPilot?: SiteAgentPilotConfig | null
  siteAgentFrameOrigin?: string | null
  deepSignalMcpIdentity: DeepSignalMcpIdentityService | null
  /**
   * Nessie's DeepCRM caller (app key + UOA delegation + signed context), null
   * when this deployment holds no DeepCRM app key. Optional so a test that
   * never reaches DeepCRM need not build one.
   */
  deepCrmMcpIdentity?: DeepCrmMcpIdentityService | null
  deepTestIdentity?: DeepTestIdentityService | null
  deepTestClient?: DeepTestClient | null
  uoaDeepTestCompliance?: UoaDeepTestComplianceClient | null
  // Single chokepoint for all blob file work (store/stream/delete + accounting).
  fileService: FileService
  /**
   * Vault access for personal model subscriptions. Null when the deployment has
   * not configured the dedicated subscription vault project, which makes the
   * settings surface say so plainly rather than offer a link button that cannot
   * store anything.
   */
  subscriptionSecrets?: SubscriptionSecretStore | null
  /**
   * Encrypted store for user-provided connector credentials, minting
   * `secret_mcp_` refs. Shared with the instance-secret route so a secret
   * typed into an agent card lands exactly where one typed into the
   * connector UI does.
   */
  mcpSecretStore: SecretStore
  /**
   * This replica's local-inference transport: the host sockets and worker
   * channels it holds, its frame watch table, and the listener-driven pushes.
   * One per built app, never module state (`services/local-inference-wake.ts`).
   */
  localInferenceRelay: LocalInferenceRelayHub
  /**
   * This replica's daemon doorbells: the executor sockets it holds and the
   * listener that wakes them (`services/executor-daemon-wake.ts`).
   */
  executorDaemonWake: ExecutorDaemonWakeHub
  /** This process's team-database connections (docs/plans/2026-11-17-team-databases/storage.md). */
  teamData: TeamDataConnections
}

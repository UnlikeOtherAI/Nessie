import { type Prisma, PrismaClient } from '@prisma/client'
export * from './agent-mailbox-scope.js'

export {
  buildCanonicalAuditPayload,
  computeEntryHash,
  stableStringify,
  verifyAuditChain,
  writeAuditEntry,
  writeAuditEntryInTransaction,
  type AuditActorType,
  type AuditChainVerification,
  type AuditEntryInput,
  type AuditOutcome,
} from './audit-chain.js'

export {
  enqueueOrchestrateDecide,
  enqueueQueueJob,
  enqueueRunExecution,
  notifyQueueTopic,
  QUEUE_NOTIFY_CHANNEL,
} from './queue.js'
export {
  loadMailboxDeliveryStep,
  mailboxDeliveryRunSource,
  recordMailboxDeliveryRun,
  WORKFLOW_STEP_SUSPEND_DEADLINE_MS,
  type MailboxDeliveryStep,
} from './mailbox-delivery-run.js'
export {
  claimMessageEmbeddingInTransaction,
  messageContentHash,
  type MessageEmbeddingClaimInput,
} from './message-embedding-claim.js'
export {
  claimTaskEmbeddingInTransaction,
  taskContentHash,
  taskSearchContent,
  type TaskEmbeddingClaimInput,
  type TaskSearchText,
} from './task-embedding-claim.js'
export {
  conversableSiteAgentFilter,
  agentInSelectedTeamWhere,
  agentWorkingInTeamWhere,
  buildAgentVisibilityWhere,
  buildOwnedAgentWhere,
  buildVisibleAgentWhere,
  listVisibleAgentIdsForUser,
  type AgentVisibilityScope,
  type VisibleAgentWhereInput,
} from './agent-visibility.js'
export {
  visibleKnowledgeSpaceWhere,
  type VisibleKnowledgeSpaceWhereInput,
} from './knowledge-space-visibility.js'
export {
  agentInTeamWhere,
  approvalInTeamWhere,
  workflowInstallationInTeamWhere,
  channelInTeamWhere,
  channelRoomTeamId,
  isSelectedTeam,
  knowledgeSpaceInTeamWhere,
  NO_SELECTED_TEAM_ID,
  projectInTeamWhere,
  projectOwningTeamId,
  resolveChannelOwningTeamId,
  resolveKnowledgeSpaceTeamId,
  resolveOrganizationHomeTeamId,
  selectedTeamIdOf,
  taskInTeamWhere,
  teamContentProjectWhere,
} from './team-scope.js'
export { CLIENTS_ATTENTION_PAUSE_REASONS, visibleUserAlertWhere } from './user-alerts.js'
export type { UserAlertReaderAuthority } from './user-alert-authority.js'
export {
  withSweepLock,
  type SweepLockClient,
  type SweepLockOptions,
  type SweepLockOutcome,
  type SweepLockPool,
} from './sweep-lock.js'

export {
  clearRateLimitWindows,
  countRateLimitHit,
  pruneRateLimitWindows,
  rateLimitKeyHash,
  rateLimitWindowStart,
  summarizeRateLimitWindows,
  takeRateLimitSlot,
  type FixedWindowRule,
  type RateLimitSlot,
  type RateLimitWindowHit,
  type RateLimitWindowStore,
  type RateLimitWindowSummary,
} from './rate-limit-window.js'

export {
  claimThreadRunOrPend,
  drainPendingThreadMessages,
  drainPendingThreadMessagesBestEffort,
  isThreadRunSlotBusy,
  lockThreadRunSlot,
  purposeDrainsAlone,
  sweepPendingThreadMessages,
  type ThreadRunClaimOutcome,
} from './thread-serialization.js'
export {
  claimSteeringInputs,
  claimSteeringMessages,
  dropWaitingSteeringInputs,
  findSteeringCandidates,
  recordSteeringInputChunk,
  steeredMessageIdsOfRun,
  type ChatSteeringCandidate,
  type SteeringCandidate,
  type SteeringSlot,
  type ThoughtSteeringCandidate,
} from './thread-steering.js'
export { RUN_PAUSED_EVENT } from './thread-run-claim.js'

export {
  ACTIVE_RUN_STATUSES,
  EXECUTOR_TAKEOVER_MS,
  executorLiveSql,
  linkedRunJobLiveSql,
  queueJobLiveSql,
  RUN_CREDIT_BUDGET_PREPARATION_KEY_PREFIX,
  RUN_RECOVERY_PREDICATES,
  RUN_STOP_DEADLINE_INTERVAL,
  RUN_STOP_DEADLINE_MS,
  RUN_WAIT_KINDS,
  runCancelDeadlinePassedSql,
  runCancelRequestedSql,
  runClaimableSql,
  runHasRecoveryPathSql,
  runOrphanedSql,
  runRecoveryPredicateSql,
  runRecoveryRegisteredSql,
  runWaitOpenSql,
  taskSetStarterLiveSql,
  type RunRecoveryPredicate,
  type RunWaitKind,
} from './run-recovery.js'
export {
  claimRunExecution,
  type RunExecutionClaim,
  type RunExecutionClaimOptions,
} from './run-claim.js'
export {
  transitionRunTerminal,
  type RunTerminalGuard,
  type RunTerminalTransactionClient,
  type RunTerminalTransition,
  type RunTerminalTransitionInput,
} from './run-terminal.js'
export {
  readRunInvocationEvidence,
  RUN_INVOCATION_KINDS,
  RUN_INVOCATION_STATES,
  runInvocationEvidenceKey,
  type RunInvocationEvidence,
  type RunInvocationEvidenceKind,
  type RunInvocationKind,
  type RunInvocationRow,
  type RunInvocationSettledState,
  type RunInvocationState,
  type RunInvocationUsage,
} from './run-invocations.js'

// Single source of truth for the Prisma connection across api/, worker/, and the
// seed CLI. A module-scoped singleton means that when the worker runs embedded in
// the API process (local mode), both halves share ONE connection pool instead of
// each opening its own. Importing this module from anywhere in the process yields
// the same client instance.

export type DbClientOptions = {
  /**
   * Max Prisma connection-pool size. Appended to the connection string as
   * `connection_limit`; without it Prisma defaults to `num_cpus * 2 + 1`.
   */
  connectionLimit?: number
  /** Prisma log levels. Defaults to warnings + errors. */
  log?: Prisma.LogLevel[]
}

let client: PrismaClient | null = null

const withConnectionLimit = (url: string, limit: number): string => {
  const parsed = new URL(url)
  parsed.searchParams.set('connection_limit', String(limit))
  return parsed.toString()
}

export const getPrismaClient = (options: DbClientOptions = {}): PrismaClient => {
  if (client) {
    return client
  }

  const url = process.env.DATABASE_URL
  // Typed as the client's default options on purpose. Passed as an object
  // literal, the constructor infers a narrower options type, and assigning
  // that `PrismaClient<{ log: … }>` to the default `PrismaClient` makes the
  // compiler compare every model delegate of both instantiations: 17 s and
  // over a million types in every program that checks this file.
  const clientOptions: Prisma.PrismaClientOptions = {
    log: options.log ?? ['warn', 'error'],
    ...(url && options.connectionLimit
      ? { datasources: { db: { url: withConnectionLimit(url, options.connectionLimit) } } }
      : {}),
  }
  client = new PrismaClient(clientOptions)
  return client
}

export const disconnectPrismaClient = async (): Promise<void> => {
  if (client) {
    await client.$disconnect()
    client = null
  }
}
export { agentRealtimeScopes, teamOrOrganizationScope } from './team-scope.js'
export { mcpInstanceReachWhere, type McpInstanceReach } from './mcp-instance-reach.js'

export { agentBoundProjectWhere } from './agent-binding-access.js'

export { publishPersonalInferenceRunSource } from './run-personal-source.js'

export { admitMessageEmbeddingSourceInTransaction, privateMessageEmbeddingSourcePredicate }
  from './message-embedding-source.js'

export { admitKnowledgeEmbeddingSourceInTransaction, lockKnowledgePageSourcePoliciesInTransaction,
  lockKnowledgeSourcePolicyAgentIdsInTransaction,
  knowledgePageSourcePolicyAgentIdsInTransaction } from './knowledge-embedding-source.js'

export { lockAttachmentOwnershipInTransaction, type AttachmentOwnershipRow } from './attachment-ownership.js'

export { captureRunAuthorityOrigin, readRunAuthorityOrigin, validateRunExecutionOrigin,
  RunAuthorityOriginError } from './run-authority.js'

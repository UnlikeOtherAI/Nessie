export { EXPLICIT_START_DELIVERY, ManualStartAuthorityError, recordManualStartDelivery } from './manual-trigger-delivery.js'
export { admitConversationMessage, conversationDeliveryWhere } from './conversation-message-admission.js'
export { recordChannelPolicyDelivery } from './channel-policy-delivery.js'
export * from './team-section-access.js'
export { readTaskSetAttemptAdmission, recordRunAdmission, runTriggerContributorsAreCurrent, lockRunTriggerContributors, IndependentRunAdmissionError, assertRunAdmission } from './independent-run-admission.js'
export { findTicketWorkRunLineage } from './ticket-work-run-lineage.js'
export { runHasCurrentStartOccurrence } from './run-start-occurrence.js'
export { readTaskSetAttemptOrigin } from './independent-run-admission.js'
export { readTaskSetManualDelivery, readTaskSetRunManualDelivery } from './independent-run-admission.js'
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
  wakeDelayedRunJob,
} from './queue.js'
export { publicEventOccurrenceKey, triggerDeliveryDedupeWhere } from './public-event-occurrence.js'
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
  MESSAGE_PRESENTS_LINK_TYPE,
  projectCreatedMessageTicketLinks,
  replaceMessageTicketLinks,
} from './entity-links.js'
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
  buildTeamReadableAgentWhere,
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
  channelInTeamSql,
  channelRoomTeamId,
  isSelectedTeam,
  knowledgeSpaceInTeamWhere,
  NO_SELECTED_TEAM_ID,
  projectInTeamWhere,
  projectOwningTeamId,
  resolveChannelOwningTeamId,
  resolveKnowledgeSpaceTeamId,
  resolveOrganizationHomeTeamId,
  selectedTeamIdOf, taskSetInTeamWhere,
  taskInTeamWhere,
  teamContentProjectWhere,
} from './team-scope.js'
export { CLIENTS_ATTENTION_PAUSE_REASONS } from './user-alert-clients.js'
export { visibleUserAlertWhere } from './user-alerts.js'
export { isTriggerVisibleTo, privateTriggerOwnerOf, teamTriggerWhere, triggerVisibilityOf,
  visibleTriggerWhere } from './trigger-visibility.js'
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
  transactionOptions?: { maxWait?: number; timeout?: number }
  /**
   * Max Prisma connection-pool size. Appended to the connection string as
   * `connection_limit`; without it Prisma defaults to `num_cpus * 2 + 1`.
   */
  connectionLimit?: number
  /** Prisma log levels. Defaults to warnings + errors. */
  log?: Prisma.LogLevel[]
  /**
   * Told about every operation once it settles: model, operation and wall
   * time including any wait for a pooled connection. Never the arguments,
   * which hold user data. The API and the worker pass `@nessie/runtime`'s
   * `createDatabaseOperationObserver` (Server-Timing `db`, slow-query log).
   */
  onOperation?: (operation: DbOperation) => void
}

export type DbOperation = {
  model: string | undefined
  operation: string
  durationMs: number
}

let client: PrismaClient | null = null

const withConnectionLimit = (url: string, limit: number): string => {
  const parsed = new URL(url)
  parsed.searchParams.set('connection_limit', String(limit))
  return parsed.toString()
}

type AllOperationsExtension = {
  query: {
    $allOperations: (input: {
      model?: string
      operation: string
      args: unknown
      query: (args: unknown) => Promise<unknown>
    }) => Promise<unknown>
  }
}

/**
 * The client with every operation — model calls, raw queries, and those inside
 * a transaction — timed. A query extension runs in the caller's async context,
 * which is what lets the observer attribute a query to the request that made
 * it; Prisma's own `query` log events arrive from the engine outside it.
 *
 * `$extends` is called through a deliberately loose signature and the result
 * typed back as the default client: inferring the extended client's type
 * costs every program that checks this file what the comment in
 * `getPrismaClient` describes. The extension only observes, so the runtime
 * shape is the default client's.
 */
const observeOperations = (
  base: PrismaClient,
  onOperation: (operation: DbOperation) => void,
): PrismaClient => {
  const extend = base.$extends as unknown as (extension: AllOperationsExtension) => unknown
  return extend.call(base, {
    query: {
      $allOperations: async ({ model, operation, args, query }) => {
        const startedAt = performance.now()
        try {
          return await query(args)
        } finally {
          onOperation({ model, operation, durationMs: performance.now() - startedAt })
        }
      },
    },
  }) as PrismaClient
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
    ...(options.transactionOptions ? { transactionOptions: options.transactionOptions } : {}),
    ...(url && options.connectionLimit
      ? { datasources: { db: { url: withConnectionLimit(url, options.connectionLimit) } } }
      : {}),
  }
  const base = new PrismaClient(clientOptions)
  client = options.onOperation ? observeOperations(base, options.onOperation) : base
  return client
}

export const disconnectPrismaClient = async (): Promise<void> => {
  if (client) {
    await client.$disconnect()
    client = null
  }
}
export { agentRealtimeScopes, teamOrOrganizationScope } from './team-scope.js'
export { listCustomConnectorScopes } from './mcp-custom-audience.js'
export { mcpInstanceReachWhere, type McpInstanceReach } from './mcp-instance-reach.js'

export { agentBoundProjectWhere } from './agent-binding-access.js'

export { publishPersonalInferenceRunSource } from './run-personal-source.js'

export { admitMessageEmbeddingSourceInTransaction, privateMessageEmbeddingSourcePredicate }
  from './message-embedding-source.js'

export { admitKnowledgeEmbeddingSourceInTransaction, lockKnowledgePageSourcePoliciesInTransaction,
  lockKnowledgeSourcePolicyAgentIdsInTransaction,
  knowledgePageSourcePolicyAgentIdsInTransaction } from './knowledge-embedding-source.js'

export * from './ticket-session-questions.js'
export * from './ticket-kickoff-withdrawal.js'

export { lockAttachmentOwnershipInTransaction, type AttachmentOwnershipRow } from './attachment-ownership.js'

export { captureRunAuthorityOrigin, readRunAuthorityOrigin, validateRunExecutionOrigin,
  RunAuthorityOriginError } from './run-authority.js'

export { EXECUTOR_HEARTBEAT_FRESHNESS_MS, executorHeartbeatCutoff, executorLocalMcpObservationIsFresh } from './executor-heartbeat.js'
export { readGrantedTicketQuestionReport, TICKET_QUESTION_REPORT_STALE } from './ticket-question-machine-report.js'
export { INITIAL_TRIGGER_LAUNCH_REVISION, lockTriggerLaunchRevision, StaleTriggerLaunchError } from './trigger-launch-revision.js'
export {
  localInferenceHostSequenceScopeKey,
  SYSTEM_CURSOR_GLOBAL_KEY,
  SYSTEM_CURSOR_NAMESPACE,
  type SystemCursorNamespace,
} from './system-cursors.js'
export {
  EPHEMERAL_TOKEN_KIND,
  type EphemeralTokenKind,
} from './ephemeral-auth-tokens.js'
export {
  OPERATION_RECEIPT_GLOBAL_SCOPE_ID,
  OPERATION_RECEIPT_SCOPE,
  outboxAgentMutationScopeId,
  outboxEditOperationKey,
  websiteChatWelcomeClaimOperationKey,
  type OperationReceiptScope,
} from './operation-receipts.js'
export * from './inlined-json.js'

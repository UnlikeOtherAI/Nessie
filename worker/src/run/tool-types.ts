import type { SubscriptionSecretStore } from '@nessie/model-subscriptions'
import type { ChannelSystemType, PrismaClient } from '@prisma/client'
import type { CloudBrowserDeps } from '@nessie/browser-cloud'
import type { MetaGraphClient } from '@nessie/comms-meta'
import type { SecretResolver, SecretStore } from '@nessie/mcp-manage'
import type { CaptureConfig } from '@nessie/memory'
import type { ConsumedSourceSink } from './execute/disclosure-basis.js'
import type { LearnedMemoryService } from './learned-memory.js'
import type { DocumentStreamRecorder } from './execute/document-stream.js'
import type { PageDraftRecorder } from './execute/page-draft.js'
import type { RunContext } from './execute/types.js'
import type { ToolImageRef } from './tool-images.js'
import type {
  ConnectorUsage,
  EncryptionKeyRingInput,
  LedgerIdentityService,
  ModelClient,
  PgListener,
  PgRealtimeTransport,
} from '@nessie/runtime'
import type { AgentPresenceRegistry } from './pa-tools/collaboration-presence-registry.js'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { CommsContactAgentRequest } from '@nessie/schemas'
import type { WatchReport } from './tool-loop-detection.js'

export type ToolExecutionUsage = Omit<ConnectorUsage, 'latencyMs' | 'success'>

/**
 * A tool that opened a durable human-input wait after dispatch: an answerable
 * card or a job access block. Both keep the same run checkpoint until resumed.
 */
export type AgentCardSuspension = { cardId: string } | { accessBlockId: string }
  | { appConnectionRequestId: string } | { workerAssignmentId: string }
  | { kelpieJobId: string }

export type ToolExecutionResult = {
  knowledgeDiscovery?: import('./discovery-continuation.js').KnowledgeDiscovery
  connectorUsage?: ToolExecutionUsage
  /**
   * The tool put the agent's turn into the conversation itself — a card, not a
   * lookup. A run that has done this may legitimately end with no final text,
   * so the empty-output recovery must not read that silence as a provider
   * fault and ask for the answer a second time.
   */
  deliveredToConversation?: boolean
  inputSummary: string
  outputPreview: string
  pendingInput?: AgentCardSuspension
  toolName: string
}

// What the agentic loop receives back from a tool call: a settled result, never
// a throw. Lives here rather than in `tools.ts` so the per-domain dispatchers
// can type themselves without importing the main dispatcher.
export type WorkerEvidenceReceipt = { runId: string; contextKey: string; refs: string[]; count: number }

export type AgenticToolResult = {
  knowledgeDiscovery?: import('./discovery-continuation.js').KnowledgeDiscovery
  workerEvidence?: WorkerEvidenceReceipt
  /** Transient pre-presentation text, committed only through the current work's source-gated evidence writer. */
  originalOutputs?: string[]
  acknowledgeDelivery?: () => void
  connectorUsage?: ToolExecutionUsage
  /**
   * A failure the model fixes by changing its call — a malformed argument, a
   * tool name the server does not have, an answer too large for the lane. It
   * reaches the model like any failure and never counts toward the breaker.
   */
  correctable?: true
  /** See `ToolExecutionResult.deliveredToConversation`. */
  deliveredToConversation?: boolean
  inputSummary: string
  output: string
  pendingInput?: AgentCardSuspension
  /** Present only when the tool rejected its structured arguments. */
  failureKind?: 'invalid_arguments'
  /** What the call created, changed or did not find, for the run's work log; from the tool's own result. */
  workReceipts?: import('./execute/run-work-state.js').WorkReceiptDraft[]
  /**
   * The images the call returned, as the attachments that hold them — refs,
   * never bytes. The loop shows them to the model in one turn after the batch
   * (`tool-images.ts`); `output` names each one.
   */
  imageRefs?: ToolImageRef[]
  success: boolean
  /** A pre-created durable ToolCall used by an executor command. */
  toolCallRecordId?: string
  /**
   * Set by a watch tool (`WATCH_TOOL_NAMES` in `tool-loop-detection.ts`):
   * whether what it waited on moved while it waited, and why it stopped.
   * Waits in a row that saw nothing move earn the loop's no-progress nudge;
   * a repeat of a wait that stopped because the model must act is refused.
   */
  watch?: WatchReport
}

/** What a builtin tool asks the low-cost helper to do; each invocation records it as `work`. */
export type LowCostHelperWork = 'document-research' | 'app-vetting'

export type BuiltinToolRuntimeContext = {
  /**
   * The run's one low-cost helper for builtin tools: the organisation's Low
   * tier, or the run's own model on a personal or local lane. JSON output,
   * admitted like any other provider context. Absent when no helper model is
   * configured.
   */
  lowCostHelper?: (
    work: LowCostHelperWork, messages: import('@nessie/runtime').ProviderMessage[], signal?: AbortSignal,
  ) => Promise<{
    text: string; model: string; provider: string | null
  }>
  /**
   * Jev may read this run's evidence. Not on a personal or local lane, whose
   * evidence stays there, and not where the deployment reaches no Ledger.
   */
  mayClassify?: boolean
  humanAuthorityAdmission?: import('@nessie/runtime').HumanAuthorityAdmission
  personalInferenceConfig?: import('@nessie/config').NessieConfig
  uoaAssuranceResolver?: import('@nessie/runtime').UoaAssuranceResolver
  personDisplays?: import('@nessie/team-admin').LivePersonDisplayResolver
  admittedSkillIds?: readonly string[]
  admittedSkillReleases?: Readonly<Record<string, string>>
  /** Internal transport seam; owner, identity and fresh selected-team checks still run. */
  kelpieAccessDeps?: import('@nessie/runtime').ResolveLiveEntitlementsDeps
  signal?: AbortSignal
  expiresBy?: Date
  subscriptionSecrets?: SubscriptionSecretStore | null
  agentId: string
  agentKind: 'personal_assistant' | 'shared'
  /** Resolved capabilities for truthful catalogue descriptions; never itself an authorization grant. */
  resolvedBuiltinToolIds?: ReadonlySet<string>
  /** Dedicated deployment ring for the tool's durable at-rest credentials. */
  atRestEncryptionKeyRing?: EncryptionKeyRingInput
  actorContext: RunExecuteJobPayload['actorContext']
  /**
   * Private execution capability added only by the authorizer after its
   * one-time Gmail approval proof was consumed. A raw payload token is never
   * authority for the send handler.
   */
  hostedEmailSend?: import('./execute/hosted-email-send.js').HostedEmailSendCapability
  gmailDraftSendApproved?: true
  ticketPublicationReceipt?: import('@nessie/team-admin').TicketPublicationReceipt
  channel: {
    id: string
    organizationId: RunExecuteJobPayload['actorContext']['tenant']['organizationId']
    /** One level of the setting cascade; absent on a channel with no team. */
    teamId?: string | null
    projectId?: string | null
    /** Direct-conversation identity loaded from the channel, never tool arguments. */
    dmKey?: string | null
    /** The run's team (`resolveRunTeamId`): its room's project's team. */
    owningTeamId?: string | null
    systemChannelType?: ChannelSystemType | null
    /** Permanent integrated conversation's owning dashboard, never model supplied. */
    dashboardId?: string | null
  }
  /**
   * Scoped sources the run has consumed so far. Tools that persist content —
   * `send_message`, knowledge-base writes — consult it so a run holding
   * restricted material cannot write that material somewhere unrestricted.
   * Optional so partial test fixtures keep compiling; every real run carries
   * one (`RunContext.consumedSources`). Tools whose write widens the audience
   * (the Outbox, Kelpie, cloud browsers, folder names) refuse when it is
   * absent; older readers treat absent as "nothing consumed".
   */
  consumedSources?: ConsumedSourceSink
  /**
   * The run's live document stream. `kb_document_compose` awaits its own
   * session here before saving, so the file it writes is exactly the document
   * the person watched arrive. Absent in test fixtures and on runs that never
   * streamed one, which simply means no live preview existed.
   */
  documentStream?: DocumentStreamRecorder
  /** The page drafts this run is showing while its design calls are written. Absent in partial fixtures. */
  pageDrafts?: PageDraftRecorder
  /**
   * Browserbase transport plumbing for the `browser_*` builtins: the prisma
   * handle plus the resolver that turns a stored `secret_browserbase_*` ref
   * back into an API key. Optional so partial test fixtures keep compiling;
   * absent means the deployment has no cloud browsing and the tools say so.
   */
  cloudBrowser?: CloudBrowserDeps
  /** The process's team-database connections, for the table tools. Absent in partial fixtures. */
  teamData?: import('@nessie/team-data').TeamDataConnections
  /**
   * Visibility and stewardship select personal or team website sign-ins.
   * Provider credentials are managed once for the installation.
   */
  agentIdentity?: { visibility: 'team' | 'private'; ownerUserId: string | null }
  /** Deployment key ring used only to decrypt an acknowledged executor receipt
   * while preparing a user-owned continuation. It is never model-visible. */
  devCodingToolset?: import('./executor-toolset.js').ExecutorToolset
  executorCommandEncryptionSecret?: EncryptionKeyRingInput
  /**
   * Deployment key ring used only to decrypt a board source's stored credential
   * when a ticket tool writes a change back to its provider. Never
   * model-visible. Optional so partial test fixtures keep compiling; a mirrored
   * ticket then moves locally only, exactly as it did before sources existed.
   */
  boardSourceEncryptionSecret?: EncryptionKeyRingInput
  /**
   * The Graph client `clients_reply` sends through. Absent in production,
   * where the tool reads the deployment's Meta app at the call; a test hands
   * in a recording client, or null for a deployment without Meta.
   */
  commsMetaClient?: MetaGraphClient | null
  commsMailboxSend?: import('@nessie/team-admin').ConnectedMailDeps['sendMailbox']
  /** Internal provider transport seam; exact mailbox/UID authority still runs before reading. */
  commsMailboxRead?: import('@nessie/team-admin').ConnectedMailDeps['readMailboxMessage']
  commsSmsRuntime?: import('@nessie/team-admin').CommsSmsRuntime | null
  /** API-owned native adapter; absent keeps native tools unavailable. Never serialized. */
  financeNativeAgent?: import('@nessie/runtime/finance-native-agent').FinanceNativeAgentAdapter
  /** The authenticated API-owned Contacts operation; never a model-provided URL. */
  clientsIdentityOperation?: (request: CommsContactAgentRequest) => Promise<unknown>
  ledgerIdentity: LedgerIdentityService | null
  // MCP credential plumbing for the connector management tools: the store
  // encrypts user-provided secrets into Postgres, the resolver resolves any
  // credentialRef for probes. Optional so existing test fixtures that build a
  // partial context keep compiling; connector tools fail with a clear message
  // when absent.
  mcpSecrets?: {
    store: SecretStore
    resolver: SecretResolver
    oauthCallbackUrl?: string
  }
  memoryCaptureConfig?: CaptureConfig | null
  /** The memory service memory_search also asks; none when absent. */
  learnedMemory?: LearnedMemoryService | null
  // Shared inference client for tools that need it directly (e.g. kb_search's
  // query embedding step). Optional so existing test fixtures that build a
  // partial context by hand keep compiling; absence just degrades kb_search
  // to lexical-only search.
  modelClient?: ModelClient
  prisma: PrismaClient
  realtimeTransport: PgRealtimeTransport
  /**
   * The process's shared LISTEN connection, for a bounded listen on the
   * realtime channel (`kb_page_presence`'s snapshot). Absent in test fixtures
   * and paths built without one; the presence tool then answers that it
   * cannot see who is there rather than guessing.
   */
  pgListener?: PgListener
  /**
   * The run's collaboration presence registry: every page this run announced
   * itself on, so the run's end can publish one `leave` each. Built beside
   * `documentStream`; absent in fixtures, where publishing simply is not
   * remembered.
   */
  presence?: AgentPresenceRegistry
  run: {
    /** Every message a drain folded into this run; the job's own list. */
    batchMessageIds?: readonly string[]
    id: string
    /** True only for a live human conversational turn, never automation. */
    interactive?: boolean
    messageId: string
    /** Who pressed the Continue, card answer, approval or Restart this run replays. */
    resumedByUserId?: string
    originatingUserId?: string | null
    peerDelegationDepth?: number | null
    principalUserId?: string | null
    threadId: string
  }
  /** The complete run context used by the one disclosure-stamped message write. */
  runContext?: RunContext
  researchCatalog?: import('@nessie/runtime').ToolCatalog
  researchPrepared?: boolean
  toolCallId: string | null
}

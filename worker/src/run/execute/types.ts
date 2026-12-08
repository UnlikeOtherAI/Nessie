import type { ChannelSystemType, PrismaClient, RunReplyPlacement } from '@prisma/client'
import type { AgentEffort, AgentRunLimits } from '@nessie/schemas'
import type { CommsContactAgentRequest } from '@nessie/schemas'
import type { CloudBrowserDeps } from '@nessie/browser-cloud'
import type { ExecutorLeaseCarryOutcome } from '@nessie/executor-manage'
import type { SecretResolver, SecretStore } from '@nessie/mcp-manage'
import type { SubscriptionSecretStore } from '@nessie/model-subscriptions'
import type { SearchExecutionConfig, SearchResult } from '@nessie/memory'
import type { DeepCrmConnection } from '../deepcrm-transport.js'
import type { LearnedMemoryService } from '../learned-memory.js'
import type { BasisScope, ConsumedSourceSink } from './disclosure-basis.js'
import type { DocumentStreamRecorder } from './document-stream.js'
import type { OneOnOneReplyPlan } from './one-on-one-plan.js'
import type { AgentPresenceRegistry } from '../pa-tools/collaboration-presence-registry.js'
import type {
  DecisionModelClient,
  DeepSignalMcpIdentityService,
  EncryptionKeyRingInput,
  LedgerIdentityService,
  LocalInferenceFrameChannel,
  ModelClient,
  PgListener,
  PgRealtimeTransport,
  ProviderImage,
  QueueProvider,
  ReplyRootMetadata,
} from '@nessie/runtime'

/** The facts step's view of `RunContext.executorLease`. */
export type { ExecutorLeaseCarryOutcome, ExecutorLeaseRefusalReason } from '@nessie/executor-manage'

export type ExecutionDependencies = {
  /** Test-only: scales the run evidence allowance down; production uses `MAX_RUN_EVIDENCE_BYTES`. */
  contextEvidenceAllowanceBytes?: number
  uoaAssuranceResolver?: import('@nessie/runtime').UoaAssuranceResolver
  humanAuthorityAdmission?: import('@nessie/runtime').HumanAuthorityAdmission
  personDisplays?: import('@nessie/team-admin').LivePersonDisplayResolver
  /** Attempt-owned closure, never persisted or supplied by a job payload. */
  assertHumanAuthority?: () => Promise<unknown>
  /** API-owned native adapter; absent keeps native tools unavailable. Never serialized. */
  financeNativeAgent?: import('@nessie/runtime/finance-native-agent').FinanceNativeAgentAdapter
  clientsIdentityOperation?: (request: CommsContactAgentRequest) => Promise<unknown>
  personalInferenceConfig?: import('@nessie/config').NessieConfig
  /** Dedicated deployment ring for every durable secret a builtin reads or writes. */
  atRestEncryptionKeyRing?: EncryptionKeyRingInput
  /**
   * Browserbase transport plumbing for the `browser_*` builtins. Absent on a
   * deployment with no cloud browsing, which the tools report in words.
   */
  cloudBrowser?: CloudBrowserDeps
  deepSignalMcpIdentity?: DeepSignalMcpIdentityService | null
  /**
   * The instance's DeepCRM endpoint and caller. Absent, or with a null
   * identity (no app key or UOA signer), every DeepCRM row is withheld and
   * the run is told DeepCRM is not set up here.
   */
  deepCrm?: DeepCrmConnection
  /**
   * Test seam for the one MCP transport call (`buildMcpToolset`'s
   * `dispatchMcpTool`). Absent in production. The learning evaluation harness
   * answers its fixture-world connector in-process through it, so the real
   * registry, grant, freshness and auto-review path runs without a socket.
   */
  mcpDispatch?: typeof import('../tool-dispatch.js').dispatchTool
  /**
   * Jev on this installation's Ledger route, asked before a run's generative
   * utility judgements. Absent off Ledger; see `RunInference.decide`.
   */
  decisionClient?: DecisionModelClient
  /** Deployment key ring used solely to encrypt executor payloads at rest. */
  /** Per-run live document stream, created alongside the thinking recorder. */
  documentStream?: DocumentStreamRecorder
  executorCommandEncryptionSecret?: EncryptionKeyRingInput
  ledgerIdentity?: LedgerIdentityService | null
  /**
   * MCP credential plumbing: `store` encrypts assistant-collected secrets into
   * Postgres, `resolver` turns any credentialRef (pg-stored or env-var) into
   * plaintext for probes and dispatch. Optional so test fixtures that never
   * touch connectors keep working; connector features degrade to env-only
   * resolution without it.
   */
  mcpSecrets?: {
    store: SecretStore
    resolver: SecretResolver
    /** Absolute OAuth callback URL for assistant-minted authorization flows. */
    oauthCallbackUrl?: string
  }
  /**
   * The memory service (remember.ninja) for learned recall, built once per
   * worker process; null or absent when `NESSIE_REMEMBER_URL` is not set up,
   * and then recall is exactly thought recall.
   */
  learnedMemory?: LearnedMemoryService | null
  /**
   * Where a local-device dispatch receives its attempt's streamed frames: the
   * internal channel to the API replicas, or the API's own relay in process.
   * Frames never reach Postgres. The worker always supplies it; a caller that
   * does not cannot dispatch to a local host and is told so in words.
   */
  localInferenceFrames?: LocalInferenceFrameChannel
  modelClient: ModelClient
  /** The process's team-database connections; absent in fixtures, where the table tools say so. */
  teamData?: import('@nessie/team-data').TeamDataConnections
  /**
   * The process's one Postgres `LISTEN` connection, on which a local-device
   * dispatch hears its attempt leased, answered or cancelled. Same contract as
   * `localInferenceFrames`.
   */
  pgListener?: PgListener
  /** Per-run collaboration presence registry, created beside the document stream. */
  presence?: AgentPresenceRegistry
  prisma: PrismaClient
  queueProvider: QueueProvider
  realtimeTransport: PgRealtimeTransport
  searchConfig: SearchExecutionConfig
  /**
   * Vault access for personal model subscriptions. Null when the deployment has
   * not configured the subscription vault, which makes every subscription run
   * refuse in words rather than fall back to the organization's Ledger route.
   */
  subscriptionSecrets?: SubscriptionSecretStore | null
}

export type InvestigationCitation = import('@nessie/schemas').InvestigationReceipt & { url: string; label: string }

export type RunContext = {
  /** Re-admit one settled card in this run's conversation at the time of the read. */
  readSettledCard?: (input: {
    messageId: string; threadId: string; viewerUserId: string; consumedSources: ConsumedSourceSink
  }) => Promise<string | null>
  investigationCitations?: InvestigationCitation[]
  /** Evidence admitted from a prior run's note, working context or archived results. */
  inheritedInvestigationReceipts?: import('@nessie/schemas').InvestigationReceipt[]
  /** Reads the run's current (including steered) selection before a durable content write. */
  assertInvestigationCurrent?: () => Promise<void>
  cardPreviews?: import('./card-preview.js').CardPreviewRecorder
  /** Server-derived signed Sentry receipt scope; reconstructed on recovery. */
  sentryTriageScope?: import('./sentry-triage-scope.js').SentryTriageScope

  /** Set only after explicit persisted board-work sponsorship has been admitted. */
  boardResearchWorkId?: string
  boardResearchMcpNames?: ReadonlySet<string>
  originalHumanActor?: import('@nessie/schemas').AuthorizedActionContext
  uoaAssuranceResolver?: import('@nessie/runtime').UoaAssuranceResolver
  humanAuthorityAdmission?: import('@nessie/runtime').HumanAuthorityAdmission
  assertHumanAuthority?: () => Promise<unknown>
  admittedSkillIds?: readonly string[]
  admittedSkillReleases?: Readonly<Record<string, string>>
  publishedSkillIndex?: ReturnType<typeof import('@nessie/knowledge').formatPlatformSkillCatalogue>
  publishedSkillIndexSources?: import('./context-state-store.js').ContextSourceReceipt[]
  /** Each always-loaded skill's `SKILL.md` only; `references` are its linked page paths, read on demand. */
  alwaysSkillDocuments?: Array<{ skillId: string; releaseId: string; versionId: string;
    contentHash: string; path: string; body: string; references: string[] }>
  /** Always-loaded roots that did not fit beside the work: named for an on-demand `skill_read`, never failed. */
  deferredAlwaysSkills?: Array<{ skillId: string; releaseId: string }>
  /** Timing only: the sections run setup measured inside its prompt (`measurePromptSections`). */
  memoryRecallLatencyMs?: number
  /** Derived from the source-checked memory entries actually offered in this prompt. */
  hasProcedureIndex?: boolean
  promptSections?: import('./run-timing-stages.js').PromptSectionLedger
  /** Agent-managed runs: each recalled memory's block, by its exact prompt text (`renderMemoryBlocks`). */
  memoryBlocks?: ReadonlyMap<string, import('./memory-budget.js').MemoryBlock>
  /** A call streams from the provider but nothing reaches the conversation's live lane (a task-set item). */
  liveFramesWithheld?: boolean
  /** Server-verified unattended mail dispatch; presentation is decided at completion. */
  mailAutomation?: boolean
  /** Exact owner-reviewed sender scope; unrelated PA context and tools are withheld. */
  emailTriggerReply?: import('./email-trigger-reply-confinement.js').EmailReplyConfinement
  /**
   * The person this run works for is supervised in the run's team, decided
   * once by run setup (`supervised-run-confinement.ts`): what reaches outside
   * the team is withheld from the catalogue and refused per call.
   */
  supervisedMember?: boolean
  /**
   * The run's supervision judgement, present only on a supervised member's run
   * (`run-supervision.ts`): asked by every completion review, recorded by the
   * run's completion or its failure.
   */
  supervision?: import('./run-supervision.js').RunSupervision
  mailAutomationNeedsAttention?: boolean
  mailAutomationToolFailed?: boolean
  mailDecisionCardDelivered?: boolean
  deferredMailDoorway?: {
    pointer: import('@nessie/schemas').MailPresentToolInput
    prepare: () => Promise<{ authorizePost: (tx: import('@prisma/client').Prisma.TransactionClient) => Promise<void> }>
  }
  assertContextSources?: () => Promise<void>
  captureContextSourceReceipts?: () => Promise<import('./context-state-store.js').ContextSourceReceipt[]>
  archiveProviderRequest?: (input: { body: string; model: string; protocol: 'jev_evaluate';
    requestId: string }) => Promise<string>
  admitProviderContext?: (messages: import('@nessie/runtime').ProviderMessage[]) => Promise<import('@nessie/runtime').ProviderMessage[]>
  workerModelSnapshot?: import("@nessie/schemas").WorkerModelSnapshot
  /** Set at funding admission for a run on the organisation's models; recorded on the model snapshot. */
  organisationModel?: import("@nessie/schemas").OrganisationModelResolutionRecord
  workerAssignment?: import('@nessie/schemas').GenericWorkerAssignment
  agent: {
    agentKind: 'personal_assistant' | 'shared'
    recruitKey?: string | null
    systemManaged?: boolean
    /**
     * `Agent.deletedAt`. Optional so a fixture that predates the soft delete
     * still compiles; absent and `null` both mean live. Run admission refuses a
     * non-null value — a deleted agent's row still exists, so nothing else
     * would stop an already-queued job from waking it.
     */
    deletedAt?: Date | null
    visibility?: 'private' | 'team'
    ownerUserId?: string | null
    effort: AgentEffort
    /**
     * The tier of the organisation's models this agent uses (`Agent.modelTier`).
     * Read only on the organisation lane, where the run resolves it through the
     * installation's plan under its team's residency (`organisation-model.ts`).
     */
    modelTier?: import("@nessie/schemas").AgentModelTier
    /** `Agent.thinking`: Thinking on that tier, null for Standard; ignored on a person's own model. */
    thinking?: import("@nessie/schemas").StoredAgentThinking
    /** `Agent.teamId`; null for an organisation-wide agent such as a built-in. */
    teamId?: string | null
    executionMode: 'inference' | 'external_mcp'
    id: string
    name: string
    model: string | null
    /** Set when this agent runs on its owner's personal subscription. */
    modelSubscriptionId?: string | null
    /** Explicit owner-host local-device lane. Never inferred from provider text. */
    localInferenceBindingId?: string | null
    parentAgentId: string | null
    provider: string | null
    /**
     * Advisory per-run effort targets (`Agent.runLimits`). They feed one prompt
     * reminder and never stop a run — `effort` is reasoning effort only.
     */
    runLimits?: AgentRunLimits | null
    systemPrompt: string | null
    /**
     * How this agent talks to people (`Agent.speakingStyle`). Optional on the
     * type so a fixture that predates it still compiles; absent means no
     * speaking-style block, exactly like a null column.
     */
    speakingStyle?: string | null
    /**
     * The global-agent blueprint this agent instantiates, when it is one.
     * Structural: the run-start placement assertion and (phase 2) the
     * identity-tool gate resolve the blueprint from it.
     */
    systemSlug?: string | null
  }
  /**
   * A Personal Assistant's name and the text after its own instructions in the
   * interface of the team the run is in (`personalAssistantInstructionsFor`):
   * set in a family, absent in a work team and for every other agent.
   */
  interfaceInstructions?: { addendum: string; name: string } | null
  /**
   * What the agent is told about the person it works for, above its own
   * instructions: the supervision layer, or the team's admins' guidance
   * (`admitMemberRules`, pinned on the run). Null or absent when there is none.
   */
  memberInstructions?: string | null
  // Exact published core revisions pinned when this run starts. A later draft
  // or publication cannot alter an admitted run's instruction authority.
  coreDocuments?: Array<{
    role: 'identity' | 'working_rules'
    versionId: string
    markdown: string
  }>
  channel: {
    id: string
    dashboardId?: string | null
    organizationId: string
    // The destination's own scope chain, used to contain memory recall to what
    // this room already implies (packages/memory `constrainScopesToDestination`).
    // Clients activity rooms are team-owned and deliberately have no project.
    projectId: string | null
    teamId: string
    /**
     * The team the run acts in: the channel's project's team (`Project.teamId`,
     * or the team it anchors), never `teamId` above, which can be a hidden
     * system team. A home's is its team's channel root's.
     */
    owningTeamId?: string | null
    visibility: string
    type?: string
    deletedAt?: Date | null
    archivedAt?: Date | null
    memberUserIds?: readonly string[]
    systemChannelType: ChannelSystemType | null
    dmKey?: string | null
  }
  /**
   * Agent audiences every reader of the reply channel already satisfies.
   * Loaded once with the run context so the per-delta disclosure gate stays
   * synchronous and monotone.
   */
  boundAgentIds: readonly string[]
  /**
   * The hosted mailbox whose operations thread this run is in, beside
   * `emailConversationId`. It binds the conversation context loader to the
   * run's own agent; it implies nothing on its own.
   */
  emailMailboxId?: string | null
  /**
   * The one person who can read this run's destination, when that is
   * structural: the member of the Personal Assistant's DM, a global or private
   * agent's home, or a person's DM with a shared agent (`soleReaderOfChannel`). Loaded once with the context, like the
   * email conversation below, for the same per-delta reason.
   */
  soleReaderUserId?: string | null
  /**
   * That sole reader's team and project scopes when the run started
   * (`resolveSoleReaderScopes`): in their own room a team's or project's
   * material the run read restricts nothing. Empty without a sole reader.
   */
  soleReaderScopes?: readonly BasisScope[]
  /**
   * The email conversation this run is answering, when its thread is that
   * conversation's operations thread. Its scope is the only mail the reply and
   * a send answering it treat as implied; loaded once with the run context
   * because the disclosure gate consults it per streamed delta and must stay
   * synchronous.
   */
  emailConversationId?: string | null
  /**
   * The Clients conversation this run's thread belongs to, when the thread is
   * one a channel's agent works a customer's conversation in
   * (`comms-conversation-context.ts`). Read by the send gate and the Clients
   * tools; loaded once with the context.
   */
  commsConversationId?: string | null
  /**
   * The document folders a website visitor's wake may read
   * (`website-chat-answer-spaces.ts`). Non-null exactly when a customer's
   * message woke this run on a `web` channel, which also confines its toolset
   * to the Clients reply tools and the three knowledge reads
   * (`clients-reply-setup.ts`). Empty means it reads no folder at all. Loaded
   * once with the context.
   */
  websiteChatAnswerSpaceIds?: readonly string[] | null
  /**
   * Scoped sources this run has consumed, accumulated as they arrive (memories
   * at setup, knowledge-base pages from tool handlers, transcript turns as the
   * window is admitted). Everything the run materialises is stamped from this.
   * Additive only — see `disclosure-basis.ts`.
   */
  consumedSources: ConsumedSourceSink
  /**
   * What run setup found for the executor conversation lease, set once,
   * immediately before the executor toolset is built: carried, already bound,
   * no lease in this conversation, or refused with its reason. Read by the
   * prompt facts that tell the model what machine reach it has this turn.
   * Absent until setup has run.
   */
  executorLease?: ExecutorLeaseCarryOutcome
  /**
   * A `ticket.work` run's machine: what the standing binder decided, and the
   * ticket's coding scope when it bound (`ticket-work-setup.ts`). Absent for
   * every other run, and until setup has run.
   */
  ticketWorkMachine?: import('./ticket-work-setup.js').TicketWorkMachine
  /** Original ticket kickoff carrying questions that must still be live when this worker claims it. */
  ticketQuestionWorkId?: string
  /**
   * A `ticket.work` run's ticket, and whether the run is standing: bound to
   * its policy's machine, or serving a record that has held a coding session
   * (`ticket-work-standing-gate.ts`). Absent for every other run.
   */
  ticketWorkScope?: import('./ticket-work-standing-gate.js').TicketWorkScope
  run: {
    personalInferenceSnapshot?: unknown
    /** `Run.organisationModelPin`: what this run's tier resolved to, written once at admission. */
    organisationModelPin?: unknown
    triggerMessageId?: string | null
    id: string
    goalBudgetRootRunId?: string | null
    goalOwnerKind?: string | null
    goalOwnerId?: string | null
    goalRevision?: number | null
    contextStrategy?: import("@nessie/schemas").AgentContextStrategy
    contextPolicyRevision?: string | null
    contextViewRevision?: number
    outcomeJobId?: string | null
    outcomeProfileRevisionId?: string | null
    outcomeModelProvider?: string | null
    outcomeModel?: string | null
    delegationRootRunId?: string | null
    delegationInvocationId?: string | null
    delegationDepth?: number
    delegationAwaitingResults?: boolean
    /** Durable trigger identity for last-moment scheduled-run admission. */
    triggerId?: string | null
    /** Delivery to mark failed when queued authority is revoked before start. */
    triggerDeliveryId?: string | null
    ticketWorkId?: string | null
    // Present only for a shared-channel PA presence. This is carried from the
    // durable Run row to every message/reaction write chokepoint.
    principalUserId?: string | null
    threadId: string
    // Run row creation ≈ enqueue instant (run.create + job enqueue share one
    // transaction), used as the queue-wait baseline for run.timing.
    createdAt: Date
    /**
     * The pre-run placement judgement recorded on the run row (model-made by
     * the engagement orchestrator, or structural for @mentions and PA DMs).
     * `null` ≡ the historical default. Consumed only by
     * `resolveReplyRootMessageId`.
     */
    replyPlacement: RunReplyPlacement | null
    trigger?: { agentId: string | null; targetThreadId: string | null } | null
    /** Pinned subscription lane, when this run was admitted on one. */
    modelSubscriptionId?: string | null
    continuationOfRunId?: string | null
    restartOfRunId?: string | null
    modelFundingVersion?: string | null
    modelSubscriptionModel?: string | null
    modelSubscriptionEpoch?: number | null
    modelContextWindowTokens?: number | null
    modelMaxOutputTokens?: number | null
  }
  task: {
    id: string
  }
  /**
   * Reply-thread placement (#233): the root message this run's agent-authored
   * messages attach to — `triggerMessage.rootMessageId ?? triggerMessage.id`
   * (one level deep). Resolved in `executeRunJob` once the trigger message,
   * DeepWater handoff marker, and placement judgement are known; `undefined`
   * for runs without a trigger message, for handoff runs (whose message flow
   * stays byte-identical), and when placement judged the reply to be a
   * standalone channel post. It decides where the answer lands, never what is
   * read: the run reads its room, and this root's whole exchange besides
   * (`loadConversation`'s `exchangeRootMessageId`).
   */
  replyRootMessageId?: string
  /**
   * Jev's plan for a one-on-one reply (docs/standards/reply-threads.md →
   * "One-on-one rooms"): the earlier message it goes back to and how it
   * points there, and whether doing the work is the whole answer. Read from
   * the trigger's pinned snapshot in `executeRunJob`; absent everywhere else.
   */
  oneOnOnePlan?: OneOnOneReplyPlan
}

export type RunPlanContext = {
  planId: string
  rootStepId: string
}

// Reply-thread placement (#233): set when a run-authored message was created
// as a reply into a root message's reply thread, together with the root's
// post-bookkeeping metadata from `applyReplyBookkeeping`.
export type ReplyPlacement = {
  rootMessageId: string
  meta: ReplyRootMetadata
}

export type StoredConversationMessage = {
  investigationCitation?: InvestigationCitation
  /** Exact turn lineage admitted by the conversation adapter; never serialized to a provider. */
  contextSourceReceipts?: import('./context-state-store.js').ContextSourceReceipt[]
  content: string
  role: 'assistant' | 'system' | 'user'
  /** Typed persisted application notice; all other legacy assistant rows are
   * treated as historical assistant context without guessing their origin. */
  applicationNotice?: boolean
  /**
   * The stored message this turn is, when it was admitted. Never given to the
   * model; it lets the run name one admitted turn — the earlier message a
   * one-on-one reply goes back to — without reading it again. Absent on a
   * withheld turn, whose placeholder is not that message's text.
   */
  id?: string
  /**
   * One rendered line naming the files attached to this message, appended to
   * its text when the prompt is built. Kept beside `content` rather than inside
   * it so it never alters what the human actually wrote — the prompt builder's
   * "is the trigger message already the last turn?" check compares raw content.
   */
  attachmentNote?: string | null
  /**
   * The thread this turn belongs to and the day it was written,
   * `[#a3f9c1 2026-10-25]` or `[in #a3f9c1 2026-10-25]` (`threadLabelOf`),
   * opening its first line when the prompt is built. Beside
   * `content` for the same reason as `attachmentNote`. Absent on a withheld
   * turn, which keeps only its placeholder.
   */
  threadLabel?: string
  /**
   * One rendered line giving the live state of a card posted in this message —
   * its buttons, whether it is still open, and what was decided. Beside
   * `content` for the same reason as `attachmentNote`: the state changes after
   * the message is written, and the message itself must never be rewritten.
   */
  cardNote?: string | null
  /** Model-only replacement for a settled card's exact assistant text twin. */
  compactCardContent?: string
  /**
   * Attached images, inlined so a vision-capable model can look at them. Only
   * ever set on `user` turns; connectors whose model is text-only drop them and
   * fall back to `attachmentNote`. See `../message-attachments.ts`.
   */
  images?: ProviderImage[]
  /**
   * The agent that authored this message, when it was produced by an agent
   * (assistant-role turns). `null` for human (`user`) messages. Used by the
   * prompt builder to distinguish the acting agent's own turns from those of
   * other agents sharing the thread, so a model never attributes another
   * agent's reply to itself (buzz #2287).
   */
  authorAgentId?: string | null
  /** Live display name of `authorAgentId`, resolved per run (rename-safe). */
  authorAgentName?: string | null
}

export type RetrievedMemory = Pick<SearchResult, 'content' | 'recallId'>

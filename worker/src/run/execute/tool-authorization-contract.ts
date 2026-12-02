import type { AgentRunNotice } from '@nessie/schemas'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { McpToolEntry } from '../mcp-toolset.js'
import type { DeepWaterHandoffGuard } from '../deepwater-handoff-guard.js'
import type { AgenticToolResult } from '../tools.js'
import type { AutoReviewResult, ReviewableToolSurface } from './auto-review.js'
import type { emitWorkerAuditEvent } from './policy.js'
import type { RunContext } from './types.js'
import type { TicketPublicationReceipt } from '@nessie/team-admin'

export type ToolActorContext = AuthorizedActionContext
export type ToolAuthorizationDecision =
  | {
      decision: 'allow'
      executionArgs?: Record<string, unknown>
      approvedAdvertisingWrite?: true
      hostedEmailSend?: import('./hosted-email-send.js').HostedEmailSendCapability
      gmailDraftSendApproved?: true
      ticketPublicationReceipt?: TicketPublicationReceipt
      disclosureShareAuthorized?: true
      crmWriteDisclosurePermit?: import('./crm-write-disclosure.js').CrmWriteDisclosurePermit
      toolActorContext: ToolActorContext
    }
  | { decision: 'deny'; result: AgenticToolResult }
  | { decision: 'suspend'; approval: { id: string; notice: AgentRunNotice; toolName: string } }

export type ToolAuthorizationContext = {
  agentKind: RunContext['agent']['agentKind']
  allowedToolIds: Set<string>
  /** Registry membership is the organisational ceiling for this resolved offer. */
  resolvedBuiltinToolIds?: Set<string>
  /** Names that bypass the builtin registry (MCP, executor and worker metadata). */
  unregisteredToolNames?: Set<string>
  /** Standalone MCP destinations; entries carry personal account ownership, executor access its own binding. */
  externalContentToolNames?: Set<string>
  /**
   * The `personalAssistantOnly` ids this run's global-agent blueprint may
   * exercise (D3), resolved once at run setup. Absent ⇒ the empty set, which is
   * every ordinary run: the PA passes on its own `agentKind` arm and everybody
   * else is denied. Passed here as well as to toolset assembly so a stale
   * schema — a deferred stub, a replayed call, a resumed approval — cannot be
   * exercised after the conditions stopped holding.
   */
  identityToolIds?: ReadonlySet<string>
  projectDelegatedToolIds?: ReadonlySet<string>
  /** The operator verbs, resolved at run setup; never passed for a sub-agent. */
  projectOperatorToolIds?: ReadonlySet<string>
  /** A live person's own turn; absent (a sub-agent's call) is false. */
  liveRequester?: boolean
  /** The main loop's live view, including deferred MCP names loaded mid-run. */
  mcpToolNames?: ReadonlySet<string>
  /** The connector tools available to this run. */
  mcpEntries?: readonly McpToolEntry[]
  /** The executor operations actually exposed for this run. */
  executorToolNames?: ReadonlySet<string>
  parentAgentId: string | null
  /** Only a top-level, non-handoff run has a durable identity to suspend. */
  maySuspendForApproval: boolean
  /** Optional utility-model call; absent disclosure judgement fails closed. */
  runUtility?: (prompt: string) => Promise<string | null>
  consumeApprovalProof?: boolean
  skipAutoReview?: boolean
  resumeState?: {
    actorContext: AuthorizedActionContext
    interactive: boolean
    messageId: string
  }
  /** A tool family may supply its own structurally gated escalation decision. */
  structuralGate?: (input: {
    toolName: string
    args: Record<string, unknown>
  }) => Promise<{
    escalate: boolean
    /** Shown on the approval card: why the person was asked. */
    reason?: string
    requiredApproverUserId?: string | null
    /** Address-free server-authored facts for the approval row. */
    contextExtra?: Record<string, unknown>
  } | null>
  toolPolicy: Record<string, boolean> | null
}

export type ToolAuthorizationAuditEmitter = (
  actorContext: AuthorizedActionContext,
  input: Parameters<typeof emitWorkerAuditEvent>[2],
) => Promise<void>

export type ToolAuthorizationHooks = {
  deepWaterHandoffGuard: DeepWaterHandoffGuard
  clientsIdentityOperation?: (request: import('@nessie/schemas').CommsContactAgentRequest) => Promise<unknown>
  /** One bounded utility-model review, supplied by the caller that owns metering. */
  reviewProposedAction?: (input: {
    args: Record<string, unknown>
    surface: ReviewableToolSurface
    toolName: string
  }) => Promise<AutoReviewResult>
  // Audit defaults to `emitWorkerAuditEvent` in `authorizeToolExecution`; the
  // seam exists so flows whose audit identity is out of scope for this change
  // (the delegate sub-agent) keep their previous recording behaviour exactly.
  emitAudit?: ToolAuthorizationAuditEmitter
}

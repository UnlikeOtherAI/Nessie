import {
  BUILTIN_TOOL_DEFINITIONS,
  DEEP_WATER_START_FAILURE_DETAIL,
  isEmailAccountTool,
  parseEmailAccountToolArgs,
  STRUCTURALLY_APPROVAL_GATED_TOOL_IDS,
} from '@nessie/runtime'
import { admitRunAttachmentRead } from '../first-party-attachments.js'
import {
  recordSendDecision,
  resolveStandingConsentForToolCall,
} from '@nessie/team-admin'
import { judgeSendBoundary } from './send-boundary-judge.js'
import { maybeAuthorizeDisclosureShare } from './disclosure-share-authorization.js'
import { runBrowserWriteTarget } from '../browser-cloud/browser-session-target.js'
import { blocksPrivateConversationWrite } from './private-conversation-write-gate.js'
import { BROWSER_GRANT_REVOKED_MESSAGE, browserGrantRevoked } from './browser-grant-gate.js'
import { ticketWorkStandingRefusal } from './ticket-work-standing-gate.js'
import { clientsReplyRunRefusal } from './clients-reply-setup.js'
import { internalEventRunRefusal } from './internal-event-run-setup.js'
import { refuseOutsideFinancialBoundary } from './financial-boundary-notice.js'
import type { McpToolEntry } from '../mcp-toolset.js'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { authorizeToolCall } from '../tool-policy.js'
import { summarizeToolInput } from '../tool-util.js'
import {
  recordAutoReview,
  reviewableToolSurface,
  runAutoReview,
  type AutoReviewResult,
  type ReviewableToolSurface,
} from './auto-review.js'
import type { DeepWaterHandoffGuard } from '../deepwater-handoff-guard.js'
import { liveTurnDenialMessage } from '../project-operator-admission.js'
import type { AgenticToolResult } from '../tools.js'
import {
  buildToolActorContext,
  consumeVerifiedToolApproval,
  emitWorkerAuditEvent,
  evaluateToolInvokePolicy,
  toolDeniedResult,
} from './policy.js'
import {
  createToolApprovalRequest,
  postAllowedByRuleCard,
} from './tool-approval-requests.js'
import {
  approvalInputFor,
  resolveFrozenGmailSendApproval,
} from './gmail-send-approval.js'
import type { RunContext } from './types.js'
export type ToolActorContext = AuthorizedActionContext
export type ToolAuthorizationDecision =
  | {
      decision: 'allow'
      executionArgs?: Record<string, unknown>
      gmailDraftSendApproved?: true
      gmailDraftSendStandingAuthorized?: true
      disclosureShareAuthorized?: true
      toolActorContext: ToolActorContext
    }
  | { decision: 'deny'; result: AgenticToolResult }
  | { decision: 'suspend'; approval: { id: string; notice: string; toolName: string } }

export type ToolAuthorizationContext = {
  agentKind: RunContext['agent']['agentKind']
  allowedToolIds: Set<string>
  /** Registry membership is the organisational ceiling for this resolved offer. */
  resolvedBuiltinToolIds?: Set<string>
  /** Names that bypass the builtin registry (MCP, executor and worker metadata). */
  unregisteredToolNames?: Set<string>
  /** Standalone MCP connectors; executor access has its own grant boundary. */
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
  /** The run's connector tools, whose stored class the drafts-only boundary reads; absent refuses them. */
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

const auditDenial = async (
  emitAudit: ToolAuthorizationAuditEmitter,
  actorContext: AuthorizedActionContext,
  context: RunContext,
  toolName: string,
  metadata: Record<string, unknown>,
  reason: string,
): Promise<void> => {
  await emitAudit(actorContext, {
    action: 'policy.evaluated',
    metadata: {
      agentId: context.agent.id,
      runId: context.run.id,
      taskId: context.task.id,
      toolId: toolName,
      ...metadata,
    },
    outcome: 'denied',
    reason,
    resourceId: toolName,
    resourceType: 'tool',
  })
}

/**
 * The one pre-dispatch authorization gate every tool execution passes
 * through: DeepWater handoff suppression, then the registry/grant gate, then
 * the policy/approval evaluation. An allow dispatch shape is returned only
 * after all three have passed, so callers can dispatch any tool name —
 * `delegate`, MCP names, executor names, builtins — with authorization
 * already decided. On a deny, the structured tool-error output is emitted
 * here together with the audit record, and the caller must return it
 * without dispatching. The actor context is rebuilt for the actual tool
 * name, which matters for nested calls: a sub-agent's builtin is authorized
 * as itself, never under the outer `delegate` context.
 */
export const authorizeToolExecution = async (
  prisma: PrismaClient,
  baseActorContext: AuthorizedActionContext,
  context: RunContext,
  toolName: string,
  args: Record<string, unknown>,
  toolCallId: string,
  auth: ToolAuthorizationContext,
  hooks: ToolAuthorizationHooks,
): Promise<ToolAuthorizationDecision> => {
  const toolActorContext = buildToolActorContext(baseActorContext, context, toolName)
  const emitAudit: ToolAuthorizationAuditEmitter =
    hooks.emitAudit ?? ((actorContext, input) => emitWorkerAuditEvent(prisma, actorContext, input))

  // The email lifecycle tools are a credential boundary, so their arguments are
  // narrowed before anything downstream can make them durable: `args` is what
  // `summarizeToolInput` writes into the task event, what a denial hands back
  // to the model, and what an approval freezes. A field no handler reads would
  // otherwise still be recorded.
  if (isEmailAccountTool(toolName)) {
    try {
      args = parseEmailAccountToolArgs(toolName, args)
    } catch {
      await auditDenial(emitAudit, toolActorContext, context, toolName, {
        source: 'email_account_tool_arguments',
      }, 'tool_arguments_invalid')
      return {
        decision: 'deny',
        result: toolDeniedResult(toolName, {}, {
          message: `Tool "${toolName}" was called with arguments it does not accept.`,
          reason: 'tool_arguments_invalid',
        }),
      }
    }
  }

  // Four confinements refuse by name, whatever view offered the tool, before
  // any grant, rule, consent or approval is read — and on every call, so a
  // resumed one is decided again: the drafts-only boundary
  // (`financial-boundary.ts`, a refusal that is never an approval request), a
  // standing ticket run's, a customer's wake's (`clients-reply-setup.ts`), and
  // an untrusted internal event's wake's (`internal-event-run-setup.ts`).
  const boundaryDenial = await refuseOutsideFinancialBoundary(prisma, toolActorContext, context, {
    args, mcpEntries: auth.mcpEntries, toolName,
  })
  if (boundaryDenial) return boundaryDenial
  const standingRefusal = ticketWorkStandingRefusal({
    args, context, executorToolNames: auth.executorToolNames, toolName,
  })
  const clientsRefusal = standingRefusal ? null : clientsReplyRunRefusal(toolName, baseActorContext)
  const eventRefusal = (standingRefusal ?? clientsRefusal) === null
    ? internalEventRunRefusal(toolName, baseActorContext)
    : null
  const confinedRefusal = standingRefusal ?? clientsRefusal ?? eventRefusal
  if (confinedRefusal) {
    const reason = standingRefusal
      ? 'ticket_work_standing' as const
      : clientsRefusal ? 'clients_reply_confined' as const : 'internal_event_confined' as const
    await auditDenial(emitAudit, toolActorContext, context, toolName, {
      source: standingRefusal
        ? 'ticket_work_standing_gate'
        : clientsRefusal ? 'clients_reply_gate' : 'internal_event_gate',
    }, reason)
    return { decision: 'deny', result: toolDeniedResult(toolName, args, { message: confinedRefusal, reason }) }
  }

  // Receipt metadata is admitted before the existing external-content gate;
  // opening bytes only at dispatch would stamp private provenance too late.
  const fileTool = auth.mcpEntries?.find((entry) => entry.exposedName === toolName)
  if (fileTool?.originalToolName === 'bill_attach' && typeof args.attachmentId === 'string') {
    await admitRunAttachmentRead(prisma, {
      organizationId: context.channel.organizationId, channelId: context.channel.id,
      owningTeamId: context.channel.owningTeamId ?? null, actorContext: toolActorContext,
      consumedSources: context.consumedSources,
    }, args.attachmentId)
  }

  const isUnregisteredName = auth.unregisteredToolNames?.has(toolName) ?? false
  const isExternalContentName = auth.externalContentToolNames?.has(toolName) ?? false
  // A browser write is judged by the session it targets, read before any browser code runs.
  const browserTarget = await runBrowserWriteTarget(prisma, context, toolName, args)
  if (blocksPrivateConversationWrite({
    browserTarget,
    context,
    isExternal: isExternalContentName,
    operatorVerb: auth.projectOperatorToolIds?.has(toolName) === true,
    toolName,
  })) {
    await auditDenial(emitAudit, toolActorContext, context, toolName, {
      source: 'private_conversation_write_gate',
    }, 'private_conversation_disclosure_required')
    return {
      decision: 'deny',
      result: toolDeniedResult(toolName, args, {
        message: 'This run used a private conversation, so it cannot write to that destination.',
        reason: 'private_conversation_disclosure_required',
      }),
    }
  }

  // Batch preparation verifies structural policy but has no durable dispatch.
  // A share judgement binds model-inferred intent to the one message that will
  // actually be sent, so it runs only when this authorization invocation will
  // execute. Rechecking structural facts below remains mandatory at dispatch.
  const disclosureShareAuthorized = auth.consumeApprovalProof === false
    ? false
    : await maybeAuthorizeDisclosureShare({
      args,
      actorContext: toolActorContext,
      context,
      prisma,
      runUtility: auth.runUtility,
      toolName,
      triggerMessageId: auth.resumeState?.messageId,
    })

  if (await hooks.deepWaterHandoffGuard.suppressBuiltin(toolName)) {
    return {
      decision: 'deny',
      result: {
        inputSummary: summarizeToolInput(args),
        output: DEEP_WATER_START_FAILURE_DETAIL,
        success: false,
      },
    }
  }

  const resolvedBuiltinToolIds = auth.resolvedBuiltinToolIds ?? auth.allowedToolIds
  const decideRegistry = (toolPolicy: Record<string, boolean> | null) => authorizeToolCall(
    toolName,
    auth.allowedToolIds,
    BUILTIN_TOOL_DEFINITIONS,
    toolPolicy,
    auth.parentAgentId,
    auth.agentKind,
    {
      ...(auth.identityToolIds ? { identityToolIds: auth.identityToolIds } : {}),
      ...(auth.projectDelegatedToolIds ? { projectDelegatedToolIds: auth.projectDelegatedToolIds } : {}),
      ...(auth.projectOperatorToolIds ? { projectOperatorToolIds: auth.projectOperatorToolIds } : {}),
      ...(auth.liveRequester ? { liveRequester: true } : {}),
      // Read straight off the run context rather than threaded through every
      // caller: the same row toolset assembly consulted, so a stale schema
      // (a deferred stub, a replayed call, a resumed approval) cannot smuggle
      // `agent_handoff` back into a global agent's run.
      ...(context.agent.systemSlug ? { agentSystemSlug: context.agent.systemSlug } : {}),
    },
  )
  const registryDecision = isUnregisteredName
    ? ({ allowed: true } as const)
    : decideRegistry(auth.toolPolicy)

  if (
    !registryDecision.allowed
    || (!isUnregisteredName && !auth.allowedToolIds.has(toolName))
    || (!isUnregisteredName && !resolvedBuiltinToolIds.has(toolName))
  ) {
    const reason = registryDecision.allowed ? 'tool_not_granted' : registryDecision.reason
    await auditDenial(emitAudit, toolActorContext, context, toolName, {
      source: 'worker_tool_authorization',
    }, reason)
    return {
      decision: 'deny',
      result: toolDeniedResult(toolName, args, {
        message: liveTurnDenialMessage(toolName, reason, {
          liveRequester: auth.liveRequester === true,
          toolPolicy: auth.toolPolicy,
        }) ?? `Tool "${toolName}" is not allowed for this agent.`,
        reason,
      }),
    }
  }

  // A browser verb is decided again on the agent's grant as it stands now.
  if (!isUnregisteredName && await browserGrantRevoked(prisma, {
    agentId: context.agent.id, toolName, allows: (toolPolicy) => decideRegistry(toolPolicy).allowed,
  })) {
    await auditDenial(emitAudit, toolActorContext, context, toolName, { source: 'browser_grant_gate' }, 'browser_grant_revoked')
    return { decision: 'deny', result: toolDeniedResult(toolName, args, {
      message: BROWSER_GRANT_REVOKED_MESSAGE, reason: 'browser_grant_revoked',
    }) }
  }

  const resumedGmail = toolName === 'gmail_draft_send'
    ? await resolveFrozenGmailSendApproval(prisma, context, toolActorContext, args)
    : null
  const executionArgs = resumedGmail?.executionArgs ?? args
  if (resumedGmail) args = resumedGmail.authorizationArgs

  const rawPolicyDecision = await evaluateToolInvokePolicy(
    prisma,
    toolActorContext,
    context,
    toolName,
    args,
  )
  const verifiedApprovalId = rawPolicyDecision.allowed
    ? rawPolicyDecision.verifiedApprovalId
    : undefined

  let boundaryReason: string | null = null
  let gmailDraftSendStandingAuthorized = false
  let structuralApprover: string | null = null
  let structuralContext: Record<string, unknown> | null = null
  const policyDecision = await (async () => {
    if (
      !rawPolicyDecision.allowed
      || !STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has(toolName)
      || verifiedApprovalId !== undefined
    ) {
      return rawPolicyDecision
    }
    // A family that owns its own escalation answers first and is final for its
    // tools; standing consent is the send-as-you path and does not apply there.
    const familyDecision = auth.structuralGate
      ? await auth.structuralGate({ args, toolName })
      : null
    if (familyDecision) {
      if (!familyDecision.escalate) return rawPolicyDecision
      boundaryReason = familyDecision.reason ?? null
      structuralApprover = familyDecision.requiredApproverUserId ?? null
      structuralContext = familyDecision.contextExtra ?? null
      return {
        ...rawPolicyDecision,
        allowed: false as const,
        approvalActionType: undefined as string | undefined,
        policyRuleId: undefined as string | undefined,
        reason: 'approval_required' as const,
      }
    }

    const consent = await resolveStandingConsentForToolCall(prisma, {
      toolName,
      args,
      organizationId: context.channel.organizationId,
      agentId: context.agent.id,
      requestingUserId: toolActorContext.actionContext.effectiveUserId ?? null,
      interactive: auth.resumeState?.interactive ?? false,
    })
    // Keep the full denied shape: spreading an *allowed* decision would drop
    // `approvalActionType`, which the approval row and its card read.
    const escalate = () => ({
      ...rawPolicyDecision,
      allowed: false as const,
      approvalActionType: undefined as string | undefined,
      policyRuleId: undefined as string | undefined,
      reason: 'approval_required' as const,
    })
    if (consent.outcome === 'ask') return escalate()
    if (consent.outcome === 'proceed') {
      gmailDraftSendStandingAuthorized = toolName === 'gmail_draft_send'
      await postAllowedByRuleCard(prisma, context, toolActorContext, { toolName })
      return rawPolicyDecision
    }

    // A `judged` grant is consent to DECIDE, not consent to send. One bounded
    // utility call weighs the action against the owner's own written boundary,
    // and fails closed to asking — the inverse of the watch-status gate,
    // because a miss there costs a redundant message and a miss here sends an
    // email nobody approved.
    const verdict = await judgeSendBoundary({
      args,
      boundary: consent.boundary,
      runUtility: auth.runUtility,
      toolName,
    })
    await recordSendDecision(
      prisma,
      consent.grantId,
      verdict.verdict === 'proceed' ? 'decided' : 'asked',
    ).catch(() => undefined)
    if (verdict.verdict === 'proceed') {
      gmailDraftSendStandingAuthorized = toolName === 'gmail_draft_send'
      await postAllowedByRuleCard(prisma, context, toolActorContext, { toolName })
      return rawPolicyDecision
    }
    // Shown on the approval card: the person should see why they were asked.
    boundaryReason = verdict.reason
    return escalate()
  })()

  if (!policyDecision.allowed) {
    await auditDenial(emitAudit, toolActorContext, context, toolName, {
      approvalActionType: policyDecision.approvalActionType,
      policyRuleId: policyDecision.policyRuleId,
      policySource: policyDecision.policySource,
      source: 'worker_tool_policy',
    }, policyDecision.reason)
    if (policyDecision.reason === 'approval_required' && auth.maySuspendForApproval && auth.resumeState) {
      const frozen = await approvalInputFor(prisma, context, toolActorContext, toolName, args)
      const approval = await createToolApprovalRequest(prisma, {
        actorContext: auth.resumeState.actorContext,
        approvalActionType: policyDecision.approvalActionType,
        args: frozen.args,
        context,
        policyRuleId: policyDecision.policyRuleId,
        toolCallId,
        toolName,
        interactive: auth.resumeState.interactive,
        messageId: auth.resumeState.messageId,
        ...(boundaryReason ? { boundaryReason } : {}),
        ...(structuralContext || frozen.contextExtra
          ? { contextExtra: { ...(structuralContext ?? {}), ...frozen.contextExtra } } : {}),
        ...(structuralApprover ? { requiredApproverUserId: structuralApprover } : {}),
      })
      return {
        decision: 'suspend',
        approval: {
          id: approval.id,
          notice: `⚠️ I need approval before I can run ${toolName}.`,
          toolName,
        },
      }
    }
    return {
      decision: 'deny',
      result: toolDeniedResult(toolName, args, {
        approvalActionType: policyDecision.approvalActionType,
        message:
          policyDecision.reason === 'approval_required'
            ? `Tool "${toolName}" requires approval before it can run.`
            : `Tool "${toolName}" was denied by policy.`,
        policyRuleId: policyDecision.policyRuleId,
        policySource: policyDecision.policySource,
        reason: policyDecision.reason,
      }),
    }
  }

  if (policyDecision.reviewMode === 'auto' && !auth.skipAutoReview) {
    const surface = reviewableToolSurface(toolName, {
      executorToolNames: auth.executorToolNames,
      mcpToolNames: auth.mcpToolNames,
    })
    if (surface) {
      const review = await runAutoReview(hooks.reviewProposedAction, { args, surface, toolName })
      await recordAutoReview(
        prisma,
        (input) => emitAudit(toolActorContext, input),
        context,
        toolName,
        surface,
        review,
      )

      if (review.verdict === 'deny') {
        return {
          decision: 'deny',
          result: toolDeniedResult(toolName, args, {
            message: `Automated review denied ${toolName}: ${review.reason}`,
            policyRuleId: policyDecision.policyRuleId,
            policySource: policyDecision.policySource,
            reason: 'auto_review_denied',
          }),
        }
      }

      if (review.verdict === 'require_approval') {
        const notice = `Automated review asked for approval before ${toolName}: ${review.reason}`
        if (auth.maySuspendForApproval && auth.resumeState) {
          const frozen = await approvalInputFor(prisma, context, toolActorContext, toolName, args)
          const approval = await createToolApprovalRequest(prisma, {
            actorContext: auth.resumeState.actorContext,
            args: frozen.args,
            context,
            interactive: auth.resumeState.interactive,
            messageId: auth.resumeState.messageId,
            policyRuleId: policyDecision.policyRuleId,
            reason: notice,
            toolCallId,
            toolName,
            ...(frozen.contextExtra ? { contextExtra: frozen.contextExtra } : {}),
          })
          return { decision: 'suspend', approval: { id: approval.id, notice, toolName } }
        }
        return {
          decision: 'deny',
          result: toolDeniedResult(toolName, args, {
            message: notice,
            policyRuleId: policyDecision.policyRuleId,
            policySource: policyDecision.policySource,
            reason: 'approval_required',
          }),
        }
      }
    }
  }

  if (verifiedApprovalId && auth.consumeApprovalProof !== false) {
    if (!await consumeVerifiedToolApproval(
      prisma,
      toolActorContext,
      context,
      toolName,
      args,
      verifiedApprovalId,
    )) {
      await auditDenial(emitAudit, toolActorContext, context, toolName, {
        source: 'worker_approval_proof',
      }, 'approval_required')
      return {
        decision: 'deny',
        result: toolDeniedResult(toolName, args, {
          message: `Tool "${toolName}" requires approval before it can run.`,
          reason: 'approval_required',
        }),
      }
    }
    return {
      decision: 'allow',
      executionArgs,
      ...(resumedGmail ? { gmailDraftSendApproved: true as const } : {}),
      ...(gmailDraftSendStandingAuthorized ? { gmailDraftSendStandingAuthorized: true as const } : {}),
      toolActorContext,
    }
  }

  return {
    decision: 'allow',
    ...(disclosureShareAuthorized ? { disclosureShareAuthorized: true as const } : {}),
    executionArgs,
    ...(gmailDraftSendStandingAuthorized ? { gmailDraftSendStandingAuthorized: true as const } : {}),
    toolActorContext,
  }
}

import { advertisingReviewFailure, bindAdvertisingReservation, needsAdvertisingReview } from '../advertising-review.js'
import { advertisingBudgetReviewAgain, needsAverageBudgetTerms } from '../advertising-budget.js'
import { requiresAdvertisingReceipt } from '../advertising-receipt.js'
import { normalizeAdvertisingArguments } from '../advertising-arguments.js'
import { auditDenial } from './tool-authorization-audit.js'
import { BOARD_RESEARCH_BUILTIN_TOOL_IDS, BOARD_RESEARCH_TICKET_MUTATION_IDS, BOARD_RESEARCH_TOOL_REFUSAL } from './board-research-confinement.js'
import { resolveHostedEmailSend, prepareHostedEmailApproval } from './hosted-email-send.js'
import { runToolConfinement } from './run-tool-confinement.js'
import { RequestedHostedEmailArgsSchema } from
  '../../control/agent-email/external-reply.js'
import {
  BUILTIN_TOOL_DEFINITIONS,
  DEEP_WATER_START_FAILURE_DETAIL,
  deepCrmArgumentsSha256,
  isEmailAccountTool,
  parseEmailAccountToolArgs,
  isEmailTriggerReplyTool,
  parseEmailTriggerReplyToolArgs,
  isEmailTriggerSetupTool,
  parseEmailTriggerSetupArgs,
} from '@nessie/runtime'
import { admitRunAttachmentRead } from '../first-party-attachments.js'
import { admitSendBodyMedia } from '../pa-tools/email-body-media.js'
import { EmailAttachmentIdsSchema } from '@nessie/schemas'
import { applyToolStandingConsent } from './tool-standing-consent.js'
import { maybeAuthorizeDisclosureShare } from './disclosure-share-authorization.js'
import { authorizeCrmWriteDisclosure } from './crm-write-disclosure.js'
import { exactClientsWriteTool } from './clients-write-target.js'
import { runBrowserWriteTarget } from '../browser-cloud/browser-session-target.js'
import { blocksPrivateConversationWrite, ownWordsExportTool } from './private-conversation-write-gate.js'
import { BROWSER_GRANT_REVOKED_MESSAGE, browserGrantRevoked } from './browser-grant-gate.js'
import { privateTicketToolTargetAllowed } from './ticket-work-standing-gate.js'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { authorizeToolCall } from '../tool-policy.js'
import { summarizeToolInput } from '../tool-util.js'
import {
  recordAutoReview,
  reviewableToolSurface,
  runAutoReview,
} from './auto-review.js'
import { liveTurnDenialMessage } from '../project-operator-admission.js'
import {
  buildToolActorContext,
  consumeVerifiedToolApproval,
  emitWorkerAuditEvent,
  evaluateToolInvokePolicy,
  toolDeniedResult,
} from './policy.js'
import { createToolApprovalRequest } from './tool-approval-requests.js'
import {
  approvalInputFor,
  resolveFrozenGmailSendApproval,
} from './gmail-send-approval.js'
import { resolveFrozenM365SendApproval } from './m365-send-approval.js'
import type { RunContext } from './types.js'
import { resolveFrozenTicketPublicationApproval, suspendTicketPublication } from './ticket-publication-approval.js'
export type { ToolActorContext, ToolAuthorizationDecision, ToolAuthorizationContext,
  ToolAuthorizationAuditEmitter, ToolAuthorizationHooks } from './tool-authorization-contract.js'
import type { ToolAuthorizationDecision, ToolAuthorizationContext,
  ToolAuthorizationAuditEmitter, ToolAuthorizationHooks } from './tool-authorization-contract.js'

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
  await context.assertHumanAuthority?.()
  const toolActorContext = buildToolActorContext(baseActorContext, context, toolName)
  const emitAudit: ToolAuthorizationAuditEmitter =
    hooks.emitAudit ?? ((actorContext, input) => emitWorkerAuditEvent(prisma, actorContext, input))
  if (auth.mcpEntries?.some(entry => entry.exposedName === toolName && entry.advertisingApproverId)) {
    try {
      args = normalizeAdvertisingArguments(args, toolName)
    } catch (error) {
      return { decision: 'deny', result: toolDeniedResult(toolName, {}, {
        message: error instanceof Error ? error.message : 'Invalid advertising arguments.', reason: 'tool_arguments_invalid',
      }) }
    }
  }
  const foreignResearchTicket = BOARD_RESEARCH_TICKET_MUTATION_IDS.has(toolName)
    && args.ticketId !== context.ticketWorkScope?.taskId
  if (context.boardResearchWorkId && (foreignResearchTicket || !BOARD_RESEARCH_BUILTIN_TOOL_IDS.has(toolName)
    && !context.boardResearchMcpNames?.has(toolName))) {
    await auditDenial(emitAudit, toolActorContext, context, toolName, { source: 'board_research' }, 'ticket_work_standing')
    return { decision: 'deny', result: toolDeniedResult(toolName, args,
      { message: BOARD_RESEARCH_TOOL_REFUSAL, reason: 'ticket_work_standing' }) }
  }

  if (!await privateTicketToolTargetAllowed(prisma, context, toolActorContext, toolName, args)) {
    const message = 'Private ticket work authority is no longer live or this tool targets another ticket.'
    await auditDenial(emitAudit, toolActorContext, context, toolName,
      { source: 'private_ticket_work' }, 'ticket_work_standing')
    return { decision: 'deny', result: toolDeniedResult(toolName, args, { message, reason: 'ticket_work_standing' }) }
  }

  // The email lifecycle tools are a credential boundary, so their arguments are
  // narrowed before anything downstream can make them durable: `args` is what
  // `summarizeToolInput` writes into the task event, what a denial hands back
  // to the model, and what an approval freezes. A field no handler reads would
  // otherwise still be recorded.
  if (isEmailAccountTool(toolName) || isEmailTriggerReplyTool(toolName) || isEmailTriggerSetupTool(toolName)) {
    try {
      args = isEmailTriggerSetupTool(toolName) ? parseEmailTriggerSetupArgs(toolName, args)
        : isEmailTriggerReplyTool(toolName) ? parseEmailTriggerReplyToolArgs(toolName, args)
        : parseEmailAccountToolArgs(toolName, args)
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

  if (toolName === 'email_send' && !RequestedHostedEmailArgsSchema.safeParse(args).success) {
    return { decision: 'deny', result: toolDeniedResult(toolName, {}, {
      message: 'Email send arguments contain invalid or reserved fields.', reason: 'tool_arguments_invalid',
    }) }
  }

  const confinement = await runToolConfinement(prisma, { context, actorContext: baseActorContext,
    executorToolNames: auth.executorToolNames, mcpEntries: auth.mcpEntries, toolName, args })
  if (confinement) {
    await auditDenial(emitAudit, toolActorContext, context, toolName,
      { source: confinement.source }, confinement.reason)
    return { decision: 'deny', result: toolDeniedResult(toolName,
      confinement.source === 'email_reply_scope' ? {} : args, confinement) }
  }

  // Intrinsic procedural feedback uses no requester-owned capability and must
  // remain available even when a product tool grant or approval is missing.
  if (toolName === 'system_tool_feedback') {
    return { decision: 'allow', executionArgs: args, toolActorContext }
  }

  const fileTool = auth.mcpEntries?.find((entry) => entry.exposedName === toolName)
  if (['email_send', 'mailbox_send', 'mailbox_compose', 'gmail_draft_create', 'gmail_draft_update', 'm365_compose', 'm365_send', 'clients_reply'].includes(toolName)) {
    for (const id of EmailAttachmentIdsSchema.parse(args.attachmentIds ?? [])) {
      const file = await admitRunAttachmentRead(prisma, {
        organizationId: context.channel.organizationId, channelId: context.channel.id,
        owningTeamId: context.channel.owningTeamId ?? null, actorContext: toolActorContext,
        consumedSources: context.consumedSources,
      }, id)
      if (!file) return { decision: 'deny', result: toolDeniedResult(toolName, args, {
        message: 'An attachment is unavailable. Nothing was sent.', reason: 'attachment_unavailable',
      }) }
    }
  }
  if (fileTool?.originalToolName === 'bill_attach' && typeof args.attachmentId === 'string') {
    await admitRunAttachmentRead(prisma, {
      organizationId: context.channel.organizationId, channelId: context.channel.id,
      owningTeamId: context.channel.owningTeamId ?? null, actorContext: toolActorContext,
      consumedSources: context.consumedSources,
    }, args.attachmentId)
  }

  const mediaDenial = await admitSendBodyMedia(prisma, context, toolActorContext, toolName, args)
  if (mediaDenial) return mediaDenial
  const isUnregisteredName = auth.unregisteredToolNames?.has(toolName) ?? false
  const isExternalContentName = auth.externalContentToolNames?.has(toolName) ?? false
  // A browser write is judged by the session it targets, read before any browser code runs.
  const browserTarget = toolName === 'kelpie_browser' || toolName === 'kelpie_collect'
    ? { kind: 'personal' as const, ownerUserId: toolActorContext.actor.actorType === 'user'
      ? toolActorContext.actor.actorId : toolActorContext.actionContext.effectiveUserId ?? null }
    : await runBrowserWriteTarget(prisma, context, toolName, args)
  if (blocksPrivateConversationWrite({
    args,
    browserTarget,
    context,
    isExternal: isExternalContentName,
    operatorVerb: auth.projectOperatorToolIds?.has(toolName) === true,
    personalMcpOwnerUserId: fileTool?.personalCredentialOwnerUserId,
    managedResearch: fileTool?.deepWater === true,
    requesterUserId: toolActorContext.actor.actorType === 'user' ? toolActorContext.actor.actorId : null,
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

  // Only execution judges the exact message for export. Batch preflight checks structure.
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
    await auditDenial(emitAudit, toolActorContext, context, toolName, { source: 'browser_grant_gate' },
      'browser_grant_revoked')
    return { decision: 'deny', result: toolDeniedResult(toolName, args, {
      message: BROWSER_GRANT_REVOKED_MESSAGE, reason: 'browser_grant_revoked',
    }) }
  }

  const emailPolicy = toolName === 'email_send' && !toolActorContext.approval
    ? await evaluateToolInvokePolicy(prisma, toolActorContext, context, toolName, args) : undefined
  const hostedEmailSend = toolName === 'email_send'
    && (emailPolicy?.allowed !== false || emailPolicy.reason === 'approval_required')
    ? await resolveHostedEmailSend(prisma, context, toolActorContext, args, toolCallId, auth.resumeState?.messageId)
    : undefined
  if (hostedEmailSend) args = hostedEmailSend.args
  let deploymentReview: Record<string, unknown> | null | undefined
  if (fileTool?.advertisingApproverId && toolName === 'adgoes_deploy_paused_ad') {
    deploymentReview = await fileTool.readAdvertisingReview?.(args, toolCallId)
    const bound = bindAdvertisingReservation(args, deploymentReview, Boolean(toolActorContext.approval))
    if (!bound) return { decision: 'deny', result: toolDeniedResult(toolName, args, {
      message: 'Confirm the reservation for the selected account, daily budget and delivery dates.',
      reason: 'tool_arguments_invalid',
    }) }
    args = bound
  }
  const resumedGmail = toolName === 'gmail_draft_send'
    ? await resolveFrozenGmailSendApproval(prisma, context, toolActorContext, args)
    : null
  const resumedM365 = toolName === 'm365_send'
    ? await resolveFrozenM365SendApproval(prisma, context, toolActorContext, args)
    : null
  const privatePublication = toolName === 'ticket_comment_add' && context.agent.visibility === 'private'
    && baseActorContext.actionContext.purpose === 'ticket.work'
  const resumedPublication = privatePublication
    ? await resolveFrozenTicketPublicationApproval(prisma, context, toolActorContext, args) : null
  const executionArgs = resumedPublication?.executionArgs ?? resumedGmail?.executionArgs
    ?? resumedM365?.executionArgs ?? hostedEmailSend?.args ?? args
  if (resumedGmail) args = resumedGmail.authorizationArgs
  if (resumedM365) args = resumedM365.authorizationArgs
  if (resumedPublication) args = resumedPublication.authorizationArgs

  let rawPolicyDecision = emailPolicy ?? await evaluateToolInvokePolicy(
    prisma,
    toolActorContext,
    context,
    toolName,
    args,
  )
  if (hostedEmailSend?.approval?.consumed && (rawPolicyDecision.allowed
    || rawPolicyDecision.reason === 'approval_required')) {
    rawPolicyDecision = { allowed: true, policySource: rawPolicyDecision.policySource,
      verifiedApprovalId: hostedEmailSend.approval.id }
  }
  const verifiedApprovalId = rawPolicyDecision.allowed
    ? rawPolicyDecision.verifiedApprovalId
    : undefined
  if (privatePublication && !resumedPublication
    && (rawPolicyDecision.allowed || rawPolicyDecision.reason === 'approval_required')) {
    return suspendTicketPublication(prisma, context, toolActorContext, args, toolCallId, auth)
  }
  if (resumedPublication && (rawPolicyDecision.allowed || rawPolicyDecision.reason === 'approval_required')
    && (verifiedApprovalId !== resumedPublication.receipt.approvalId
    || auth.consumeApprovalProof === false)) {
    return { decision: 'deny', result: toolDeniedResult(toolName, {}, {
      message: 'This comment needs its exact owner approval before it can be posted.', reason: 'approval_required',
    }) }
  }

  let advertisingReview: Record<string, unknown> | undefined
  if (fileTool?.advertisingApproverId && (rawPolicyDecision.allowed || rawPolicyDecision.reason === 'approval_required')
    && (verifiedApprovalId ? auth.consumeApprovalProof !== false : auth.maySuspendForApproval)) {
    if (requiresAdvertisingReceipt(toolName, args) && !await fileTool.verifyAdvertisingReceipt?.(args, toolCallId)) {
      return { decision: 'deny', result: toolDeniedResult(toolName, args, {
        message: needsAverageBudgetTerms(toolName, args) ? advertisingBudgetReviewAgain : 'Read the current deployment receipt and review its account, revision, schedule and spending limits.',
        reason: 'tool_arguments_invalid',
      }) }
    }
    if (needsAdvertisingReview(toolName, args)) {
      const review = deploymentReview ?? await fileTool.readAdvertisingReview?.(args, toolCallId)
      const fingerprint = review && deepCrmArgumentsSha256({ args, review })
      const approved = verifiedApprovalId ? await prisma.approvalRequest.findFirst({
        where: { id: verifiedApprovalId, organizationId: context.channel.organizationId, agentId: context.agent.id,
          requiredApproverUserId: fileTool.advertisingApproverId, toolName, status: 'approved' }, select: { context: true },
      }) : null
      const stored = approved?.context
      if (!review || !fingerprint || verifiedApprovalId && (!stored || typeof stored !== 'object' ||
          Array.isArray(stored) || stored.advertisingReviewDigest !== fingerprint)) {
        return { decision: 'deny', result: toolDeniedResult(toolName, args, {
          message: advertisingReviewFailure(toolName, args),
          reason: 'tool_arguments_invalid',
        }) }
      }
      advertisingReview = { ...review, advertisingReviewDigest: fingerprint }
    }
  }

  const { policyDecision, boundaryReason, structuralApprover, structuralContext } =
    await applyToolStandingConsent({
      prisma, context, toolActorContext, auth, toolName, args, rawPolicyDecision, verifiedApprovalId,
    })

  const { emailApprover, emailPreparation } = await prepareHostedEmailApproval(prisma, context, hostedEmailSend,
    { actorContext: toolActorContext })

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
        ...(structuralContext || frozen.contextExtra || advertisingReview
          ? { contextExtra: { ...(structuralContext ?? {}), ...frozen.contextExtra, ...advertisingReview } } : {}),
        ...(structuralApprover ?? emailApprover
          ? { requiredApproverUserId: structuralApprover ?? emailApprover } : {}),
        ...(emailPreparation ? { prepare: emailPreparation } : {}),
      })
      return {
        decision: 'suspend',
        approval: {
          id: approval.id,
          notice: { version: 1, key: 'approval_tool', partial: false, toolName },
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

  // A person's verified approval of this exact call is the decision; review never asks it again.
  if (policyDecision.reviewMode === 'auto' && !auth.skipAutoReview && !hostedEmailSend?.approval
    && !verifiedApprovalId) {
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
            reason: review.reason,
            toolCallId,
            toolName,
            ...(frozen.contextExtra ? { contextExtra: frozen.contextExtra } : {}),
            ...(emailApprover ? { requiredApproverUserId: emailApprover } : {}),
            ...(emailPreparation ? { prepare: emailPreparation } : {}),
          })
          return { decision: 'suspend', approval: { id: approval.id, notice: review.reasonKey
            ? { version: 1, key: review.reasonKey === 'unavailable'
              ? 'approval_review_unavailable' : 'approval_review_unreliable', partial: false, toolName }
            : { version: 1, key: 'approval_review', partial: false, toolName, reason: review.reason }, toolName } }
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

  if (verifiedApprovalId && auth.consumeApprovalProof !== false && !hostedEmailSend) {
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
    // Preserve approved-send shapes; Clients management and own-words exports
    // also bind their exact private-source disclosure, so an approval never replaces it.
    if (!exactClientsWriteTool(toolName) && !ownWordsExportTool(toolName, executionArgs)) return {
      decision: 'allow', executionArgs, toolActorContext,
      ...(fileTool?.advertisingApproverId ? { approvedAdvertisingWrite: true as const } : {}),
      ...(resumedGmail ? { gmailDraftSendApproved: true as const } : {}),
      ...(resumedPublication ? { ticketPublicationReceipt: resumedPublication.receipt } : {}),
    }
  }

  const crmDisclosure = auth.consumeApprovalProof === false ? { status: 'unneeded' as const }
    : await authorizeCrmWriteDisclosure({ prisma, actorContext: toolActorContext,
      agentId: context.agent.id, runId: context.run.id, threadId: context.run.threadId,
      messageId: auth.resumeState?.messageId ?? context.run.triggerMessageId ?? '',
      channelId: context.channel.id, organizationId: context.channel.organizationId,
      teamId: context.channel.owningTeamId ?? toolActorContext.tenant.teamId ?? '',
      toolCallId, toolName, args: executionArgs, sources: context.consumedSources,
      liveRequester: auth.liveRequester === true, parentAgentId: auth.parentAgentId, runUtility: auth.runUtility,
      assertSourcesCurrent: context.captureContextSourceReceipts
        ? async () => { await context.captureContextSourceReceipts!() } : undefined,
      clientsIdentityOperation: hooks.clientsIdentityOperation })
  if (crmDisclosure.status === 'denied') return { decision: 'deny', result: toolDeniedResult(toolName, args, {
    message: 'This change needs an exact request from the person who wrote its private sources.',
    reason: 'private_conversation_disclosure_required',
  }) }
  return {
    decision: 'allow',
    ...(hostedEmailSend ? { hostedEmailSend } : {}),
    ...(disclosureShareAuthorized ? { disclosureShareAuthorized: true as const } : {}),
    ...(crmDisclosure.status === 'authorized' ? { crmWriteDisclosurePermit: crmDisclosure.permit } : {}),
    executionArgs,
    toolActorContext,
  }
}

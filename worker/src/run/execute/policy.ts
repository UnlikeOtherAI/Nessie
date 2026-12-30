import { Prisma, type PrismaClient } from '@prisma/client'
import { writeAuditEntry } from '@nessie/db'
import {
  parseAgentId,
  parseChannelId,
  parseTaskId,
  parseThreadId,
  withActionContext,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  buildScopeChain,
  consumeToolApprovalProof,
  resolveDecision,
  type PolicyRuleRow,
  verifyToolApprovalProof,
} from '@nessie/team-admin'
import { commonBrowserWriteOperation } from '../browser-control-actions.js'
import { EXECUTOR_BROWSER_CONTROL_TOOL_NAME } from '../executor-browser-control.js'
import { executorToolName } from '../executor-tool-descriptors.js'
import { hashJsonValue, summarizeToolInput } from '../tool-util.js'
import type { ToolDenialReason } from '../tool-policy.js'
import type { RunContext } from './types.js'

// The worker's tool-invoke gate shares the one policy evaluator in
// `@nessie/team-admin` (security boundary hardening, Workstream 5).
// What stays here is only the adapter: the prisma-model fetch, the
// per-binding row normalization, and the verdict mapping into the worker's
// denial vocabulary. The scope chain comes from the shared `buildScopeChain`
// with the run's channel/agent/tool ids passed as additional scope ids, and
// the evaluation runs with the worker's options — allow-by-default plus the
// run's approval proof — so every behavioural difference from the API's
// interactive check is a stated option, not a forked loop.

type WorkerPolicyRule = {
  action: string
  bindings: Array<{
    actorId: string
    actorType: string
  }>
  conditions: unknown
  effect: string
  id: string
  priority: number
  resourceType: string
  scope: string
  scopeId: string
}

type ToolPolicyEvaluation =
  | {
      allowed: true
      policyRuleId?: string
      policySource: string
      reviewMode?: 'auto'
      /** Exact current tool/args/continuation proof, verified but not claimed. */
      verifiedApprovalId?: string
    }
  | {
      allowed: false
      approvalActionType?: string
      policyRuleId?: string
      policySource: string
      reason: 'approval_required' | 'explicit_policy_deny'
    }

type ToolDeniedOutputReason =
  | ToolDenialReason
  | 'auto_review_denied'
  | 'approval_required'
  | 'explicit_policy_deny'
  | 'private_space_disclosure_required'
  | 'dev_section_disclosure_required'
  | 'private_conversation_disclosure_required'
  // An email lifecycle tool was called with arguments its strict schema
  // refuses — an unknown field, or a malformed id.
  | 'tool_arguments_invalid'
  | 'attachment_unavailable'
  // A `ticket.work` run that can reach its owner's machine, reaching past
  // Nessie, or a ticket write naming another ticket after host output.
  | 'ticket_work_standing'
  // A customer's wake of a Clients channel's agent, reaching for a tool that
  // is neither a Clients tool nor a knowledge read (`clients-reply-setup.ts`).
  | 'clients_reply_confined'
  // An untrusted internal event's wake reaching for a tool its event's
  // categories do not name (`internal-event-run-setup.ts`).
  | 'internal_event_confined'
  // A customer service's run reaching past its one capability, its origins or
  // its bound (`clients-service-setup.ts`).
  | 'clients_service_confined'
  // The agent's Browser grant was switched off after its run started.
  | 'browser_grant_revoked'
  // The human user has not accepted the current Finance & CFO Terms & Disclaimer.
  | 'finance_terms_required'

export const buildToolActorContext = (
  actorContext: AuthorizedActionContext,
  context: RunContext,
  toolName: string,
): AuthorizedActionContext =>
  withActionContext(actorContext, {
    agentId: parseAgentId(context.agent.id),
    channelId: parseChannelId(context.channel.id),
    taskId: parseTaskId(context.task.id),
    threadId: parseThreadId(context.run.threadId),
    toolId: toolName,
  })

// One resolution per binding, matching the flattened `$queryRaw` rows the
// API evaluator consumes.
const toPolicyRuleRows = (rules: WorkerPolicyRule[]): PolicyRuleRow[] =>
  rules.flatMap((rule) =>
    rule.bindings.map((binding) => ({
      action: rule.action,
      actorId: binding.actorId,
      actorType: binding.actorType,
      conditions: rule.conditions,
      effect: rule.effect,
      id: rule.id,
      priority: rule.priority,
      resourceType: rule.resourceType,
      scope: rule.scope,
      scopeId: rule.scopeId,
    })),
  )

export const evaluateToolInvokePolicy = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  context: RunContext,
  toolName: string,
  args: Record<string, unknown>,
): Promise<ToolPolicyEvaluation> => {
  const scopeFor = (toolId: string) => buildScopeChain(actorContext, {
    agentId: context.agent.id,
    channelId: context.channel.id,
    toolId,
  })
  const chain = scopeFor(toolName)
  const operation = toolName === EXECUTOR_BROWSER_CONTROL_TOOL_NAME ? commonBrowserWriteOperation(args) : null
  const underlying = operation ? scopeFor(executorToolName(operation)) : null

  const rules = (await prisma.policyRule.findMany({
    where: {
      action: 'invoke',
      organizationId: context.channel.organizationId,
      resourceType: 'tool',
      scopeId: { in: underlying ? [...new Set([...chain.scopeIds, ...underlying.scopeIds])] : chain.scopeIds },
    },
    include: { bindings: true },
    orderBy: [{ priority: 'asc' }],
  })) as WorkerPolicyRule[]

  const policyRules = toPolicyRuleRows(rules)
  const argsHash = hashJsonValue(args)
  const approvalProof = actorContext.approval?.approvalProof
  const approvalProofInput = {
    approvalId: actorContext.approval?.approvalId,
    argsHash,
    continuationRunId: context.run.id,
    organizationId: context.channel.organizationId,
    proof: approvalProof,
    toolName,
  }
  const verifiedApproval = await verifyToolApprovalProof(prisma, approvalProofInput)
  // Evaluate each name separately so an allow on one cannot erase review on the other.
  // The one proof remains bound to the actual proxy name and its entire request.
  const evaluate = (scope: typeof chain) => resolveDecision(
    underlying ? policyRules.filter(rule => scope.scopeIds.includes(rule.scopeId)) : policyRules,
    scope, { approvalSatisfied: verifiedApproval !== null, defaultVerdict: 'allow' },
  )
  let decision = evaluate(chain)
  if (underlying) {
    const native = evaluate(underlying)
    if (!native.allowed && (decision.allowed || native.reasonCode === 'EXPLICIT_DENY')) decision = native
    else if (decision.allowed && native.allowed && native.reviewMode === 'auto') decision = native
  }

  if (decision.allowed) {
    return {
      allowed: true,
      policyRuleId: decision.policyRuleId,
      policySource: decision.policySource,
      reviewMode: decision.reviewMode,
      ...(verifiedApproval ? { verifiedApprovalId: verifiedApproval.id } : {}),
    }
  }

  return deniedPolicyDecision(decision)
}

/**
 * The authorizer alone calls this at final dispatch, after structural and
 * automatic review gates have finished. Preflight therefore verifies a proof
 * without spending it, while every real execution claims it exactly once.
 */
export const consumeVerifiedToolApproval = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  context: RunContext,
  toolName: string,
  args: Record<string, unknown>,
  approvalId: string,
): Promise<boolean> => {
  const proof = actorContext.approval?.approvalProof
  if (!proof) return false
  return consumeToolApprovalProof(prisma, {
    approvalId,
    argsHash: hashJsonValue(args),
    continuationRunId: context.run.id,
    organizationId: context.channel.organizationId,
    proof,
    toolName,
  })
}

const deniedPolicyDecision = (
  decision: ReturnType<typeof resolveDecision>,
): ToolPolicyEvaluation => ({
  allowed: false,
  approvalActionType: decision.approvalActionType,
  policyRuleId: decision.policyRuleId,
  policySource: decision.policySource,
  reason:
    decision.reasonCode === 'APPROVAL_REQUIRED'
      ? 'approval_required'
      : 'explicit_policy_deny',
})


export const emitWorkerAuditEvent = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: {
    action:
      | 'executor.browser.action.dispatched'
      | 'executor.command.run.dispatched'
      | 'agent.deleted'
      | 'project.deleted'
      | 'agent.unbound'
      | 'trigger.deleted'
      | 'trigger.updated'
      | 'policy.evaluated'
      | 'disclosure.write_release'
      | 'agent.tool_access.updated'
      | 'kb.space.created'
      | 'comms.newsletter.campaign_created'
      | 'comms.newsletter.campaign_updated'
      | 'comms.newsletter.template_saved'
      | 'comms.newsletter.settings_updated'
    metadata?: Record<string, unknown>
    outcome: 'denied' | 'error' | 'success'
    reason?: string
    resourceId?: string
    resourceType: string
    tenantOverride?: {
      channelId?: string | null
      organizationId: string
      projectId?: string | null
      teamId?: string | null
    }
  },
): Promise<void> => {
  try {
    await writeAuditEntry(prisma, {
      action: input.action,
      actorId: actorContext.actor.actorId,
      actorType: actorContext.actor.actorType as 'user' | 'agent' | 'service' | 'system',
      channelId:
        input.tenantOverride?.channelId
        ?? actorContext.actionContext.channelId
        ?? actorContext.tenant.channelId
        ?? null,
      metadata: (input.metadata as Prisma.InputJsonValue | undefined) ?? null,
      organizationId: input.tenantOverride?.organizationId ?? actorContext.tenant.organizationId,
      outcome: input.outcome,
      projectId: input.tenantOverride?.projectId ?? actorContext.tenant.projectId ?? null,
      reason: input.reason ?? null,
      requestId: actorContext.actionContext.requestId,
      resourceId: input.resourceId ?? null,
      resourceType: input.resourceType,
      teamId:
        input.tenantOverride?.teamId
        ?? actorContext.tenant.teamId
        ?? actorContext.actionContext.teamId
        ?? null,
    })
  } catch {
    console.error('[worker:audit] Failed to emit audit event:', input.action, input.resourceType)
  }
}

export const validateRunActorContext = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  context: RunContext,
): Promise<void> => {
  const mismatches: string[] = []

  if (actorContext.tenant.organizationId !== context.channel.organizationId) {
    mismatches.push('tenant.organizationId')
  }
  if (actorContext.tenant.channelId && actorContext.tenant.channelId !== context.channel.id) {
    mismatches.push('tenant.channelId')
  }
  if (
    actorContext.actionContext.channelId
    && actorContext.actionContext.channelId !== context.channel.id
  ) {
    mismatches.push('actionContext.channelId')
  }
  if (
    actorContext.actionContext.agentId
    && actorContext.actionContext.agentId !== context.agent.id
  ) {
    mismatches.push('actionContext.agentId')
  }
  if (
    actorContext.actionContext.taskId
    && actorContext.actionContext.taskId !== context.task.id
  ) {
    mismatches.push('actionContext.taskId')
  }
  if (
    actorContext.actionContext.threadId
    && actorContext.actionContext.threadId !== context.run.threadId
  ) {
    mismatches.push('actionContext.threadId')
  }

  if (mismatches.length === 0) {
    return
  }

  await emitWorkerAuditEvent(prisma, actorContext, {
    action: 'policy.evaluated',
    metadata: {
      agentId: context.agent.id,
      channelId: context.channel.id,
      mismatches,
      runId: context.run.id,
      source: 'worker_actor_context_validation',
      taskId: context.task.id,
      threadId: context.run.threadId,
    },
    outcome: 'denied',
    reason: 'actor_context_mismatch',
    resourceId: context.run.id,
    resourceType: 'run',
    tenantOverride: {
      channelId: context.channel.id,
      organizationId: context.channel.organizationId,
      projectId: null,
      teamId: null,
    },
  })

  throw new Error('Actor context does not match the run execution context.')
}

export const toolDeniedResult = (
  toolName: string,
  args: Record<string, unknown>,
  input: {
    approvalActionType?: string
    message: string
    policyRuleId?: string
    policySource?: string
    reason: ToolDeniedOutputReason
  },
): { inputSummary: string; output: string; success: false } => ({
  inputSummary: summarizeToolInput(args),
  output: JSON.stringify({
    approvalActionType: input.approvalActionType,
    message: input.message,
    policyRuleId: input.policyRuleId,
    policySource: input.policySource,
    reason: input.reason,
    toolId: toolName,
    type: 'tool_denied',
  }),
  success: false,
})

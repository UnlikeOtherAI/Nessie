import type { PrismaClient } from '@prisma/client'
import type { ToolAuthorizationContext, ToolAuthorizationDecision, ToolAuthorizationHooks } from './tool-authorization-contract.js'
import { recordAutoReview, reviewableToolSurface, runAutoReview } from './auto-review.js'
import { approvalInputFor } from './gmail-send-approval.js'
import { toolDeniedResult } from './policy.js'
import { createToolApprovalRequest } from './tool-approval-requests.js'
import type { RunContext, ToolActorContext } from './types.js'

type AutoReviewApprovalPrepare = Parameters<typeof createToolApprovalRequest>[1]['prepare']

type AutoReviewCheckInput = {
  args: Record<string, unknown>
  auth: ToolAuthorizationContext
  context: RunContext
  emailApprover?: string
  emailPreparation?: AutoReviewApprovalPrepare
  emitAudit: (
    actorContext: ToolActorContext,
    input: { outcome?: string; policyRuleId?: string; reason?: string; source?: string; toolName?: string },
  ) => Promise<void>
  hooks: Pick<ToolAuthorizationHooks, 'reviewProposedAction'>
  policyDecision: {
    policyRuleId?: string
    policySource?: string
  }
  prisma: PrismaClient
  toolActorContext: ToolActorContext
  toolCallId: string
  toolName: string
}

/** Run automated action review when policy asks for `reviewMode: 'auto'`. */
export const runAuthorizedAutoReview = async (
  input: AutoReviewCheckInput,
): Promise<ToolAuthorizationDecision | null> => {
  const {
    args, auth, context, emailApprover, emailPreparation, emitAudit,
    hooks, policyDecision, prisma, toolActorContext, toolCallId, toolName,
  } = input
  const surface = reviewableToolSurface(toolName, {
    executorToolNames: auth.executorToolNames,
    mcpToolNames: auth.mcpToolNames,
  })
  if (!surface) return null

  const review = await runAutoReview(hooks.reviewProposedAction, { args, surface, toolName })
  await recordAutoReview(
    prisma,
    (auditInput) => emitAudit(toolActorContext, auditInput),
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

  if (review.verdict !== 'require_approval') return null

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
    return {
      decision: 'suspend',
      approval: {
        id: approval.id,
        notice: review.reasonKey
          ? {
              version: 1,
              key: review.reasonKey === 'unavailable'
                ? 'approval_review_unavailable'
                : 'approval_review_unreliable',
              partial: false,
              toolName,
            }
          : { version: 1, key: 'approval_review', partial: false, toolName, reason: review.reason },
        toolName,
      },
    }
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

import { provisionOwner } from '../dev-ticket-provision.js'
import type { PrismaClient } from '@prisma/client'
import { CONDITIONALLY_APPROVAL_GATED_TOOL_IDS, STRUCTURALLY_APPROVAL_GATED_TOOL_IDS } from '@nessie/runtime'
import { recordSendDecision, resolveStandingConsentForToolCall } from '@nessie/team-admin'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { RunContext } from './types.js'
import type { ToolAuthorizationContext } from './tool-authorization-contract.js'
import type { evaluateToolInvokePolicy } from './policy.js'
import { postAllowedByRuleCard } from './tool-approval-requests.js'
import { judgeSendBoundary } from './send-boundary-judge.js'
import { isPersonalGuestBookingPurpose } from '@nessie/team-admin/personal-guest'

/** Resolve family gates and standing consent without mixing them with tool dispatch. */
export const applyToolStandingConsent = async (input: {
  prisma: PrismaClient; context: RunContext; toolActorContext: AuthorizedActionContext
  auth: ToolAuthorizationContext; toolName: string; args: Record<string, unknown>
  rawPolicyDecision: Awaited<ReturnType<typeof evaluateToolInvokePolicy>>
  verifiedApprovalId: string | undefined
}) => {
  const { prisma, context, toolActorContext, auth, toolName, args, rawPolicyDecision, verifiedApprovalId } = input
  let boundaryReason: string | null = null
  let denialMessage: string | null = null
  let structuralApprover: string | null = null
  let structuralContext: Record<string, unknown> | null = null
  const policyDecision = await (async () => {
    if (toolName === 'dev_thread_provision' && !verifiedApprovalId
      && (rawPolicyDecision.allowed || rawPolicyDecision.reason === 'approval_required')) {
      const setup = await provisionOwner(prisma, toolActorContext, context.agent.id, args, context.run.id)
        .catch(() => null)
      if (!setup) return { ...rawPolicyDecision, allowed: false as const,
        approvalActionType: undefined as string | undefined, policyRuleId: undefined as string | undefined,
        reason: 'explicit_policy_deny' as const }
      const { owner, label, target } = setup
      structuralApprover = owner
      boundaryReason = 'The Computer owner must approve this setup. Only an operator can perform it.'
      const action = target.operation === 'provision_machine' ? 'Provision' : 'Install'
      structuralContext = { headline: action + ' ' + target.component + ' ' + target.version + ' on ' + label + '?',
        setupOperation: target.operation, setupMachine: label, setupComponent: target.component + ' ' + target.version,
        inputSummary: JSON.stringify(target) }
      return { ...rawPolicyDecision, allowed: false as const,
        approvalActionType: undefined as string | undefined, policyRuleId: undefined as string | undefined,
        reason: 'approval_required' as const }
    }
    if (isPersonalGuestBookingPurpose(toolActorContext.actionContext.purpose)
      && toolName === 'calendar_event_create' && !verifiedApprovalId
      && (rawPolicyDecision.allowed || rawPolicyDecision.reason === 'approval_required')) {
      structuralApprover = toolActorContext.actionContext.effectiveUserId ?? null
      boundaryReason = 'A teammate requested this booking by telephone or SMS. Only the owner can confirm it.'
      return { ...rawPolicyDecision, allowed: false as const,
        approvalActionType: undefined as string | undefined, policyRuleId: undefined as string | undefined,
        reason: 'approval_required' as const }
    }
    const adWrite = auth.mcpEntries?.find(entry => entry.exposedName === toolName && entry.advertisingApproverId)
    if (adWrite && !verifiedApprovalId && (rawPolicyDecision.allowed || rawPolicyDecision.reason === 'approval_required')) {
      structuralApprover = adWrite.advertisingApproverId ?? null
      structuralContext = { advertisingOperation: toolName, contentPreview: true,
        advertisingSpend: toolName === 'adgoes_deployment_set_status' && args.status === 'ACTIVE'
          || toolName === 'adgoes_deployment_update_budget',
        advertisingClient: args.projectId ?? args.name,
        advertisingAccount: args.accountId, advertisingPlatform: args.platform,
        advertisingDailyBudget: args.expectedDailyBudget ?? args.dailyBudget,
        advertisingCurrency: args.expectedCurrency, advertisingTimeZone: args.expectedTimeZone,
        advertisingStart: args.expectedStartAt ?? args.startAt, advertisingEnd: args.expectedEndAt ?? args.endAt,
        advertisingMaximum: args.expectedMaximumAmount, advertisingStatus: args.status,
        inputSummary: JSON.stringify(args, null, 2) }
      return { ...rawPolicyDecision, allowed: false as const,
        approvalActionType: undefined as string | undefined, policyRuleId: undefined as string | undefined,
        reason: 'approval_required' as const }
    }
    // An API app operation whose stored first-party effect is `write` commits
    // a change at its vendor, so the person approves each exact call whatever
    // the agent's policy or review mode says (docs/standards/api-apps.md).
    if (!verifiedApprovalId && (rawPolicyDecision.allowed || rawPolicyDecision.reason === 'approval_required')
      && auth.mcpEntries?.some((entry) => entry.exposedName === toolName && entry.firstPartyWrite === true)) {
      return { ...rawPolicyDecision, allowed: false as const,
        approvalActionType: undefined as string | undefined, policyRuleId: undefined as string | undefined,
        reason: 'approval_required' as const }
    }
    if (
      !rawPolicyDecision.allowed
      || !(STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has(toolName) || CONDITIONALLY_APPROVAL_GATED_TOOL_IDS.has(toolName))
      || verifiedApprovalId !== undefined
    ) {
      return rawPolicyDecision
    }
    // Personal mail sends (Gmail and Microsoft 365) always need an explicit human
    // Send decision; saved standing grants continue to authorize Calendar only.
    if (toolName === 'gmail_draft_send' || toolName === 'm365_send') return { ...rawPolicyDecision, allowed: false as const,
      approvalActionType: undefined as string | undefined, policyRuleId: undefined as string | undefined,
      reason: 'approval_required' as const }
    // A family that owns its own escalation answers first and is final for its
    // tools; standing consent is the send-as-you path and does not apply there.
    const familyDecision = auth.structuralGate
      ? await auth.structuralGate({ args, toolName })
      : null
    if (familyDecision) {
      if (familyDecision.denyMessage) {
        denialMessage = familyDecision.denyMessage
        return {
          ...rawPolicyDecision,
          allowed: false as const,
          approvalActionType: undefined as string | undefined,
          policyRuleId: undefined as string | undefined,
          reason: 'explicit_policy_deny' as const,
        }
      }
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
    // A connected-mailbox send that the structural gate could not uniquely
    // resolve to an accountable mailbox must never fall through to standing
    // consent or create an unpinned approval.
    if (toolName === 'mailbox_send' && auth.structuralGate) {
      return {
        ...rawPolicyDecision,
        allowed: false as const,
        approvalActionType: undefined as string | undefined,
        policyRuleId: undefined as string | undefined,
        reason: 'explicit_policy_deny' as const,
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
      await postAllowedByRuleCard(prisma, context, toolActorContext, { toolName })
      return rawPolicyDecision
    }
    // Shown on the approval card: the person should see why they were asked.
    boundaryReason = verdict.reason
    return escalate()
  })()

  return { policyDecision, boundaryReason, denialMessage, structuralApprover, structuralContext }
}

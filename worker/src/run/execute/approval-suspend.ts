import { prepareTeamMembershipSnapshot } from '@nessie/team-admin'
import { openApprovalCard } from '../approval-card.js'
import type { AgentRunNotice } from '@nessie/schemas'
import { Prisma } from '@prisma/client'
import { isPersonApprovedTool, STRUCTURALLY_APPROVAL_GATED_TOOL_IDS } from '@nessie/runtime'
import {
  APPROVAL_ACTIONS,
  ApprovalActionSchema,
  approvalDisplayAction,
  parseAgentId,
  type ApprovalAction,
  type RunExecuteJobPayload,
} from '@nessie/schemas'
import type { InvocationRecord } from '@nessie/runtime'

import {
  applySuspendedState,
  persistSuspensionCheckpoint,
  postSuspensionNotice,
} from './run-suspend.js'
import { buildScopes } from './scopes.js'
import { generateCheckpointNote } from './run-stop.js'
import type { RunInference } from './run-inference.js'
import type { ExecutionDependencies, RunContext } from './types.js'

export type ApprovalSuspendPlan = {
  approvalId: string
  checkpointId: string
  notice: AgentRunNotice
  toolName: string
}

/**
 * Persist the same checkpoint shape budget stops use, but classify it as an
 * approval gate. The model-authored note remains untrusted; the exact tool
 * call and original actor identity are server-authored on ApprovalRequest.
 */
export const prepareApprovalSuspend = async (
  deps: ExecutionDependencies,
  context: RunContext,
  input: {
    approval: { id: string; notice: AgentRunNotice; toolName: string }
    goal: string
    inference: RunInference
    invocationSink: InvocationRecord[]
    lastAssistantText: string
    messages: Parameters<typeof generateCheckpointNote>[2]['messages']
    priorGeneration: number
  },
): Promise<ApprovalSuspendPlan> => {
  const checkpointId = await persistSuspensionCheckpoint(deps, context, {
    eventPayload: { approvalId: input.approval.id, toolName: input.approval.toolName },
    goal: input.goal,
    inference: input.inference,
    invocationSink: input.invocationSink,
    lastAssistantText: input.lastAssistantText,
    messages: input.messages,
    priorGeneration: input.priorGeneration,
    reason: 'approval_required',
  })
  return {
    approvalId: input.approval.id,
    checkpointId,
    notice: input.approval.notice,
    toolName: input.approval.toolName,
  }
}

/**
 * Suspend the run rather than terminalizing it. `waiting_approval` deliberately
 * keeps the thread slot and working marker held until an approval exit chooses
 * the next run.
 */
/**
 * One durable alert per approval, for the exact person who must resolve it.
 *
 * Best-effort: a failed alert must never lose the suspension itself, which is
 * the part that keeps the action from happening. Uniqueness comes from the
 * existing `(user_id, event_key)` constraint, so a redelivered job cannot
 * double-alert.
 */
const raiseApprovalAlert = async (
  deps: ExecutionDependencies,
  input: {
    approvalId: string
    channelId: string
    organizationId: string
    toolName: string
    userId: string | null
  },
): Promise<void> => {
  if (!input.userId) return
  if (input.toolName !== 'dev_thread_provision' && !isPersonApprovedTool(input.toolName)) return
  try {
    await deps.prisma.userAlert.create({
      data: {
        approvalRequestId: input.approvalId,
        channelId: input.channelId,
        eventKey: `approval:${input.approvalId}`,
        kind: 'approval_requested',
        organizationId: input.organizationId,
        userId: input.userId,
      },
    })
  } catch (error) {
    console.error('[worker.approval-alert] could not raise alert', input.approvalId, error)
  }
}

/**
 * The request's own action, which the card and `approval.needed` must repeat:
 * a DeepCRM continuation (`deepcrm.tool.continue`) is its own card, and one
 * stamped `tool.invoke` drew the generic tool gate over a DeepCRM request. A
 * row that cannot be read keeps the builtin gate's action.
 */
const requestAction = async (deps: ExecutionDependencies, approvalId: string): Promise<ApprovalAction> => {
  const row = await deps.prisma.approvalRequest.findUnique({ where: { id: approvalId }, select: { action: true } })
  const parsed = ApprovalActionSchema.safeParse(row && approvalDisplayAction(row.action))
  return parsed.success ? parsed.data : APPROVAL_ACTIONS.toolInvoke
}

// Never copy the ticket, model response or checkpoint to an owner outside the channel.
export async function deliverOwnerSetupCard(deps: ExecutionDependencies, payload: RunExecuteJobPayload,
  context: RunContext, approvalId: string, action: ApprovalAction) {
  const organizationId = context.channel.organizationId
  const teamId = payload.actorContext.tenant.teamId
  if (!teamId) return
  const approval = await deps.prisma.approvalRequest.findFirst({ where: {
    id: approvalId, teamId, organizationId, agentId: context.agent.id, status: 'pending',
    toolName: 'dev_thread_provision',
  }, select: { requiredApproverUserId: true } })
  const owner = approval?.requiredApproverUserId
  if (!owner) return
  const org = await deps.prisma.organization.findUniqueOrThrow({ where: { id: organizationId },
    select: { externalOrgId: true } })
  const preparedAudience = org.externalOrgId
    ? await prepareTeamMembershipSnapshot(deps.prisma, payload.actorContext, deps.uoaAssuranceResolver) : undefined
  const copies = await openApprovalCard(deps, {
    organizationId, teamId, agentId: context.agent.id, originThreadId: context.run.threadId,
    originChannelId: context.channel.id, content: '', assistantCopiesOnly: true, preparedAudience,
    approverUserIds: [owner], gate: { action, approvalId, status: 'pending', toolName: 'dev_thread_provision' },
  })
  return { userId: owner, channelId: copies.find(copy => copy.userId === owner)?.channelId ?? context.channel.id }
}

export const suspendRunForApproval = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  input: ApprovalSuspendPlan & {
    invocations: InvocationRecord[]
    responseText: string
  },
): Promise<void> => {
  // A suspension notice for a mailbox action must carry the acting person's
  // basis explicitly. The gate fires BEFORE the handler runs, so nothing has
  // fed the run's consumed-source sink yet — and an empty basis means
  // unrestricted, which would post "your assistant wants to send an email" and
  // the approval affordance into whatever room the run is answering in.
  if (STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has(input.toolName)) {
    const actingUserId = payload.actorContext.actionContext.effectiveUserId
    if (actingUserId) {
      context.consumedSources?.add({ scopeType: 'user', scopeId: actingUserId })
    }
  }

  const content = input.responseText.trim()
    ? input.responseText
    : input.notice.key
  const action = await requestAction(deps, input.approvalId)
  await postSuspensionNotice(deps, context, {
    content,
    metadata: {
      approvalGate: {
        // `action` is what the card renders from and every approval carries
        // one — the request row's, so a DeepCRM request draws DeepCRM's card;
        // the three run-gate-only fields stay optional beside it.
        action,
        notice: { ...input.notice, partial: input.responseText.trim().length > 0 },
        approvalId: input.approvalId,
        checkpointId: input.checkpointId,
        runId: context.run.id,
        status: 'pending',
        toolName: input.toolName,
      },
    } as Prisma.InputJsonValue,
  })
  // The card is only seen by somebody already looking at the thread. A mailbox
  // approval raised by a schedule at 06:00 needs the bell, or it expires
  // unseen — the failure the plan named and the reason this is durable rather
  // than push-only.
  const setup = input.toolName === 'dev_thread_provision'
  const recipient = setup ? await deliverOwnerSetupCard(deps, payload, context, input.approvalId, action) : null
  await raiseApprovalAlert(deps, {
    approvalId: input.approvalId,
    channelId: recipient?.channelId ?? context.channel.id,
    organizationId: context.channel.organizationId,
    toolName: input.toolName,
    userId: setup ? recipient?.userId ?? null : payload.actorContext.actionContext.effectiveUserId ?? null,
  })

  await applySuspendedState(deps, payload, context, {
    agentStatus: 'waiting_approval',
    invocations: input.invocations,
    runStatus: 'waiting_approval',
  })
  await deps.realtimeTransport.publishWs(buildScopes(context), {
    data: {
      action,
      agentId: parseAgentId(context.agent.id),
      approvalId: input.approvalId,
      reason: input.notice.key === 'approval_review' ? input.notice.reason : input.notice.key,
      taskId: context.task.id,
    },
    event: 'approval.needed',
  })
}

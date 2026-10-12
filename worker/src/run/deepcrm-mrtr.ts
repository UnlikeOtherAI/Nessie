import { Prisma, type ChannelSystemType } from '@prisma/client'
import { deepCrmArgumentsSha256, notificationPreview } from '@nessie/runtime'
import {
  APPROVAL_ACTIONS,
  parseAgentId,
  parseChannelId,
  parseThreadId,
  type ApprovalGateMetadata,
  type DeepCrmApprovalContext,
  type DeepCrmApprovalResumeState,
} from '@nessie/schemas'
import {
  createApprovalRequestOnce,
  postApprovalCards,
  resolveApprovalCardTargets,
  TooManyPendingApprovalsError,
} from '@nessie/team-admin'

import type { DeepCrmCallContext, DeepCrmToolResult } from './deepcrm-call.js'
import {
  deepCrmApprovalRequestedSentence,
  deepCrmConfirmRequestedSentence,
  deepCrmSubAgentApprovalSentence,
  DEEP_CRM_REISSUED_PREFIX,
} from './deepcrm-refusal-copy.js'
import type { DeepCrmInputRequest } from './deepcrm-transport.js'
import { buildRealtimeScopesForChannel } from './pa-tools/message-destination.js'
import { summarizeToolInput } from './tool-util.js'

/**
 * DeepCRM's `input_required` answer as a Nessie approval card
 * (docs/plans/2026-09-28-deepcrm-agent-tools/approvals.md → "The request row",
 * "The run parks"). The dispatch opens one `deepcrm.tool.continue` request per
 * call and hands back `pendingApproval`, so the run parks exactly as it does
 * on the builtin gate: checkpoint, card in the conversation, alerts,
 * `waiting_approval`. The opaque `requestState` stays server-side; the model
 * never handles it.
 */

/** Inside DeepCRM's own TTLs (900 s for a confirmation, 24 h for an approval). */
export const DEEP_CRM_CONFIRM_EXPIRY_MS = 14 * 60 * 1000
export const DEEP_CRM_APPROVAL_EXPIRY_MS = 23 * 60 * 60 * 1000

/** How long DeepCRM itself keeps a decision open, for the "stands for" sentence. */
export const DEEP_CRM_DECISION_TTL_MS = { confirm: 15 * 60 * 1000, approval: 24 * 60 * 60 * 1000 } as const

/** The call that asked, frozen: what the continuation re-sends and re-checks. */
export type DeepCrmFrozenCall = {
  registryEntryId: string
  descriptorFingerprint: string
  tool: string
  exposedName: string
  /** `deepCrmToolArguments(...)` of the model's arguments. */
  args: Record<string, unknown>
  /** The loop's tool-call id; the approval row's dedupe key with the run. */
  toolCallId: string
}

/** The person the request is made for, as the card and the alerts name them. */
export type DeepCrmRequester = { userId: string; name: string }

/**
 * Is this call the run's own? Only a call its main loop claimed may park the
 * run: the loop claims every external dispatch in the tool-effect ledger
 * before it runs (`execute/tool-effect-ledger.ts`), and a sub-agent's calls
 * are never claimed. A sub-agent cannot suspend, so a request opened for it
 * would be a card nobody's run waits on.
 */
const isRunOwnDispatch = async (ctx: DeepCrmCallContext, toolCallId: string): Promise<boolean> => {
  const effect = await ctx.prisma.runToolEffect.findUnique({
    where: { runId_toolCallId: { runId: ctx.run.runId, toolCallId } },
    select: { state: true },
  })
  return effect?.state === 'dispatched'
}

/**
 * Who is told about an approval: the team's organisation owners and admins
 * other than the person it is for. Who may press is decided at resolve time
 * from the presser's live UOA team role; this only rings the bell.
 */
const teamApproverUserIds = async (ctx: DeepCrmCallContext, requesterUserId: string): Promise<string[]> => {
  const members = await ctx.prisma.teamMember.findMany({
    where: {
      teamId: ctx.team.teamId,
      user: {
        organizationMembers: {
          some: { organizationId: ctx.organizationId, deactivatedAt: null, role: { in: ['owner', 'admin'] } },
        },
      },
    },
    select: { userId: true },
  })
  return [...new Set(members.map((member) => member.userId))].filter((userId) => userId !== requesterUserId)
}

/**
 * The card's copy in the Personal Assistant conversation of every person told
 * who cannot read the conversation the run is in. The origin card itself is
 * posted by the suspension (`execute/approval-suspend.ts`).
 */
const postApproverCopies = async (
  ctx: DeepCrmCallContext,
  input: { approvalId: string; approverUserIds: string[]; message: string; tool: string },
): Promise<void> => {
  const targets = await resolveApprovalCardTargets(ctx.prisma, {
    approverUserIds: input.approverUserIds,
    organizationId: ctx.organizationId,
    teamId: ctx.team.teamId,
    originChannelId: ctx.run.channel.id,
    originSystemChannelType: ctx.run.channel.systemChannelType,
    originThreadId: null,
  })
  if (targets.length === 0) return
  const gate: ApprovalGateMetadata = {
    action: APPROVAL_ACTIONS.deepCrmToolContinue,
    approvalId: input.approvalId,
    runId: ctx.run.runId,
    status: 'pending',
    toolName: input.tool,
  }
  const written = await postApprovalCards(ctx.prisma, {
    agentId: ctx.agentId, content: input.message, gate, targets,
  })
  for (const card of written) {
    await ctx.realtime?.publishWs(
      buildRealtimeScopesForChannel({
        channelId: card.channelId,
        organizationId: ctx.organizationId,
        systemChannelType: card.systemChannelType as ChannelSystemType | null,
      }),
      {
        data: {
          agentId: parseAgentId(ctx.agentId),
          channelId: parseChannelId(card.channelId),
          contentPreview: notificationPreview(input.message, 200),
          messageId: card.messageId,
          role: 'assistant' as const,
          threadId: parseThreadId(card.threadId),
        },
        event: 'message.new',
      },
    ).catch((error: unknown) => console.error('[worker.deep-crm] approval copy not announced', card.messageId, error))
  }
}

/** The P2002 duplicate: the (run, tool call) already has a request, perhaps already answered. */
const existingRequestFor = async (ctx: DeepCrmCallContext, toolCallId: string): Promise<{ id: string } | null> =>
  ctx.prisma.approvalRequest.findFirst({
    where: { runId: ctx.run.runId, toolCallId },
    select: { id: true },
  })

/**
 * Open (or find) the request for one `input_required` answer and park the run
 * on it. `reissued` marks a continuation DeepCRM answered with a fresh
 * elicitation: the model is told the earlier decision did not apply.
 */
export const requestDeepCrmDecision = async (
  ctx: DeepCrmCallContext,
  input: {
    requester: DeepCrmRequester
    call: DeepCrmFrozenCall
    request: DeepCrmInputRequest
    reissued?: boolean
  },
): Promise<DeepCrmToolResult> => {
  const { call, request, requester } = input
  const inputSummary = summarizeToolInput(call.args)
  if (!await isRunOwnDispatch(ctx, call.toolCallId)) {
    return { inputSummary, output: deepCrmSubAgentApprovalSentence(call.tool), success: false }
  }
  const confirm = request.kind === 'confirm'
  const argsHash = deepCrmArgumentsSha256(call.args)
  const approverUserIds = confirm ? [] : await teamApproverUserIds(ctx, requester.userId)
  const context: DeepCrmApprovalContext = {
    kind: request.kind,
    message: request.message,
    tool: call.tool,
    exposedName: call.exposedName,
    // The role DeepCRM named on the approval (`owner` for erasure and
    // suppression removal): the card's "Requires …" line and the resolve
    // check read it, so an admin is never offered what DeepCRM would refuse.
    requiredRole: confirm ? null : request.requiredRole ?? 'admin',
    requesterUserId: requester.userId,
    requesterName: requester.name,
    agentName: ctx.run.agentName,
    teamId: ctx.team.teamId,
    teamName: ctx.team.teamName,
    argumentsSummary: inputSummary,
  }
  const deepCrm: DeepCrmApprovalResumeState = {
    instanceId: ctx.team.instanceId,
    registryEntryId: call.registryEntryId,
    descriptorFingerprint: call.descriptorFingerprint,
    tool: call.tool,
    exposedName: call.exposedName,
    args: call.args,
    requestKey: request.kind,
    requestedSchema: request.requestedSchema,
    requestState: request.requestState,
    externalOrgId: ctx.team.externalOrgId,
    externalTeamId: ctx.team.externalTeamId,
  }
  const resumeState = {
    actorContext: ctx.actorContext,
    args: call.args,
    interactive: ctx.run.interactive,
    messageId: ctx.run.messageId,
    deepCrm,
  }

  let approvalId: string
  try {
    const opened = await createApprovalRequestOnce(ctx.prisma, {
      action: APPROVAL_ACTIONS.deepCrmToolContinue,
      actorContext: ctx.actorContext,
      requester: { agentId: ctx.agentId },
      reason: request.message || `DeepCRM asks for a decision on ${call.tool}.`,
      context: { deepCrm: context },
      taskId: ctx.run.taskId,
      runId: ctx.run.runId,
      requiredApproverUserId: confirm ? requester.userId : null,
      projectId: ctx.run.channel.projectId,
      teamId: ctx.team.teamId,
      channelId: ctx.run.channel.id,
      expiresInMs: confirm ? DEEP_CRM_CONFIRM_EXPIRY_MS : DEEP_CRM_APPROVAL_EXPIRY_MS,
      toolCallId: call.toolCallId,
      toolName: call.tool,
      argsHash,
      resumeState: resumeState as unknown as Prisma.InputJsonValue,
      approverUserIds,
      lockKey: `deepcrm:${ctx.run.runId}:${call.toolCallId}`,
      matches: (pending) => pending.toolCallId === call.toolCallId
        && pending.toolName === call.tool && pending.argsHash === argsHash,
    })
    approvalId = opened.approval.id
    if (!opened.created) {
      // A redelivered call asked DeepCRM again and got a fresh state for the
      // same pending decision; the continuation must echo the newest one.
      await ctx.prisma.approvalRequest.updateMany({
        where: { id: approvalId, status: 'pending' },
        data: { resumeState: resumeState as unknown as Prisma.InputJsonValue },
      })
    } else if (opened.approvers.length > 0) {
      await postApproverCopies(ctx, {
        approvalId, approverUserIds: opened.approvers, message: request.message, tool: call.tool,
      }).catch((error: unknown) => console.error('[worker.deep-crm] approval copies not posted', approvalId, error))
    }
  } catch (error) {
    if (error instanceof TooManyPendingApprovalsError) {
      return { inputSummary, output: error.message, success: false }
    }
    // The (run, tool call) already has a request of any status: hand that one back.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error
    const existing = await existingRequestFor(ctx, call.toolCallId)
    if (!existing) throw error
    approvalId = existing.id
  }

  const sentence = confirm
    ? deepCrmConfirmRequestedSentence(requester.name, call.tool, request.message)
    : deepCrmApprovalRequestedSentence(call.tool, request.message)
  return {
    inputSummary,
    output: `${input.reissued ? DEEP_CRM_REISSUED_PREFIX : ''}${sentence}`,
    pendingApproval: {
      approvalId,
      notice: confirm
        ? { version: 1, key: 'deepcrm_confirm', partial: false, toolName: call.tool }
        : { version: 1, key: 'deepcrm_approval', partial: false, toolName: call.tool },
      toolName: call.tool,
    },
    success: false,
  }
}

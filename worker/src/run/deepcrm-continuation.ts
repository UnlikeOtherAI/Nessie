import type { WorkerPersonReader } from './person-displays.js'
import type { PrismaClient } from '@prisma/client'
import { resolveChannelOwningTeamId, teamOrOrganizationScope } from '@nessie/db'
import {
  APPROVAL_ACTIONS,
  ApprovalContextSchema,
  ApprovalResumeStateSchema,
  parseAgentId,
  parseChannelId,
  parseTaskId,
  type DeepCrmApprovalContext,
  type DeepCrmApprovalKind,
  type DeepCrmApprovalResumeState,
  type UoaSessionIdentity,
} from '@nessie/schemas'
import { consumeDeepCrmApprovalProof, updateApprovalCardsStatus } from '@nessie/team-admin'

import {
  callDeepCrmSigned,
  recordDeepCrmSources,
  type DeepCrmCallContext,
  type DeepCrmToolResult,
} from './deepcrm-call.js'
import { DEEP_CRM_DECISION_TTL_MS, requestDeepCrmDecision, type DeepCrmRequester } from './deepcrm-mrtr.js'
import {
  DEEP_CRM_APPROVAL_ALREADY_USED,
  DEEP_CRM_APPROVAL_CONSUMED,
  DEEP_CRM_APPROVAL_TOOL_CHANGED,
  deepCrmApproverIdentitySentence,
  deepCrmContinuationUnreachableSentence,
  deepCrmDeclinedSentence,
  deepCrmPersonLabel,
  deepCrmPolicyDeniedSentence,
  deepCrmRejectedLine,
  deepCrmUnsupportedInputSentence,
} from './deepcrm-refusal-copy.js'
import { providerSafeToolCallId } from './execute/prepared-card-call.js'
import { summarizeToolInput } from './tool-util.js'

/**
 * The continuation of a DeepCRM call a person decided on
 * (docs/plans/2026-09-28-deepcrm-agent-tools/approvals.md → "The worker
 * re-issues once, before any model turn"). The approval's resume carried the
 * decision and the presser's UOA identity into this run and the payload's
 * prepared call; the dispatch here re-issues the frozen call once — signed as
 * the presser, with the agent's provenance — and the model reads the answer.
 */

/**
 * What the approval resume put on this run: the presser on
 * `actorContext.approval`, and on the payload's `deepCrmContinuation` the
 * decision and the note they wrote — read from there, because the row's own
 * resolution note gains the effect's outcome after the resume.
 */
export type DeepCrmContinuationInput = {
  approvalId: string
  proof: string
  approverId: string | null
  approverIdentity: UoaSessionIdentity | null
  decision: 'approved' | 'rejected'
  note: string | null
}

export type LoadedDeepCrmContinuation = {
  approvalId: string
  proof: string
  /** The presser's note, as they wrote it. */
  note: string | null
  /** The prepared call's id in this run's loop. */
  toolCallId: string
  approver: { userId: string | null; name: string; identity: UoaSessionIdentity | null }
  resume: DeepCrmApprovalResumeState
  context: DeepCrmApprovalContext
  createdAt: Date
  taskId: string | null
}

/** The provenance id DeepCRM records for a continuation: `approval:<id>`. */
export const deepCrmContinuationProvenanceId = (approvalId: string): string => `approval:${approvalId}`

/** The prepared call's id as the loop runs it (the payload's `approval:<id>`, provider-safe). */
export const deepCrmContinuationToolCallId = (approvalId: string): string =>
  providerSafeToolCallId(deepCrmContinuationProvenanceId(approvalId))

/** Read the approval this run continues — without consuming it — so the toolset can route its call. */
export const loadDeepCrmContinuation = async (
  prisma: Pick<PrismaClient, 'approvalRequest' | 'user'>,
  input: { organizationId: string; continuation: DeepCrmContinuationInput; readPeople?: WorkerPersonReader },
): Promise<LoadedDeepCrmContinuation | null> => {
  const { continuation } = input
  const row = await prisma.approvalRequest.findFirst({
    where: {
      id: continuation.approvalId,
      organizationId: input.organizationId,
      action: APPROVAL_ACTIONS.deepCrmToolContinue,
    },
    select: { context: true, createdAt: true, resolverId: true, resumeState: true, taskId: true },
  })
  const resume = ApprovalResumeStateSchema.safeParse(row?.resumeState)
  const context = ApprovalContextSchema.safeParse(row?.context)
  if (!row || !resume.success || !resume.data.deepCrm || !context.success || !context.data.deepCrm) return null
  const approverUserId = continuation.approverId ?? row.resolverId
  const people = input.readPeople ? await input.readPeople([
    context.data.deepCrm.requesterUserId, ...(approverUserId ? [approverUserId] : []),
  ]) : null
  return {
    approvalId: continuation.approvalId,
    proof: continuation.proof,
    note: continuation.note,
    toolCallId: deepCrmContinuationToolCallId(continuation.approvalId),
    approver: {
      userId: approverUserId,
      name: deepCrmPersonLabel(approverUserId ? people?.get(approverUserId) : null, 'the approver'),
      identity: continuation.approverIdentity,
    },
    resume: resume.data.deepCrm,
    context: { ...context.data.deepCrm,
      requesterName: people?.get(context.data.deepCrm.requesterUserId) ?? null,
      teamName: null },
    createdAt: row.createdAt,
    taskId: row.taskId,
  }
}

/** Whether the row the approval froze is still the tool it was, and still this agent's. */
export type DeepCrmRowFreshness = 'current' | 'changed' | 'not_granted'

/** DeepCRM's answer to the elicitation: accept with the decision, or decline a confirmation. */
const decisionResponse = (
  kind: DeepCrmApprovalKind,
  approved: boolean,
  note: string | null,
): { action: 'accept' | 'decline'; content?: Record<string, unknown> } => {
  const withNote = note?.trim() ? { note: note.trim().slice(0, 500) } : {}
  if (kind === 'confirm') return approved ? { action: 'accept', content: { confirmed: true } } : { action: 'decline' }
  return { action: 'accept', content: { approved, ...withNote } }
}

/** A frozen tool that changed before anyone decided resolves the approval `expired` with `tool_changed`. */
const expireForChangedTool = async (ctx: DeepCrmCallContext, continuation: LoadedDeepCrmContinuation) => {
  const expired = await ctx.prisma.$transaction(async (tx) => {
    const updated = await tx.approvalRequest.updateMany({
      where: { id: continuation.approvalId, status: { in: ['approved', 'rejected'] } },
      data: { status: 'expired', resolutionNote: 'tool_changed' },
    })
    if (updated.count === 1) {
      await updateApprovalCardsStatus(tx, { approvalId: continuation.approvalId, status: 'expired' })
    }
    return updated.count === 1
  })
  if (!expired || !ctx.realtime) return
  await ctx.realtime.publishWs(
    [
      // The run's room and its team, never the whole organisation.
      teamOrOrganizationScope({
        organizationId: ctx.actorContext.tenant.organizationId,
        teamId: await resolveChannelOwningTeamId(ctx.prisma, {
          channelId: ctx.run.channel.id, organizationId: ctx.actorContext.tenant.organizationId,
        }),
      }),
      { kind: 'channel', channelId: parseChannelId(ctx.run.channel.id) },
    ],
    {
      data: {
        approvalId: continuation.approvalId,
        taskId: parseTaskId(continuation.taskId ?? ctx.run.taskId),
        agentId: parseAgentId(ctx.agentId),
        outcome: 'expired',
        resolvedAt: new Date().toISOString(),
      },
      event: 'approval.resolved',
    },
  ).catch((error: unknown) => console.error('[worker.deep-crm] expiry not announced', continuation.approvalId, error))
}

/**
 * Re-issue the decided call once. `freshness` is the toolset's own re-read of
 * the row; `requester` names the person a fresh elicitation would be for. The
 * call is signed as the presser for the card's team — the frozen call's UOA
 * organisation and team — whatever team their own session is active in: the
 * resolve already checked their organisation and credential epoch, and UOA
 * re-checks their membership at the delegation exchange.
 */
export const continueDeepCrmCall = async (
  ctx: DeepCrmCallContext,
  input: {
    continuation: LoadedDeepCrmContinuation
    freshness: (call: { registryEntryId: string; tool: string; fingerprint: string }) => Promise<DeepCrmRowFreshness>
    requester: DeepCrmRequester
  },
): Promise<DeepCrmToolResult> => {
  const { continuation } = input
  const inputSummary = summarizeToolInput(continuation.resume.args)
  const answer = (output: string, success = false): DeepCrmToolResult => ({ inputSummary, output, success })

  // Once: a redelivered job, a second worker or a replayed call finds it used.
  const consumed = await consumeDeepCrmApprovalProof(ctx.prisma, {
    approvalId: continuation.approvalId,
    runId: ctx.run.runId,
    organizationId: ctx.organizationId,
    proof: continuation.proof,
  })
  if (!consumed) return answer(DEEP_CRM_APPROVAL_ALREADY_USED)
  const resumed = ApprovalResumeStateSchema.safeParse(consumed.resumeState)
  const frozen = resumed.success && resumed.data.deepCrm ? resumed.data.deepCrm : continuation.resume

  const freshness = await input.freshness({
    registryEntryId: frozen.registryEntryId, tool: frozen.tool, fingerprint: frozen.descriptorFingerprint,
  })
  if (freshness !== 'current') {
    await expireForChangedTool(ctx, continuation)
    return answer(DEEP_CRM_APPROVAL_TOOL_CHANGED)
  }

  // The row claimed once is the authority on the decision; the note is the presser's own words.
  const approved = consumed.status === 'approved'
  const approver = continuation.approver
  const message = continuation.context.message
  // A declined confirmation sends nothing: DeepCRM recorded nothing to
  // reject, and its own confirmation lapses.
  if (frozen.requestKey === 'confirm' && !approved) return answer(deepCrmDeclinedSentence(approver.name, message))

  const identity = approver.identity
  if (!identity || identity.tokenVersion === null) {
    return answer(deepCrmApproverIdentitySentence(approver.name, ctx.team.teamName))
  }
  const call = await callDeepCrmSigned(ctx, {
    signer: { subject: identity.subject, tokenVersion: identity.tokenVersion },
    tool: frozen.tool,
    args: frozen.args,
    toolCallId: deepCrmContinuationProvenanceId(continuation.approvalId),
    continuation: {
      inputResponses: { [frozen.requestKey]: decisionResponse(frozen.requestKey, approved, continuation.note) },
      requestState: frozen.requestState,
    },
  })
  if (!call.ok) {
    if (call.failure.kind === 'identity') {
      return answer(deepCrmApproverIdentitySentence(approver.name, ctx.team.teamName))
    }
    const remaining = continuation.createdAt.getTime() + DEEP_CRM_DECISION_TTL_MS[frozen.requestKey] - Date.now()
    return answer(deepCrmContinuationUnreachableSentence(approver.name, remaining))
  }

  const outcome = call.answer
  // The answer was redacted for the presser: their scope is its audience.
  const structured = outcome.kind === 'complete' || outcome.kind === 'error' ? outcome.structured : null
  await recordDeepCrmSources(ctx, structured, approver.userId ?? input.requester.userId)
  switch (outcome.kind) {
    case 'complete':
      return answer(outcome.output, true)
    case 'error': {
      const lines = [outcome.output]
      if (!approved) lines.push(deepCrmRejectedLine(approver.name, continuation.note))
      else if (outcome.code === 'APPROVAL_REQUIRED') lines.push(DEEP_CRM_APPROVAL_CONSUMED)
      else if (outcome.code === 'POLICY_DENIED') lines.push(deepCrmPolicyDeniedSentence(approver.name))
      return answer(lines.join('\n'))
    }
    case 'input_required':
      // DeepCRM asked again (the arguments no longer match what was decided):
      // a new request, a new card, and the model told the old one did not apply.
      return requestDeepCrmDecision(ctx, {
        requester: input.requester,
        call: {
          registryEntryId: frozen.registryEntryId,
          descriptorFingerprint: frozen.descriptorFingerprint,
          tool: frozen.tool,
          exposedName: frozen.exposedName,
          args: frozen.args,
          toolCallId: continuation.toolCallId,
        },
        request: outcome.request,
        reissued: true,
      })
    case 'unsupported_input':
      return answer(deepCrmUnsupportedInputSentence(frozen.tool))
  }
}

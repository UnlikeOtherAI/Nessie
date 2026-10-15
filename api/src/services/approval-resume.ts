import { Prisma, type PrismaClient } from '@prisma/client'
import { drainPendingThreadMessagesBestEffort } from '@nessie/db'
import {
  APPROVAL_ACTIONS,
  ApprovalContextSchema,
  ApprovalResumeStateSchema,
  CommsEndpointSchema,
  type ApprovalResumeState,
  type RunExecuteJobPayload,
  type UoaSessionIdentity,
} from '@nessie/schemas'
import {
  createSystemAuthoredMessage,
  createSystemAuthoredReply,
  updateApprovalCardsStatus,
} from '@nessie/team-admin'
import { ResumeRollback, resumeSuspendedRun, type RunResumeFailure } from '@nessie/team-admin'

/**
 * The approval kinds that park a run on a checkpoint: a tool gate, and
 * DeepCRM's `input_required` answer. Expiry and a cancelled run close both
 * the same way.
 */
export const PARKED_RUN_APPROVAL_ACTIONS: readonly string[] = [
  APPROVAL_ACTIONS.toolInvoke,
  APPROVAL_ACTIONS.deepCrmToolContinue,
]

type ResumeFailure = RunResumeFailure

export type ResumeApprovalResult =
  | { kind: 'resumed'; runId: string; taskId: string }
  | { kind: ResumeFailure }

type ResumedApprovalRow = {
  continuationToken: string
  id: string
  resolutionNote: string | null
  status: string
}

/** How one approval kind continues its parked run: the proof it carries, and any call made before a model turn. */
type ApprovalContinuation = {
  actorContextExtra: Record<string, unknown>
  cardStatus: 'approved' | 'rejected'
  deepCrmContinuation?: RunExecuteJobPayload['deepCrmContinuation']
  preparedToolCalls?: RunExecuteJobPayload['preparedToolCalls']
}

/**
 * Create the one fresh run that may consume a parked run's checkpoint. The
 * suspended row is terminalized inside the same advisory-locked transaction
 * before the slot probe, so its own `waiting_approval` state cannot deadlock
 * its continuation.
 */
const resumeParkedApprovalRun = async (
  prisma: PrismaClient,
  approvalId: string,
  select: { action: string; statuses: Array<'approved' | 'rejected'> },
  continuationFor: (approval: ResumedApprovalRow, resumeState: ApprovalResumeState) => ApprovalContinuation,
): Promise<ResumeApprovalResult> => {
  try {
    return await prisma.$transaction(async (tx) => {
      const approval = await tx.approvalRequest.findFirst({
        where: { action: select.action, id: approvalId, status: { in: select.statuses } },
        select: {
          continuationToken: true,
          id: true,
          organizationId: true,
          resolutionNote: true,
          resolverId: true,
          resumeState: true,
          runId: true,
          status: true,
        },
      })
      if (!approval?.runId) throw new ResumeRollback('invalid_resume_state')
      const resumeState = ApprovalResumeStateSchema.safeParse(approval.resumeState)
      if (
        !resumeState.success
        || resumeState.data.actorContext.tenant.organizationId !== approval.organizationId
      ) {
        throw new ResumeRollback('invalid_resume_state')
      }

      // Tenancy: the parked run must belong to the approval's organisation.
      const scoped = await tx.run.findFirst({
        select: { threadId: true },
        where: {
          id: approval.runId,
          thread: { channel: { organizationId: approval.organizationId } },
        },
      })
      if (!scoped) throw new ResumeRollback('invalid_resume_state')

      const continuation = continuationFor(approval, resumeState.data)
      const resumed = await resumeSuspendedRun(tx, {
        actorContextExtra: continuation.actorContextExtra,
        ...(continuation.deepCrmContinuation ? { deepCrmContinuation: continuation.deepCrmContinuation } : {}),
        eventPayload: { fromApprovalId: approval.id },
        interactive: resumeState.data.interactive,
        organizationId: approval.organizationId,
        ...(continuation.preparedToolCalls ? { preparedToolCalls: continuation.preparedToolCalls } : {}),
        queueKeyPrefix: 'run:approval',
        resumeActorContext: resumeState.data.actorContext,
        // Who decided, who need not be whoever the parked run acted as.
        resumedByUserId: approval.resolverId,
        runId: approval.runId,
        suspendedStatus: 'waiting_approval',
        triggerMessageId: resumeState.data.messageId,
      })

      await updateApprovalCardsStatus(tx, {
        approvalId: approval.id,
        status: continuation.cardStatus,
      })

      return { kind: 'resumed' as const, runId: resumed.runId, taskId: resumed.taskId }
    })
  } catch (error) {
    if (error instanceof ResumeRollback) return { kind: error.reason }
    throw error
  }
}

/** An approved tool gate: the continuation carries the one-time proof that lets it re-issue the gated call. */
export const resumeRunFromApproval = (
  prisma: PrismaClient,
  approvalId: string,
): Promise<ResumeApprovalResult> =>
  resumeParkedApprovalRun(prisma, approvalId, {
    action: APPROVAL_ACTIONS.toolInvoke,
    statuses: ['approved'],
  }, (approval) => ({
    actorContextExtra: {
      approval: { approvalId: approval.id, approvalProof: approval.continuationToken },
    },
    cardStatus: 'approved',
  }))

/** The person who pressed a DeepCRM card, whose sign-in the continuation is signed with. */
export type DeepCrmApprovalPresser = {
  userId: string
  identity: UoaSessionIdentity | undefined
}

/**
 * A decided DeepCRM card, approved or rejected: both resume the parked run,
 * which re-issues the frozen call once, before any model turn, signed as the
 * presser (approvals.md → "The effect — resume as the presser"). A rejection
 * is sent too, so DeepCRM records it and the model learns it where it was
 * working.
 */
export const resumeDeepCrmRunFromApproval = (
  prisma: PrismaClient,
  approvalId: string,
  presser: DeepCrmApprovalPresser,
): Promise<ResumeApprovalResult> =>
  resumeParkedApprovalRun(prisma, approvalId, {
    action: APPROVAL_ACTIONS.deepCrmToolContinue,
    statuses: ['approved', 'rejected'],
  }, (approval, resumeState) => {
    const frozen = resumeState.deepCrm
    if (!frozen || !presser.identity) throw new ResumeRollback('invalid_resume_state')
    const decision = approval.status === 'approved' ? 'approved' : 'rejected'
    const note = approval.resolutionNote?.trim().slice(0, 2000)
    return {
      actorContextExtra: {
        approval: {
          approvalId: approval.id,
          approvalProof: approval.continuationToken,
          approverId: presser.userId,
          approverIdentity: presser.identity,
        },
      },
      cardStatus: decision,
      deepCrmContinuation: { approvalId: approval.id, decision, ...(note ? { note } : {}) },
      preparedToolCalls: [{
        toolCallId: `approval:${approval.id}`,
        toolName: frozen.exposedName,
        arguments: frozen.args,
      }],
    }
  })

type TerminalApprovalOutcome = 'rejected' | 'expired'

/**
 * The thread whose pending messages must be drained once the terminalising
 * transaction commits. The drain enqueues work, so it deliberately runs after
 * the commit rather than inside it — a rolled-back transaction must not leave
 * a job pointing at a run it never closed.
 */
export type TerminalizedApprovalRun = {
  agentId: string
  principalUserId: string | null
  threadId: string
}

/** How long each DeepCRM elicitation stays answerable, as its card says (inside DeepCRM's own TTLs). */
const DEEP_CRM_DECISION_WINDOWS = { approval: '23 hours', confirm: '14 minutes' } as const

/** The line the parked run's conversation reads when nobody resumed it. */
const terminalNotice = (
  approval: { action: string; context: unknown; toolName: string },
  outcome: TerminalApprovalOutcome,
  reason?: 'team_off',
): string => {
  if (approval.toolName === 'email_send') return 'The email review expired. No message was sent.'
  if (approval.action === APPROVAL_ACTIONS.deepCrmToolContinue) {
    const card = ApprovalContextSchema.safeParse(approval.context)
    const deepCrm = card.success ? card.data.deepCrm : undefined
    if (reason === 'team_off') {
      return `DeepCRM was turned off for ${deepCrm?.teamName ?? 'this team'} before anyone decided.`
    }
    return `Nobody decided within ${DEEP_CRM_DECISION_WINDOWS[deepCrm?.kind ?? 'approval']} on `
      + `${approval.toolName}; ask again if it still matters.`
  }
  return outcome === 'rejected'
    ? `Approval was declined for ${approval.toolName}. Reply to continue without that action.`
    : `Approval expired for ${approval.toolName}. Reply to try again.`
}

/**
 * Close a waiting approval without consuming its checkpoint, leaving a plain
 * reply able to resume it.
 *
 * Takes a transaction client rather than opening its own so a caller that
 * already claimed the approval row can do both in one transaction: a crash
 * between a `pending → expired` claim and this terminalisation used to strand
 * the run in `waiting_approval` forever (audit 1.5). Returns null when the
 * conditional `waiting_approval` update matched no row — another writer
 * terminalised it first, and this caller must write nothing.
 */
export const terminalizeWaitingApprovalRunInTransaction = async (
  tx: Prisma.TransactionClient,
  approvalId: string,
  outcome: TerminalApprovalOutcome,
  reason?: 'team_off',
): Promise<TerminalizedApprovalRun | null> => {
  const approval = await tx.approvalRequest.findFirst({
    where: { action: { in: [...PARKED_RUN_APPROVAL_ACTIONS] }, id: approvalId },
    select: {
      action: true, agentId: true, context: true, id: true, organizationId: true, runId: true, toolName: true,
    },
  })
  if (!approval?.runId || !approval.toolName) return null
  const run = await tx.run.findFirst({
    where: { id: approval.runId, thread: { channel: { organizationId: approval.organizationId } } },
    select: { agentId: true, principalUserId: true, replyRootMessageId: true, threadId: true },
  })
  if (!run) return null
  const status = outcome === 'rejected' ? 'completed' : 'failed'
  const taskStatus = outcome === 'rejected' ? 'done' : 'failed'
  const changed = await tx.run.updateMany({
    where: { id: approval.runId, status: 'waiting_approval' },
    data: { finishedAt: new Date(), status },
  })
  if (changed.count !== 1) return null
  await updateApprovalCardsStatus(tx, {
    approvalId: approval.id,
    status: outcome,
  })

  // Cancel closes the existing frozen mail card; it does not add an acknowledgement.
  const context = ApprovalContextSchema.safeParse(approval.context)
  const endpoint = CommsEndpointSchema.shape.id.safeParse(context.success ? context.data['commsEndpointId'] : null)
  const mail = ['email_send', 'gmail_draft_send', 'mailbox_send'].includes(approval.toolName)
    || (approval.toolName === 'clients_reply' && endpoint.success && await tx.commsEndpoint.count({
      where: { id: endpoint.data, organizationId: approval.organizationId, provider: 'email' } }) > 0)
  if (!mail || outcome !== 'rejected') {
    const content = terminalNotice({ ...approval, toolName: approval.toolName }, outcome, reason)
    // Follower decision: nobody new. The notice answers a gate the run's own
    // participants are already waiting on, and the server is not a participant
    // — adding a follow here would put the agent's housekeeping in an inbox
    // nobody asked for.
    const noticeInput = {
      agentId: run.agentId,
      content,
      followedByUserIds: [],
      metadata: {
        approvalGate: {
          approvalId: approval.id,
          runId: approval.runId,
          status: outcome,
          toolName: approval.toolName,
          ...(approval.toolName === 'email_send' ? { notice: {
            version: 1, key: 'email_review_closed', partial: false, outcome,
          } } : {}),
        },
      } as Prisma.InputJsonValue,
      onBehalfOfUserId: run.principalUserId,
      role: 'assistant' as const,
      threadId: run.threadId,
    }
    const message = run.replyRootMessageId
      ? (await createSystemAuthoredReply(tx, {
        ...noticeInput,
        authorId: run.agentId,
        rootMessageId: run.replyRootMessageId,
      })).message
      : await createSystemAuthoredMessage(tx, noticeInput)
    const basis = await tx.runBasisScope.findMany({
      where: { runId: approval.runId },
      select: { scopeId: true, scopeType: true },
    })
    if (basis.length > 0) {
      await tx.messageBasisScope.createMany({
        data: basis.map((scope) => ({
          messageId: message.id,
          organizationId: approval.organizationId,
          scopeId: scope.scopeId,
          scopeType: scope.scopeType,
        })),
        skipDuplicates: true,
      })
    }
  }
  await tx.task.updateMany({ where: { runId: approval.runId }, data: { status: taskStatus } })
  const task = await tx.task.findFirst({ where: { runId: approval.runId }, select: { id: true } })
  if (task) {
    await tx.taskEvent.create({
      data: {
        eventType: outcome === 'rejected' ? 'run.approval_rejected' : 'run.approval_expired',
        payload: { approvalId: approval.id, runId: approval.runId, toolName: approval.toolName },
        taskId: task.id,
      },
    })
  }
  // Only an in-house agent is ever parked here: a suspended run is what put it
  // in `waiting_approval`, and a paired credential has no run to suspend.
  if (approval.agentId) {
    await tx.agent.updateMany({
      where: { id: approval.agentId, status: 'waiting_approval' },
      data: { status: 'idle' },
    })
  }
  return { agentId: run.agentId, principalUserId: run.principalUserId, threadId: run.threadId }
}

/**
 * Terminalise a waiting approval in its own transaction, then drain. Callers
 * that already hold a transaction use
 * `terminalizeWaitingApprovalRunInTransaction` plus `drainTerminalizedRun`.
 */
const terminalizeWaitingApprovalRun = async (
  prisma: PrismaClient,
  approvalId: string,
  outcome: TerminalApprovalOutcome,
): Promise<boolean> => {
  const result = await prisma.$transaction((tx) =>
    terminalizeWaitingApprovalRunInTransaction(tx, approvalId, outcome))
  if (!result) return false
  await drainTerminalizedRun(prisma, result)
  return true
}

/**
 * The status transition occurred outside a worker, so proactively schedule the
 * existing durable pending-message drain rather than leaving it to its sweep.
 * Runs after the terminalising transaction commits, never inside it.
 */
export const drainTerminalizedRun = async (
  prisma: PrismaClient,
  run: TerminalizedApprovalRun,
): Promise<void> => {
  await drainPendingThreadMessagesBestEffort(prisma, {
    agentId: run.agentId,
    ...(run.principalUserId ? { principalUserId: run.principalUserId } : {}),
    threadId: run.threadId,
  })
}

export const terminalizeRejectedToolApproval = async (
  prisma: PrismaClient,
  approvalId: string,
): Promise<boolean> => terminalizeWaitingApprovalRun(prisma, approvalId, 'rejected')

export const terminalizeExpiredToolApproval = async (
  prisma: PrismaClient,
  approvalId: string,
): Promise<boolean> => terminalizeWaitingApprovalRun(prisma, approvalId, 'expired')

/** A cancelled suspended run must not leave an actionable approval behind. */
export const expirePendingToolApprovalsForRun = async (
  prisma: PrismaClient,
  runId: string,
): Promise<void> => {
  const approvals = await prisma.approvalRequest.findMany({
    where: { action: { in: [...PARKED_RUN_APPROVAL_ACTIONS] }, runId, status: 'pending' },
    select: { agentId: true, id: true, organizationId: true, toolName: true },
  })
  if (approvals.length === 0) return
  const run = await prisma.run.findUnique({
    where: { id: runId },
    select: { agentId: true, principalUserId: true, replyRootMessageId: true, threadId: true },
  })
  if (!run) return
  const expired = await prisma.$transaction(async (tx) => {
    const basis = await tx.runBasisScope.findMany({
      where: { runId },
      select: { scopeId: true, scopeType: true },
    })
    const claimed: string[] = []
    for (const approval of approvals) {
      const update = await tx.approvalRequest.updateMany({
        where: { id: approval.id, status: 'pending' },
        data: { status: 'expired' },
      })
      if (update.count !== 1) continue
      claimed.push(approval.id)
      await updateApprovalCardsStatus(tx, {
        approvalId: approval.id,
        status: 'cancelled',
      })
      // Same follower decision as the rejected/expired notice above: the run's
      // participants already follow, and the server adds nobody.
      const cancelledInput = {
        agentId: run.agentId,
        content: `The run was cancelled before ${approval.toolName ?? 'this tool'} could be approved.`,
        followedByUserIds: [],
        metadata: {
          approvalGate: {
            approvalId: approval.id,
            runId,
            status: 'cancelled',
            toolName: approval.toolName,
          },
        } as Prisma.InputJsonValue,
        onBehalfOfUserId: run.principalUserId,
        role: 'assistant' as const,
        threadId: run.threadId,
      }
      const message = run.replyRootMessageId
        ? (await createSystemAuthoredReply(tx, {
          ...cancelledInput,
          authorId: run.agentId,
          rootMessageId: run.replyRootMessageId,
        })).message
        : await createSystemAuthoredMessage(tx, cancelledInput)
      if (basis.length > 0) {
        await tx.messageBasisScope.createMany({
          data: basis.map((scope) => ({
            messageId: message.id,
            organizationId: approval.organizationId,
            scopeId: scope.scopeId,
            scopeType: scope.scopeType,
          })),
          skipDuplicates: true,
        })
      }
      if (approval.agentId) {
        await tx.agent.updateMany({
          where: { id: approval.agentId, status: 'waiting_approval' },
          data: { status: 'idle' },
        })
      }
    }
    return claimed
  })
  if (expired.length > 0) {
    await drainPendingThreadMessagesBestEffort(prisma, {
      agentId: run.agentId,
      ...(run.principalUserId ? { principalUserId: run.principalUserId } : {}),
      threadId: run.threadId,
    })
  }
}

/**
 * The team's DeepCRM was turned off (its CRM moved to HubSpot): every pending
 * DeepCRM card of the team is closed as expired with the note `team_off`, and
 * its parked run ends with the sentence that says why. Runs in the caller's
 * transaction; the caller drains the returned threads after it commits.
 */
export const expirePendingDeepCrmApprovalsForTeam = async (
  tx: Prisma.TransactionClient,
  scope: { organizationId: string; teamId: string },
): Promise<TerminalizedApprovalRun[]> => {
  const pending = await tx.approvalRequest.findMany({
    where: {
      organizationId: scope.organizationId,
      action: APPROVAL_ACTIONS.deepCrmToolContinue,
      status: 'pending',
      context: { path: ['deepCrm', 'teamId'], equals: scope.teamId },
    },
    select: { id: true },
  })
  const drains: TerminalizedApprovalRun[] = []
  for (const approval of pending) {
    const claimed = await tx.approvalRequest.updateMany({
      where: { id: approval.id, status: 'pending' },
      data: { status: 'expired', resolutionNote: 'team_off', resolvedAt: new Date() },
    })
    if (claimed.count !== 1) continue
    const drain = await terminalizeWaitingApprovalRunInTransaction(tx, approval.id, 'expired', 'team_off')
    if (drain) drains.push(drain)
  }
  return drains
}

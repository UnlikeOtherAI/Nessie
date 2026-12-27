import { retireReturnCheckpoints } from '../delegation/return-checkpoint.js'
import { returnDisposition, postUnavailableReturn, type ReturnNotice } from '../delegation/conversation-return.js'
import { enqueueReturnPush } from './reply-push.js'
import { hasInvestigation, investigationReceipts, revalidateInvestigation } from './investigation-receipts.js'
import { citeInvestigatedEvidence } from './investigation-citation.js'
import { publishClientsQuestionDelivery } from '../../control/clients-question-delivery.js'
import { Prisma } from '@prisma/client'
import { admitMessageEmbeddingSourceInTransaction, claimMessageEmbeddingInTransaction,
  enqueueQueueJob } from '@nessie/db'
import {
  RUN_COMPLETION_FOLLOWUP_TOPIC, RUN_AUTO_CONTINUATION_TOPIC,
  hasPersonalAgentTodoScope,
  type RunCompletionFollowupJobPayload,
  type RunExecuteJobPayload,
} from '@nessie/schemas'
import { requiresDirectKnowledgeAccess, type InvocationRecord } from '@nessie/runtime'
import { agentTodoInventoryWhere, ConnectedMailPresentationError } from '@nessie/team-admin'
import { announceFirstVisibleMessage } from '@nessie/team-admin/agent-source-conversation'

import { persistInvocationLedgerEvents } from '../inference.js'
import { ensureProgressCards } from './ticket-progress.js'
import { createAgentMessage } from './agent-message.js'
import { armTicketWorkCheckBack, recordTicketWorkRunSpend } from './ticket-work-setup.js'
import { buildCancelStopNotice, finalizeCancelledRun } from './cancel-stop.js'
import { autoContinuationPayload } from './continuation.js'
import { commitSuccessfulRun, ReturnStopRequested } from './completion-commit.js'
import { authorizeContextSources, currentContextSourceReceipt } from './context-source-authority.js'
import { authorizeExactSpacePublication } from './exact-space-publication.js'
import { resolveEffectiveUserId } from '../pa-tools/access.js'
import { applyRunReplyBookkeeping } from './lifecycle.js'
import { noteSubscriptionSuccess } from './subscription-health.js'
import { noteModelWorks } from './model-health.js'
import type { ExecutionDependencies, RunContext, RunPlanContext } from './types.js'
import type { RetrievedMemory } from './conversation-types.js'
import { foldWatchStatus } from './watch-status.js'
import { DONE_REACTION } from './one-on-one-plan.js'
import { setAgentReaction } from './working-marker.js'
import { recordDelegationCompletion } from '../delegation/completion.js'
import { resolveRunAgentTodoScope } from './delegated-run-scopes.js'

export const completeRunExecution = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  planContext: RunPlanContext,
  input: {
    stopStats?: import('./budget-stop.js').BudgetStopStats
    invocations: InvocationRecord[]
    iterations: number
    memories: RetrievedMemory[]
    messageMetadata?: Record<string, unknown>
    returnHandover?: { kind: 'paused' } | { kind: 'auto'; checkpointId: string }
    notificationSummary?: string
    responseText: string
    rollingWatch?: { triggerId: string }
    reactionWasTheAnswer?: boolean
    /** One-on-one work finished with nothing worth reading: mark the message done. */
    markedDone?: boolean
    /** Configured background work answered with a bare mark: nothing to report. */
    concludedQuietly?: boolean
    progress?: string[]
    mailOutcome?: import("./mail-automation-outcome.js").MailAutomationOutcome
    toolCallsUsed: number
  },
): Promise<void | 'cancelled'> => {
  await persistInvocationLedgerEvents(deps.prisma, {
    actorContext: payload.actorContext,
    agentId: context.agent.id,
    runId: context.run.id,
    invocations: input.invocations,
  })
  await recordTicketWorkRunSpend(deps.prisma, { actorContext: payload.actorContext, runId: context.run.id })
  await armTicketWorkCheckBack(deps.prisma, { actorContext: payload.actorContext, runId: context.run.id })

  // A successful run on a personal subscription clears any transient health
  // problem and records that the credential was actually used.
  await noteSubscriptionSuccess(deps, context)
  await noteModelWorks(deps, context)

  const doorway = input.mailOutcome === 'notify' ? context.deferredMailDoorway : undefined
  // A delayed notification gets a fresh receipt, even if the run outlived the original one.
  const access = await doorway?.prepare().catch((error: unknown) => {
    if (error instanceof ConnectedMailPresentationError && !error.retryable) return null
    throw error
  })
  await revalidateInvestigation(deps, payload, context)
  if (context.authorizePresencePost || context.conversationReturn) await context.assertHumanAuthority?.()
  // A stream can finish after the member's space grant or the admitted version changed.
  const exactSource = context.consumedSources.list().some(requiresDirectKnowledgeAccess)
    ? currentContextSourceReceipt(context) : null
  let publicationRole: string | null = null
  if (exactSource) {
    await authorizeContextSources(deps, payload, context, [exactSource], role => { publicationRole = role })
  }
  const responseText = citeInvestigatedEvidence(input.responseText, context.investigationCitations)
  const completedAt = new Date()
  let announce: ReturnNotice | undefined
  const stopped = await commitSuccessfulRun(
    deps.prisma,
    {
      agentId: context.agent.id,
      completedAt,
      runId: context.run.id,
      taskId: context.task.id, returnRootId: context.conversationReturn?.target.rootRunId,
    },
    async (tx) => {
      await context.authorizePresencePost?.(tx)
      if (exactSource) await authorizeExactSpacePublication(tx, exactSource, {
        organizationId: context.channel.organizationId,
        teamId: context.channel.owningTeamId ?? context.channel.teamId,
        userId: resolveEffectiveUserId({ actorContext: payload.actorContext }),
        organizationRole: publicationRole,
      })
      // A supervised member's run: its judgement is recorded with its answer.
      if (context.supervision) await context.supervision.record(tx)
      if (input.mailOutcome) await tx.taskEvent.create({ data: {
        taskId: context.task.id, eventType: 'run.mail_outcome',
        payload: { outcome: input.mailOutcome, runId: context.run.id },
      } })
      let delivery: RunCompletionFollowupJobPayload['delivery']
      let deliverMail = true
      if (doorway) {
        deliverMail = Boolean(access)
        try { await access?.authorizePost(tx) } catch (error) {
          if (!(error instanceof ConnectedMailPresentationError) || error.retryable) throw error
          deliverMail = false
        }
      }
      const returning = context.conversationReturn
      const disposition = returning ? await returnDisposition(tx, returning, {
        basis: context.consumedSources.list(), privateSources: context.consumedSources.privateConversationSources(),
      }, { sourceActor: payload.actorContext }) : 'answer'
      const withheld = disposition !== 'answer'
      if (returning && disposition === 'unavailable') announce = await postUnavailableReturn(tx, returning.target)
      const handover = returning && input.returnHandover
      if (!deliverMail || withheld) {
        if (returning) await retireReturnCheckpoints(tx, returning.target.rootRunId)
        delivery = { kind: 'silent' }
      }
      // Outstanding children own the checkpoint. A second budget successor
      // could consume it before fan-in and answer without their results.
      else if (await recordDelegationCompletion(tx, context, responseText)) delivery = { kind: 'silent' }
      else if (handover?.kind === 'auto') {
        await enqueueQueueJob(tx, {
          topic: RUN_AUTO_CONTINUATION_TOPIC, idempotencyKey: `run:continue:return:${context.run.id}`,
          payload: autoContinuationPayload(payload, context, handover.checkpointId),
        })
        delivery = { kind: 'silent' }
      } else if (returning && (input.concludedQuietly || input.reactionWasTheAnswer
        || input.markedDone || !responseText.trim())) {
        await retireReturnCheckpoints(tx, returning.target.rootRunId)
        announce = await postUnavailableReturn(tx, returning.target, 'interrupted')
        delivery = { kind: 'silent' }
      } else if (input.concludedQuietly) {
        delivery = { kind: 'silent' }
      } else if (input.reactionWasTheAnswer) {
        delivery = { kind: 'reaction', sourceMessageId: payload.messageId }
      } else if (input.markedDone) {
        // The request is done and needs no written reply: the person's message
        // is marked the way the agent's own reaction would mark it, in the same
        // commit as the run's success.
        await setAgentReaction(tx, {
          agentId: context.agent.id,
          emoji: DONE_REACTION,
          messageId: payload.messageId,
          ...(context.run.principalUserId ? { onBehalfOfUserId: context.run.principalUserId } : {}),
        })
        delivery = { emoji: DONE_REACTION, kind: 'reaction', sourceMessageId: payload.messageId }
      } else if (input.rollingWatch) {
        const fold = await foldWatchStatus(tx, context, {
          agentId: context.agent.id,
          content: responseText,
          lastRunId: context.run.id,
          now: completedAt,
          threadId: context.run.threadId,
          triggerId: input.rollingWatch.triggerId,
        })
        delivery = {
          content: responseText,
          editedAt: fold.editedAt.toISOString(),
          kind: 'watch',
          messageId: fold.messageId,
          restricted: hasInvestigation(context) || fold.restricted,
        }
      } else if (input.concludedQuietly || responseText.trim().length === 0) {
        // Nothing was said, so nothing is posted. An agent that answers with a
        // card has already put its whole turn in the conversation, and an empty
        // bubble behind it is the second message this exists to remove. The
        // test is emptiness and nothing else — a bare "👍" is a real message
        // and is only ever suppressed by the reaction branch above, which knows
        // the run actually reacted — except for configured background work, which
        // is told to answer with a bare mark when it has nothing to report
        // (`concludesQuietly`).
        delivery = { kind: 'silent' }
      } else {
        const delegatedOwnerId =
          context.agent.agentKind === 'personal_assistant'
          && context.channel.systemChannelType !== 'personal_assistant'
            ? payload.actorContext.actionContext.effectiveUserId
              ?? (payload.actorContext.actor.actorType === 'user'
                ? payload.actorContext.actor.actorId
                : null)
            : null
        const rootMessageId = delegatedOwnerId ? undefined : context.replyRootMessageId
        const todoScope = resolveRunAgentTodoScope(context, payload.actorContext)
        const todoWhere = todoScope ? {
            ...agentTodoInventoryWhere({ ...todoScope,
              includeSharedWithPrivate: Boolean(todoScope.principalUserId
                && !hasPersonalAgentTodoScope(context.agent)) }),
            agentId: context.agent.id,
            organizationId: context.channel.organizationId,
            activeRunId: context.run.id,
            activeRun: { is: { status: { notIn: ['completed', 'failed', 'cancelled'] } } },
          } satisfies Prisma.AgentTodoWhereInput : null
        const todoOrder: Prisma.AgentTodoOrderByWithRelationInput[] = [{ updatedAt: 'desc' }, { id: 'asc' }]
        // Finished instances keep their run link until terminal cleanup. The
        // next checklist's live work must win over those older reply cards.
        const activeTodo = todoWhere ? await tx.agentTodo.findFirst({
          select: { id: true }, orderBy: todoOrder,
          where: { ...todoWhere, status: { in: ['open', 'running'] } },
        }) ?? await tx.agentTodo.findFirst({
          select: { id: true },
          orderBy: [{ completedAt: { sort: 'desc', nulls: 'last' } }, ...todoOrder],
          where: { ...todoWhere, status: { notIn: ['open', 'running'] } },
        }) : null
        // Jev placed this answer in the main chat with a link back to the
        // earlier message it is about; the admin draws that link.
        const earlier = context.oneOnOnePlan?.earlier
        const extraMetadata = {
          ...(input.messageMetadata ?? {}),
          ...(!delegatedOwnerId && context.replyStartedAt
            ? { replyStartedAt: context.replyStartedAt, postedByRunId: context.run.id } : {}),
          ...(!delegatedOwnerId && input.notificationSummary ? { notificationSummary: input.notificationSummary } : {}),
          ...(doorway ? { mailSurfaceDoorway: doorway.pointer } : {}),
          ...(activeTodo ? { todoRef: { todoId: activeTodo.id } } : {}),
          ...(earlier?.reference === 'link' ? { messageRef: { messageId: earlier.messageId } } : {}),
        }
        const clientMessageId = `run-reply:${context.run.id}`
        const assistantMessage = await createAgentMessage(tx, context, delegatedOwnerId
          ? {
              clientMessageId,
              content: responseText,
              metadata: {
                ...extraMetadata,
                delegatedByAgentId: context.agent.id,
                delegatedFromRunId: context.run.id,
              } as Prisma.InputJsonValue,
              role: 'user',
              threadId: context.run.threadId,
              userId: delegatedOwnerId,
            }
          : {
              ...(returning ? { id: handover ? context.run.id : returning.target.rootRunId } : { clientMessageId }),
              agentId: context.agent.id,
              content: responseText,
              role: 'assistant',
              threadId: context.run.threadId,
              ...(Object.keys(extraMetadata).length > 0
                ? { metadata: extraMetadata as Prisma.InputJsonValue }
                : {}),
              ...(rootMessageId ? { rootMessageId } : {}),
            })
        if (returning && !handover) {
          await retireReturnCheckpoints(tx, returning.target.rootRunId)
          await enqueueReturnPush(tx, returning.target, assistantMessage,
            context.channel.visibility !== 'public' || hasInvestigation(context) || assistantMessage.basis.length > 0
              || context.consumedSources.privateConversationSources().length > 0
              || context.consumedSources.list().some(item =>
                item.scopeType !== 'channel' || item.scopeId !== context.channel.id))
        }
        // The reply is indexed as the person it answered, while this run still
        // holds their session identity; the embed job that follows has none.
        const requesterId = payload.actorContext.actionContext.effectiveUserId
          ?? (payload.actorContext.actor.actorType === 'user'
            ? payload.actorContext.actor.actorId
            : null)
        const requesterIdentity = payload.actorContext.actionContext.uoaIdentity
        await admitMessageEmbeddingSourceInTransaction(tx, { id: assistantMessage.id,
          organizationId: context.channel.organizationId })
        if (requesterId && requesterIdentity && context.run.personalInferenceSnapshot == null) {
          await claimMessageEmbeddingInTransaction(tx, {
            content: assistantMessage.content,
            embeddingModel: deps.modelClient.embeddingModel,
            id: assistantMessage.id,
            organizationId: context.channel.organizationId,
            origin: { userId: requesterId, uoaIdentity: requesterIdentity },
          })
        }
        const reply = rootMessageId
          ? await applyRunReplyBookkeeping(tx, context, assistantMessage.createdAt)
          : undefined

        delivery = {
          authoredByOwner: delegatedOwnerId !== null,
          ...(Object.keys(extraMetadata).length > 0 ? { metadata: { ...extraMetadata,
            ...(delegatedOwnerId
              ? { delegatedByAgentId: context.agent.id, delegatedFromRunId: context.run.id } : {}),
          } } : {}),
          content: assistantMessage.content,
          createdAt: assistantMessage.createdAt.toISOString(),
          kind: 'message',
          messageId: assistantMessage.id,
          restricted: hasInvestigation(context) || assistantMessage.basis.length > 0,
          role: delegatedOwnerId ? 'user' : 'assistant',
          ...(reply
            ? {
                reply: {
                  lastReplyAt: reply.meta.lastReplyAt?.toISOString() ?? null,
                  replyCount: reply.meta.replyCount,
                  replyParticipantIds: reply.meta.replyParticipantIds,
                  rootMessageId: reply.rootMessageId,
                },
              }
            : {}),
        }
      }

      if (input.progress && !withheld && deliverMail) await ensureProgressCards(tx, context, input.progress)
      const followup = {
        completedAt: completedAt.toISOString(),
        delivery,
        investigationReceipts: investigationReceipts(context.investigationCitations),
        iterations: input.iterations,
        planId: planContext.planId,
        responseText: withheld ? '' : responseText,
        rootStepId: planContext.rootStepId,
        source: payload,
        toolCallsUsed: input.toolCallsUsed,
      } satisfies RunCompletionFollowupJobPayload
      await enqueueQueueJob(tx, {
        idempotencyKey: `run-completion-followup:${context.run.id}`,
        maxAttempts: 10,
        payload: followup,
        topic: RUN_COMPLETION_FOLLOWUP_TOPIC,
      })
    },
  ).catch(async error => {
    if (!(error instanceof ReturnStopRequested)) throw error
    await finalizeCancelledRun(deps, payload, context, planContext, {
      ...(input.stopStats ? { stats: input.stopStats } : {}),
      invocations: [], responseText: '', hadPartialText: false, notice: buildCancelStopNotice(false),
    })
    return 'cancelled' as const
  })
  if (stopped) return stopped
  await announce?.(deps.realtimeTransport)
  // Work nobody waits on (a trigger, a routine) may be the first thing said in a bound or report conversation of an
  // agent DM, which lists it from then on. A person's own turn is in a conversation already listed.
  if (payload.interactive !== true) {
    await announceFirstVisibleMessage(deps.prisma, deps.realtimeTransport,
      { threadId: context.run.threadId, since: context.run.createdAt })
  }
  if (context.commsConversationId) await publishClientsQuestionDelivery(
    deps.prisma, deps.realtimeTransport, context.run.id)
    .catch(() => console.warn('[worker] question delivery notice could not be published'))
}

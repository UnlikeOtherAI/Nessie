import { Prisma, type PrismaClient } from '@prisma/client'
import { admitConversationMessage, conversationDeliveryWhere, drainPendingThreadMessages, lockThreadRunSlot } from '@nessie/db'
import { consumeActorHumanAuthority, createUoaHumanAdmission, prepareActorHumanAuthority,
  type HumanAuthorityAdmission } from '@nessie/runtime'
import { AgentCardMessageMetadataSchema, AgentCardResponseMetadataSchema, AgentCardSpecSchema,
  AuthorizedActionContextSchema, OrchestrateDecideJobPayloadSchema } from '@nessie/schemas'
import { buildViewerThreadWhere, ResumeRollback } from '@nessie/team-admin'
import { z } from 'zod'

// This identifies a historical storage format. Its URLs and narrative never enter the new job.
const legacyLinks = z.array(z.object({ url: z.string(), title: z.string().optional() }).strict())
export const isLegacyLinkArray = (value: unknown): boolean => legacyLinks.safeParse(value).success

type Answer = {
  id: string; runId: string; checkpointId: string; agentId: string; channelId: string; threadId: string
  organizationId: string; userId: string; responseMessageId: string
}

const respondent = (value: unknown, answer: Answer) => {
  const actor = AuthorizedActionContextSchema.safeParse(value).data
  if (actor?.actor.actorType !== 'user' || actor.actor.actorId !== answer.userId
    || actor.tenant.organizationId !== answer.organizationId || !actor.tenant.teamId
    || (actor.actionContext.effectiveUserId && actor.actionContext.effectiveUserId !== answer.userId)
    || actor.actionContext.purpose || actor.actionContext.agentCredentialId || actor.approval) return null
  return actor
}

/** Deliver the already-authorized ordinary response to its own room. The old checkpoint has no verifiable
 * receipt envelope. Never pass its note, working context, execution lineage, or budget to the new run.
 */
export const recoverLegacyCardAnswer = async (
  prisma: PrismaClient, answer: Answer, admission?: HumanAuthorityAdmission,
) => {
  const { agentId, channelId, threadId, organizationId, userId, responseMessageId, runId } = answer
  const pendingWhere = {
    agentId, principalUserId: null, threadId, channelId, messageId: responseMessageId, interactive: true,
    promptOverride: null, OR: [
      { triggerId: null, triggerDeliveryId: null },
      { triggerDelivery: { is: conversationDeliveryWhere } },
    ], todoTemplateId: null, mailboxMessageId: null,
    creditBudgetIntent: { equals: Prisma.DbNull }, creditBudgetAuthorizerContext: { equals: Prisma.DbNull },
  }
  const [pending] = await prisma.runThreadPendingMessage.findMany({
    where: pendingWhere, select: { actorContext: true, seq: true }, take: 1,
  })
  const actor = respondent(pending?.actorContext, answer)
  const teamId = actor?.tenant.teamId
  if (!pending || !actor || !teamId) return
  const authority = admission ?? createUoaHumanAdmission(prisma)
  const prepared = await prepareActorHumanAuthority(authority, actor, { fresh: true })
  const reader = prepared.actorContext
  if (!reader) return

  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM agent_cards WHERE id = ${answer.id}::uuid FOR UPDATE`
    await lockThreadRunSlot(tx, { agentId, threadId })
    const live = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM agents WHERE id = ${agentId}::uuid AND deleted_at IS NULL FOR KEY SHARE SKIP LOCKED`
    if (!live.length) return
    const [checkpoint] = await tx.$queryRaw<{ sources: unknown }[]>`
      SELECT sources FROM run_checkpoints WHERE id = ${answer.checkpointId}::uuid AND run_id = ${runId}::uuid
        AND reason = 'card_response' AND consumed_by_run_id IS NULL FOR UPDATE`
    if (!checkpoint || !isLegacyLinkArray(checkpoint.sources)) return
    // Only a simple card in this respondent's current one-to-one conversation. Richer scopes,
    // other authors' disclosure, automation, and privileged card actions require their own authority.
    const readableMessage = { threadId, deletedAt: null, basisScopes: { none: {} },
      OR: [{ onBehalfOfUserId: null }, { onBehalfOfUserId: userId }],
      disclosureSources: { none: { OR: [{ sourceAuthorUserId: null }, { sourceAuthorUserId: { not: userId } },
        { sourceChannelId: { not: channelId } }, { organizationId: { not: organizationId } }] } } }
    const absent = { equals: Prisma.DbNull }
    const card = await tx.agentCard.findFirst({ where: {
      id: answer.id, agentId, runId, channelId, threadId, organizationId, status: 'resolved',
      waitRunId: null, resumedByRunId: null, responseMessageId, resolvedByUserId: userId,
      agent: { deletedAt: null }, outcomeJobSetupRevisions: { none: {} },
      preparedActions: absent, preparedExecution: absent, browserLogin: absent, mailCompose: absent,
      modelReplacement: absent, portraitRequest: absent, secretOutcomes: absent, clientsQuestionCard: false,
      executorAccessChangeId: null, executorWorkspacePromotionId: null, secretFill: null,
      channel: { type: 'dm', visibility: 'private', archivedAt: null, dashboardId: null,
        OR: [{ systemChannelType: null }, { systemChannelType: 'personal_assistant' }],
        members: { some: { userId }, every: { userId } }, agentBindings: { some: { agentId }, every: { agentId } } },
      thread: { ...buildViewerThreadWhere(userId, organizationId, teamId), channelId, emailConversation: null },
      message: { ...readableMessage, role: 'assistant', agentId, rootMessageId: null },
      responseMessage: { ...readableMessage, role: 'user', userId, agentId: null, editedAt: null },
      run: { status: 'waiting_input', threadId, agentId, cancelRequestedAt: null, pauseRequestedAt: null,
        authorityCapturePending: false, principalUserId: null, promptOverride: null, replyRootMessageId: null,
        goalOwnerId: null, goalOwnerKind: null, OR: [{ goalBudgetRootRunId: null }, { goalBudgetRootRunId: runId }],
        ticketWorkId: null, AND: [{ OR: [
          { triggerId: null }, { triggerDelivery: { is: conversationDeliveryWhere } },
        ] }], outcomeJobId: null, restartOfRunId: null, continuationOfRunId: null,
        delegationRootRunId: null, delegationInvocationId: null, triggerMessage: { ...readableMessage, role: 'user', userId } },
    }, select: { messageId: true, spec: true, resolvedActionKey: true, respondentUserIds: true,
      message: { select: { metadata: true } },
      responseMessage: { select: { rootMessageId: true, metadata: true, content: true } },
      run: { select: { authorizationOrigin: true } } },
    })
    if (!card || !card.responseMessage || card.responseMessage.rootMessageId !== card.messageId
      || respondent(card.run.authorizationOrigin, answer)?.tenant.teamId !== teamId
      || (card.respondentUserIds.length && !card.respondentUserIds.includes(userId))) return
    const spec = AgentCardSpecSchema.safeParse(card.spec).data
    const press = AgentCardResponseMetadataSchema.safeParse(card.responseMessage.metadata).data?.agentCardResponse
    if (AgentCardMessageMetadataSchema.safeParse(card.message.metadata).data?.agentCard.cardId !== answer.id
      || !press || press.cardId !== answer.id || press.actionKey !== card.resolvedActionKey
      || !spec?.actions.some(action => action.key === press.actionKey && !action.href && action.submits)
      || !spec.blocks.every(block => ['choice', 'input', 'text'].includes(block.type))) return

    const ordinary = await tx.queueJob.findUnique({ where: { idempotencyKey: 'orchestrate:card:' + answer.id },
      select: { topic: true, status: true, payload: true } })
    const decision = OrchestrateDecideJobPayloadSchema.safeParse(ordinary?.payload).data
    if (ordinary?.topic !== 'orchestrate.decide' || ordinary.status !== 'done' || !decision
      || decision.messageId !== responseMessageId || decision.threadId !== threadId || decision.channelId !== channelId
      || decision.channelAgents.length !== 1 || decision.channelAgents[0]?.id !== agentId
      || decision.content !== card.responseMessage.content || decision.role !== 'user'
      || decision.channelAgents[0]?.principalUserId || decision.creditBudgetIntent
      || respondent(decision.actorContext, answer)?.tenant.teamId !== teamId) return
    const markers = await tx.runThreadPendingMessage.count({ where: { agentId, principalUserId: null,
      threadId, messageId: responseMessageId } })
    const exact = await tx.runThreadPendingMessage.findFirst({ where: { ...pendingWhere, seq: pending.seq,
      actorContext: { equals: pending.actorContext as Prisma.InputJsonValue } },
      select: { seq: true, triggerId: true, triggerDeliveryId: true } })
    if (!exact || markers !== 1) return
    const current = await consumeActorHumanAuthority(tx, reader)
    if (current.status !== 'allowed') return
    const membership = current.entitlements.kind === 'local'
      ? await tx.teamMember.findUnique({ where: { teamId_userId: { teamId, userId } }, select: { id: true } })
      : current.entitlements.teamIds.includes(teamId)
    if (!membership) return
    const delivered = await tx.run.findFirst({ where: { agentId, threadId, triggerMessageId: responseMessageId },
      select: { id: true } })
    if (delivered) return
    if (!exact.triggerId && !exact.triggerDeliveryId) {
      const { triggerId, triggerDeliveryId } = await admitConversationMessage(tx, actor,
        { agentId, channelId, threadId, messageId: responseMessageId })
      await tx.runThreadPendingMessage.update({ where: { seq: exact.seq }, data: { triggerId, triggerDeliveryId } })
    }
    const ended = await tx.run.updateMany({ where: { id: runId, status: 'waiting_input', cancelRequestedAt: null },
      data: { status: 'completed', finishedAt: new Date() } })
    if (ended.count !== 1) return
    const successor = await drainPendingThreadMessages(tx, { agentId, threadId, onlyMessageId: responseMessageId })
    if (!successor) throw new ResumeRollback('busy')
    await tx.agentCard.update({ where: { id: answer.id }, data: { waitRunId: runId, resumedByRunId: successor } })
    await tx.task.updateMany({ where: { runId, status: 'awaiting_approval' }, data: { status: 'done' } })
  })
}

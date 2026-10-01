import type { PrismaClient } from '@prisma/client'
import { resolveSoleReaderScopes, soleReaderCandidateOf, soleReaderOfChannel } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { parseAgentRunLimits } from '../run-budget.js'
import { admitRunAgentCore } from './agent-core-admission.js'
import { loadCommsConversationIdForThread } from './comms-conversation-context.js'
import type { RunContext } from './types.js'

export const loadRunContext = async (
  prisma: PrismaClient,
  payload: RunExecuteJobPayload,
): Promise<RunContext | null> => {
  const run = await prisma.run.findUnique({
    where: { id: payload.runId },
    include: {
      agent: {
        select: {
          agentKind: true,
          // A soft-deleted agent must not start work. Selected here so run
          // admission can refuse one without a second query — see the guard in
          // `run-job.ts`, which cancels the run quietly rather than failing it.
          deletedAt: true,
          effort: true,
          executionMode: true,
          id: true,
          model: true,
          localInferenceBindingId: true,
          modelSubscriptionId: true,
          name: true,
          parentAgentId: true,
          ownerUserId: true,
          provider: true,
          // Optional explicit per-run caps; absent keys fall through to the
          // deployment backstop (see run-budget.ts).
          runLimits: true,
          speakingStyle: true,
          systemManaged: true,
          systemPrompt: true,
          systemSlug: true,
          visibility: true,
        },
      },
      thread: {
        select: {
          id: true,
          channel: {
            select: {
              id: true,
              organizationId: true,
              projectId: true,
              teamId: true,
              visibility: true,
              systemChannelType: true,
              dmKey: true,
            },
          },
        },
      },
      tasks: {
        where: { id: payload.taskId },
        select: { id: true },
        take: 1,
      },
      trigger: { select: { agentId: true, targetThreadId: true } },
    },
  })

  const task = run?.tasks[0]
  if (!run || !task) {
    return null
  }

  const organizationId = run.thread.channel.organizationId
  const { consumedSources, coreDocuments } = await admitRunAgentCore({
    organizationId,
    payload,
    prisma,
    run,
  })

  // One indexed lookup, cached on the context. The live stream gate calls the
  // disclosure predicate for every delta and must never perform IO itself.
  const [boundAgents, emailConversation, members, commsConversationId] = await Promise.all([
    prisma.agentBinding.findMany({
      where: { channelId: run.thread.channel.id },
      select: { agentId: true },
    }),
    // Cached with the context for the same reason as the bindings: the live
    // disclosure gate consults it per delta and must not perform IO. Non-null
    // only when this thread IS an email conversation's operations thread, which
    // is what makes reading that one conversation unprivileged here.
    prisma.emailConversation.findUnique({
      where: { threadId: run.thread.id },
      select: { id: true, mailboxId: true },
    }),
    // The same for the sole reader, which only a room its key names can have.
    soleReaderCandidateOf(run.thread.channel)
      ? prisma.channelMember.findMany({
        where: { channelId: run.thread.channel.id },
        select: { userId: true },
        take: 2,
      })
      : Promise.resolve([]),
    loadCommsConversationIdForThread(prisma, run.thread.id),
  ])
  const soleReaderUserId = soleReaderOfChannel({ ...run.thread.channel, members })
  // Resolved once, before anything streams: the gate is monotone only while
  // what the destination implies stays fixed for the whole run.
  const soleReaderScopes = await resolveSoleReaderScopes(prisma, organizationId, soleReaderUserId)

  return {
    agent: {
      ...run.agent,
      ...(run.outcomeModelProvider && run.outcomeModel
        ? { provider: run.outcomeModelProvider, model: run.outcomeModel,
          localInferenceBindingId: null, modelSubscriptionId: null } : {}),
      runLimits: parseAgentRunLimits(run.agent.runLimits),
    },
    coreDocuments,
    boundAgentIds: boundAgents.map((binding) => binding.agentId),
    emailConversationId: emailConversation?.id ?? null,
    emailMailboxId: emailConversation?.mailboxId ?? null,
    commsConversationId,
    soleReaderScopes,
    soleReaderUserId,
    channel: run.thread.channel,
    consumedSources,
    run: {
      id: run.id,
      outcomeJobId: run.outcomeJobId,
      outcomeProfileRevisionId: run.outcomeProfileRevisionId,
      outcomeModelProvider: run.outcomeModelProvider,
      outcomeModel: run.outcomeModel,
      delegationRootRunId: run.delegationRootRunId,
      delegationInvocationId: run.delegationInvocationId,
      delegationDepth: run.delegationDepth,
      delegationAwaitingResults: run.delegationRootRunId
        ? await prisma.agentDelegation.count({ where: { parentRunId: run.id, deliveredAt: null } }) > 0
        : false,
      triggerId: run.triggerId,
      triggerDeliveryId: run.triggerDeliveryId,
      principalUserId: run.principalUserId,
      threadId: run.thread.id,
      createdAt: run.createdAt,
      replyPlacement: run.replyPlacement,
      trigger: run.trigger,
      modelSubscriptionId: run.modelSubscriptionId,
      continuationOfRunId: run.continuationOfRunId,
      restartOfRunId: run.restartOfRunId,
      modelFundingVersion: run.modelFundingVersion,
      modelSubscriptionModel: run.modelSubscriptionModel,
      modelSubscriptionEpoch: run.modelSubscriptionEpoch,
      modelContextWindowTokens: run.modelContextWindowTokens,
    },
    task,
  }
}

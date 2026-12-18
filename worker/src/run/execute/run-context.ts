import { loadConversationReturn } from '../delegation/conversation-return.js'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { personalAssistantInstructionsFor, pinnedRunCloudModelFields, readTeamInterface } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import { resolveSoleReaderScopes, soleReaderCandidateOf, soleReaderOfChannel } from '@nessie/runtime'
import { type RunExecuteJobPayload } from '@nessie/schemas'
import { readRunAuthorityOrigin, selectedTeamIdOf } from '@nessie/db'
import { parseAgentRunLimits } from '../run-budget.js'
import type { RunContext } from './types.js'
import { createConsumedSourceSink } from './disclosure-basis.js'
import { loadCommsConversationIdForThread } from './comms-conversation-context.js'
import { isClientsReplyRun } from './clients-reply-setup.js'
import { loadWebsiteChatRunAnswerSpaceIds } from './website-chat-answer-spaces.js'
import { admitGenericWorkerContext } from '../generic-worker-assignment.js'

export const loadRunContext = async (
  prisma: PrismaClient,
  payload: RunExecuteJobPayload,
  phase: 'execution' | 'followup' = 'execution',
): Promise<RunContext | null> => {
  const run = await prisma.run.findUnique({
    where: { id: payload.runId },
    include: {
      agent: {
        select: {
          agentKind: true,
          recruitKey: true,
          // A soft-deleted agent must not start work. Selected here so run
          // admission can refuse one without a second query — see the guard in
          // `run-job-admission.ts`, which cancels the run quietly rather than failing it.
          deletedAt: true,
          effort: true,
          executionMode: true,
          id: true,
          model: true,
          localInferenceBindingId: true,
          modelSubscriptionId: true,
          // The organisation-lane tier, resolved at funding admission (`organisation-model.ts`).
          modelTier: true,
          // Thinking on that tier, resolved with it (`thinkingEffort`).
          thinking: true,
          name: true,
          parentAgentId: true,
          ownerUserId: true,
          provider: true,
          // Advisory per-run effort targets (see run-budget.ts).
          runLimits: true,
          speakingStyle: true,
          systemManaged: true,
          systemPrompt: true,
          systemSlug: true,
          // An agent's own instructions live in its own team's documents.
          teamId: true,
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
              dashboardId: true,
              projectId: true,
              teamId: true,
              visibility: true,
              type: true,
              deletedAt: true,
              archivedAt: true,
              systemChannelType: true,
              dmKey: true,
              // The team the run acts in (`resolveRunTeamId`): its project's.
              project: {
                select: {
                  teamId: true,
                  teams: {
                    where: { systemManaged: false }, select: { id: true }, orderBy: { createdAt: 'asc' }, take: 1,
                  },
                },
              },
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
  // The team the run acts in (`resolveRunTeamId`): its room's project's team —
  // a home or direct message is in its team's channel root.
  const channelProject = run.thread.channel.project
  const owningTeamId = run.thread.channel.systemChannelType === 'client_channel'
    ? run.thread.channel.teamId : channelProject?.teamId ?? channelProject?.teams[0]?.id ?? null
  const runTeamId = owningTeamId ?? selectedTeamIdOf(payload.actorContext?.tenant)
  // Structural loading must succeed independently of instruction bytes, so
  // instruction admission failures reach the job's ordinary terminal path.
  const consumedSources = createConsumedSourceSink()
  const coreDocuments: RunContext['coreDocuments'] = []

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
    (soleReaderCandidateOf(run.thread.channel)
      || (run.thread.channel.visibility === 'private' && run.thread.channel.dmKey))
      ? prisma.channelMember.findMany({
        where: { channelId: run.thread.channel.id },
        select: { userId: true },
        take: 2,
      })
      : Promise.resolve([]),
    loadCommsConversationIdForThread(prisma, run.thread.id),
  ])
  // A website visitor's wake is fenced to its channel's folders before any tool resolves.
  const websiteChatAnswerSpaceIds = await loadWebsiteChatRunAnswerSpaceIds(prisma, {
    conversationId: commsConversationId,
    clientsReply: payload.actorContext ? isClientsReplyRun(payload.actorContext) : false,
  })
  const agent = run.agent
  const soleReaderUserId = soleReaderOfChannel({ ...run.thread.channel, members })
  // Resolved once, before anything streams: the gate is monotone only while
  // what the destination implies stays fixed for the whole run.
  const effectiveUserId = payload.actorContext.actionContext.effectiveUserId
    ?? (payload.actorContext.actor.actorType === 'user' ? payload.actorContext.actor.actorId : undefined)
  const authority = soleReaderUserId === effectiveUserId
    ? await consumeActorHumanAuthority(prisma, payload.actorContext) : null
  // Only the Personal Assistant's instructions follow the team's interface.
  const interfaceInstructions = agent.agentKind === 'personal_assistant'
    ? personalAssistantInstructionsFor(await readTeamInterface(prisma, runTeamId)) : null
  const soleReaderScopes = await resolveSoleReaderScopes(prisma, organizationId, soleReaderUserId, runTeamId,
    authority?.status === 'allowed' ? authority.entitlements : undefined)

  const context: RunContext = {
    originalHumanActor: await readRunAuthorityOrigin(prisma, { runId: run.id, organizationId }) ?? undefined,
    agent: {
      ...agent,
      ...pinnedRunCloudModelFields(run),
      runLimits: parseAgentRunLimits(agent.runLimits),
    },
    coreDocuments,
    interfaceInstructions,
    boundAgentIds: boundAgents.map((binding) => binding.agentId),
    emailConversationId: emailConversation?.id ?? null,
    emailMailboxId: emailConversation?.mailboxId ?? null,
    commsConversationId,
    websiteChatAnswerSpaceIds,
    soleReaderScopes,
    soleReaderUserId,
    channel: {
      ...run.thread.channel,
      memberUserIds: members.map((member) => member.userId),
      // A home or direct message is in its team's channel root.
      owningTeamId,
    },
    consumedSources,
    run: {
      personalInferenceSnapshot: run.personalInferenceSnapshot, organisationModelPin: run.organisationModelPin,
      triggerMessageId: run.triggerMessageId,
      id: run.id,
      goalBudgetRootRunId: run.goalBudgetRootRunId,
      goalOwnerKind: run.goalOwnerKind,
      goalOwnerId: run.goalOwnerId,
      goalRevision: run.goalRevision,
      contextStrategy: run.contextStrategy === "agent_managed" ? "agent_managed" : "standard",
      contextPolicyRevision: run.contextPolicyRevision,
      contextViewRevision: run.contextViewRevision,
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
      ticketWorkId: run.ticketWorkId,
      principalUserId: run.principalUserId,
      threadId: run.thread.id,
      createdAt: run.createdAt,
      replyPlacement: run.replyPlacement,
      trigger: run.trigger,
      localInferenceBindingId: run.localInferenceBindingId,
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
  if (phase === 'execution') context.conversationReturn = await loadConversationReturn(prisma, run) ?? undefined
  await admitGenericWorkerContext(prisma, context)
  return context
}

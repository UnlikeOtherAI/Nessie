import { Prisma, type PrismaClient } from '@prisma/client'
import { isRelinkableAttachment } from '@nessie/dashboard'
import { notificationPreview } from '@nessie/runtime'
import { captureUserMessageMemory } from '@nessie/memory'
import {
  captureActorAuthorityReference,
  CHAT_MESSAGE_MAX_CHARS,
  redactDetectedSecrets,
  withActionContext,
} from '@nessie/schemas'
import {
  parseChannelId,
  parseThreadId,
  parseUserId,
} from '@nessie/schemas'
import { enqueueOrchestrateDecide, isSelectedTeam } from '@nessie/db'
import {
  canPostInTicketWorkThread,
  findTicketWorkThread,
  TICKET_WORK_THREAD_READ_ONLY_SENTENCE,
} from '@nessie/team-admin'
import { isDelegatedSystemDmChannelType } from '../delegated-identity.js'
import { releaseWrite } from '../execute/requester-authority.js'
import { createMessageMentionAlerts } from '../mention-alerts.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { requireActingUserId, resolveRunTeamId } from './access.js'
import {
  buildRealtimeScopesForChannel,
  resolveMessageDestination,
} from './message-destination.js'
import {
  insertMessageBasis,
  insertPrivateConversationSources,
  resolveToolPostBasis,
} from './tool-message-basis.js'
import { truncate } from './tool-output.js'
import { forwardTicketSteer, ticketSteerOutput } from './ticket-steer-forward.js'

const MESSAGE_ATTACHMENT_LIMIT = 10

const attachmentIdsForMessage = (value: unknown): string[] => {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length === 0 || value.length > MESSAGE_ATTACHMENT_LIMIT) {
    throw new Error(`attachmentIds must contain between 1 and ${MESSAGE_ATTACHMENT_LIMIT} IDs.`)
  }
  if (!value.every((id) => typeof id === 'string' && id.trim().length > 0)) {
    throw new Error('attachmentIds must contain only non-empty IDs.')
  }

  const ids = value.map((id) => id.trim())
  if (new Set(ids).size !== ids.length) {
    throw new Error('attachmentIds must not contain duplicates.')
  }
  return ids
}

type MessageDeliveryInput = {
  attachmentIds?: unknown
  channelId?: string
  content: string
  targetUserId?: string
  threadId?: string
}

/**
 * Who shares a `send_message` post into the room it goes to: the person whose
 * own live turn the run serves, when they read that room and can, right now,
 * read every source the run used (requester authority,
 * docs/standards/disclosure-boundaries/requester-authority.md). The post keeps
 * its stamp and they share it there, as the reply card's Share would. Nobody
 * asking, somebody outside the room or a source they cannot read leaves it
 * stamped and withheld in that room. Who wrote the sources and what the
 * request said do not enter the share, and the read predicate lifts the post
 * only while its granter can still read every source, private conversations
 * included (`disclosure-access.ts`).
 */
const requesterShare = async (context: BuiltinToolRuntimeContext, channelId: string): Promise<string | null> => {
  if (!context.consumedSources) return null
  const release = await releaseWrite({
    prisma: context.prisma, actorContext: context.actorContext, sources: context.consumedSources,
    humanAuthorityAdmission: context.humanAuthorityAdmission, uoaAssuranceResolver: context.uoaAssuranceResolver,
    destination: { organizationId: context.channel.organizationId, teamId: resolveRunTeamId(context), channelId },
    // The stamp keeps every private conversation, the Personal Assistant's own included.
    releasesPrivateConversations: true,
    agentId: context.agentId, runId: context.run.id, toolName: 'send_message',
  })
  return release.kind === 'released' ? release.requesterUserId : null
}

/** Explicit delegated send remains a human-authored ingress. */
export const runSendMessageTool = (
  context: BuiltinToolRuntimeContext, input: MessageDeliveryInput,
): Promise<ToolExecutionResult> => deliverToolMessage(context, input, 'delegated_user')

/** Generated artifacts are output of this agent, not a new human request. */
export const postAgentArtifactMessage = (
  context: BuiltinToolRuntimeContext, input: MessageDeliveryInput,
): Promise<ToolExecutionResult> => deliverToolMessage(context, input, 'agent_artifact')

const deliverToolMessage = async (
  context: BuiltinToolRuntimeContext,
  input: MessageDeliveryInput,
  authorship: 'delegated_user' | 'agent_artifact',
): Promise<ToolExecutionResult> => {
  const delegatedUser = authorship === 'delegated_user'
  const role = delegatedUser ? 'user' : 'assistant'
  const userId = requireActingUserId(context)
  // Every human ingress refuses a credential before persistence; `send_message`
  // is the agent's ingress and had no such guard. Redacting rather than
  // refusing, because the caller is a model mid-run with nowhere to put the
  // refusal — the value is replaced and the post still lands. This one
  // assignment covers all six sinks below: the message row, the memory
  // capture, the realtime preview, the mention alerts, the orchestrate payload
  // and the tool's own summary.
  const content = redactDetectedSecrets(input.content.trim())
  const attachmentIds = attachmentIdsForMessage(input.attachmentIds)
  if (!content) {
    throw new Error('content is required.')
  }
  if (content.length > CHAT_MESSAGE_MAX_CHARS) {
    throw new Error(
      `Message is ${content.length} characters; the limit is ${CHAT_MESSAGE_MAX_CHARS}.`,
    )
  }

  const destination = await resolveMessageDestination(context, input)
  // Any single-member delegated system DM — the PA's home and a DM-homed
  // global agent's — is refused, not just the PA's. Its one member is the
  // person the bound agent acts *as*, so a post relayed in from another run
  // would wake that agent carrying a delegated identity nobody in this run
  // asked for. `buildRealtimeScopesForChannel` below branches on the same
  // predicate; keying this one on `personal_assistant` alone left the other
  // half of the same concept open.
  if (isDelegatedSystemDmChannelType(destination.systemChannelType)) {
    throw new Error(
      'send_message cannot target a single-member assistant DM. Reply in the current chat instead.',
    )
  }

  // A ticket's work thread has one posting rule for every writer, this tool
  // included: only a person who can edit the ticket's board writes there, and
  // what they write steers the work rather than starting an ordinary run
  // (docs/standards/ticket-work.md → "The work thread").
  const workThread = await findTicketWorkThread(context.prisma, destination.threadId)
  // A person's message into a ticket's work thread is their steer, and only
  // the one steer writer may post it: their own words from this turn, never
  // the model's (docs/plans/2026-12-17-agent-conversation-organisation.md → D2).
  if (workThread && delegatedUser) {
    const outcome = await forwardTicketSteer(context, {
      workspaceThreadId: destination.threadId, proposedWords: content,
    })
    return {
      inputSummary: truncate(content, 200),
      outputPreview: ticketSteerOutput(outcome)
        + (attachmentIds.length ? ' The attachments you named were not sent.' : ''),
      toolName: 'send_message',
    }
  }
  if (workThread && !(await canPostInTicketWorkThread(context.prisma, { thread: workThread, userId }))) {
    throw new Error(TICKET_WORK_THREAD_READ_ONLY_SENTENCE)
  }

  // `send_message` can target a channel other than the one the run is in, so a
  // run holding restricted sources could otherwise relay them somewhere they
  // were never implied. The destination's own chain decides: anything the run
  // consumed that this destination does not imply is stamped on the post.
  const destinationBasis = await resolveToolPostBasis(context, destination.channelId)
  const sharedBy = delegatedUser && destinationBasis.length > 0
    ? await requesterShare(context, destination.channelId) : null

  const message = await context.prisma.$transaction(async (tx) => {
    const created = await tx.message.create({
      data: {
        content,
        metadata: {
          delegatedByAgentId: context.agentId,
          delegatedFromRunId: context.run.id,
        } as Prisma.InputJsonValue,
        role,
        threadId: parseThreadId(destination.threadId),
        ...(delegatedUser ? { userId: parseUserId(userId) } : {
          agentId: context.agentId,
          // Only the verified PA presence carries this structural principal;
          // a shared agent's effective upload owner is not PA authorship.
          ...(context.agentKind === 'personal_assistant' && context.run.principalUserId
            ? { onBehalfOfUserId: context.run.principalUserId } : {}),
        }),
      },
      select: {
        id: true,
        createdAt: true,
        threadId: true,
      },
    })
    if (attachmentIds.length > 0) {
      // Match the REST send boundary: an assistant acts as its effective user,
      // never as the agent row, and can only publish that user's own pending
      // unlinked uploads. Rejecting any linked, versioned, or non-relinkable
      // attachment prevents hijacking task/email/knowledge/tool-image files.
      const pendingCandidates = await tx.attachment.findMany({
        where: {
          id: { in: attachmentIds },
          messageId: null,
          executorCommandId: null,
          commsMessageId: null,
          taskId: null,
          emailMessageId: null,
          knowledgePageId: null,
          organizationId: context.channel.organizationId,
          uploaderId: userId,
        },
        select: { id: true, executorCommandId: true, commsMessageId: true },
      })
      const linkedToKnowledgeVersion = pendingCandidates.length === attachmentIds.length
        ? await tx.knowledgePageVersion.count({ where: { attachmentId: { in: attachmentIds } } })
        : 1
      let allRelinkable = pendingCandidates.length === attachmentIds.length && linkedToKnowledgeVersion === 0
      if (allRelinkable) {
        for (const candidate of pendingCandidates) {
          if (!(await isRelinkableAttachment(tx as unknown as PrismaClient, candidate))) {
            allRelinkable = false
            break
          }
        }
      }
      if (!allRelinkable) {
        throw new Error(
          'Each attachment must be one of your own still-unlinked uploads in this organization.',
        )
      }
      const linked = await tx.attachment.updateMany({
        where: {
          id: { in: attachmentIds },
          messageId: null,
          executorCommandId: null,
          commsMessageId: null,
          taskId: null,
          emailMessageId: null,
          knowledgePageId: null,
          organizationId: context.channel.organizationId,
          uploaderId: userId,
        },
        data: { messageId: created.id },
      })
      if (linked.count !== attachmentIds.length) {
        throw new Error(
          'Each attachment must be one of your own still-unlinked uploads in this organization.',
        )
      }
    }
    await insertMessageBasis(tx, {
      basis: destinationBasis,
      messageId: created.id,
      organizationId: String(context.channel.organizationId),
    })
    await insertPrivateConversationSources(tx, context, {
      messageId: created.id,
      organizationId: String(context.channel.organizationId),
    })
    // Shared in the post's own write, so no reader of the room sees it
    // withheld first. It is the one-message grant the reply card's Share
    // makes, re-checked on every read against its granter's current access
    // and closed by an edit (`grantMessageDisclosure`).
    if (sharedBy) {
      await tx.disclosureGrant.create({
        data: {
          audienceId: destination.channelId,
          audienceKind: 'channel',
          grantActorContext: captureActorAuthorityReference(context.actorContext) as unknown as Prisma.InputJsonValue,
          grantedByUserId: sharedBy,
          messageId: created.id,
          organizationId: String(context.channel.organizationId),
        },
      })
    }
    return created
  })

  // Capture writes this content back as durable memory. A restricted post must
  // not become a memory that later recall serves without the restriction, so a
  // stamped post is not captured at all.
  // Filed in the run's team: a person's memory is recalled only there.
  const memoryTeamId = delegatedUser && context.memoryCaptureConfig && destinationBasis.length === 0
    ? resolveRunTeamId(context)
    : null
  if (delegatedUser && context.memoryCaptureConfig && destinationBasis.length === 0 && isSelectedTeam(memoryTeamId)) {
    await captureUserMessageMemory(
      {
        channelId: destination.channelId,
        content,
        memoryOrigin: 'user_authored_team_message',
        messageId: message.id,
        organizationId: context.channel.organizationId,
        projectId: context.actorContext.tenant.projectId,
        teamId: memoryTeamId,
        sourceAudience: destination.channelType === 'dm' ? 'dm' : 'channel',
        threadId: destination.threadId,
        userId,
        sessionId: context.actorContext.actionContext.sessionId,
        taskId: context.actorContext.actionContext.taskId,
        runId: context.run.id,
        agentId: context.agentId,
        agentKind: context.agentKind,
        actorId: context.actorContext.actor.actorId,
        actorType: context.actorContext.actor.actorType,
        requestId: context.actorContext.actionContext.requestId,
        correlationId: context.actorContext.actionContext.correlationId,
        privateConversationSources: context.consumedSources?.privateConversationSources() ?? [],
      },
      context.memoryCaptureConfig,
    )
  }

  await context.realtimeTransport.publishWs(
    buildRealtimeScopesForChannel({
      channelId: destination.channelId,
      organizationId: context.channel.organizationId,
      systemChannelType: destination.systemChannelType,
    }),
    {
      data: {
        agentId: delegatedUser ? undefined : context.agentId,
        channelId: parseChannelId(destination.channelId),
        // Channel-wide push: a restricted post goes out content-free, since the
        // wire reaches every connected member regardless of entitlement.
        ...(destinationBasis.length > 0
          ? { restricted: true }
          : { contentPreview: notificationPreview(content, 200) }),
        messageId: message.id,
        role,
        threadId: parseThreadId(destination.threadId),
      },
      event: 'message.new',
    },
  )

  // Agent-authored @mentions (the PA posting as its owner) create the same
  // durable alerts as human-authored ones — but never for a restricted post,
  // which would hand a non-entitled recipient its existence and a way in.
  if (delegatedUser && destinationBasis.length === 0) {
    await createMessageMentionAlerts(
      { prisma: context.prisma, realtimeTransport: context.realtimeTransport,
        personDisplays: context.personDisplays, uoaAssuranceResolver: context.uoaAssuranceResolver },
      {
        organizationId: context.channel.organizationId,
        channelId: destination.channelId,
        threadId: destination.threadId,
        actorContext: context.actorContext,
        messageId: message.id,
        messageCreatedAt: message.createdAt,
        content,
        actorUserId: userId,
        actorAgentId: context.agentId,
        scopes: buildRealtimeScopesForChannel({
          channelId: destination.channelId,
          organizationId: context.channel.organizationId,
          systemChannelType: destination.systemChannelType,
        }),
      },
    )
  }

  let queuedReplyCount = 0
  // A work thread's message starts no ordinary run: the job enqueued above is
  // the agent's only way to hear it.
  if (delegatedUser && destination.channelAgents.length > 0 && !workThread) {
    // The shared chokepoint, not a raw enqueue: it resolves the destination
    // channel and stamps the delegated identity that destination implies. This
    // path used to stamp `effectiveUserId` unconditionally with the *current*
    // run's acting user, which is a different rule from the one the three API
    // wake paths follow.
    const enqueued = await enqueueOrchestrateDecide(
      context.prisma,
      {
        actorContext: withActionContext(context.actorContext, {
          channelId: parseChannelId(destination.channelId),
          threadId: parseThreadId(destination.threadId),
        }),
        channelAgents: destination.channelAgents,
        channelId: parseChannelId(destination.channelId),
        content,
        messageId: message.id,
        role,
        threadId: parseThreadId(destination.threadId),
      },
      `orchestrate:${message.id}`,
    )
    queuedReplyCount = enqueued ? destination.channelAgents.length : 0
  }

  const destinationSummary =
    input.targetUserId
      ? `DM sent to userId=${input.targetUserId}`
      : input.threadId
        ? `Message sent to threadId=${destination.threadId}`
        : input.channelId
          ? `Message sent to channelId=${destination.channelId}`
          : `Message sent to current threadId=${destination.threadId}`

  return {
    inputSummary: truncate(content, 200),
    outputPreview: [
      destinationSummary,
      `channelId=${destination.channelId} | channel="${destination.channelLabel}" | scope="${destination.channelScope}"`,
      `threadId=${destination.threadId}${destination.threadLabel ? ` | thread="${destination.threadLabel}"` : ''}`,
      `messageId=${message.id}`,
      `attachmentsLinked=${attachmentIds.length}`,
      `agentsNotified=${queuedReplyCount}`,
    ].join('\n'),
    toolName: 'send_message',
  }
}

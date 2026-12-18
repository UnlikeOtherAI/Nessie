import { reconcileParkedCardBestEffort } from '@nessie/worker/parked-card'
import { resolveHumanMessageMentions } from './message-human-mentions.js'
import type { Prisma } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'
import {
  applyReplyBookkeeping,
  createMentionUserAlerts,
  followReplyThread,
  notificationPreview,
} from '@nessie/runtime'
import { projectCreatedMessageTicketLinks, selectedTeamIdOf } from '@nessie/db'
import {
  MESSAGE_POSTED_BY_METADATA_KEY,
  MESSAGE_POSTED_BY_PROGRAM,
  PERSON_MESSAGE_AUTHORSHIP,
  TICKET_WORK_STEER_METADATA_KEY,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  enqueueNessieSupportRelayInTransaction,
  enqueueTicketWorkThreadMessage,
  nameConversationFromMessage,
  type ConversationTitleOrigin,
} from '@nessie/team-admin'

import { messageInclude, type MessageWithReactions } from './message-read-model.js'
import {
  assertCommsActivityPost, canAdminPostInChannel, ChannelPostForbiddenError, prepareChannelMessageInsert,
} from './channel-posting-policy.js'
import {
  announcementAudienceProjectSelect,
  prepareAnnouncementAudience,
  persistAnnouncementAudience,
} from './announcement-audience.js'
import {
  findPendingAgentInvites,
  replayMessageWithoutPendingAgentInvitesIfUnaddressed,
  replayMessageWithPendingAgentInvites,
  resolveAgentMentionsForSend,
} from './message-agent-mentions.js'
import { answerWaitingCardInChat, prepareWaitingCardChatAnswer, type ChatAnsweredCard } from './agent-card-chat-answer.js'
import { enqueuePushDispatch } from '../queue/pgqueue.js'
import type { CreateThreadMessageInput, CreateThreadMessageResult } from './message-create-contract.js'
import { replayMessageByClientKey, isDuplicateClientKey } from './message-replay.js'
import { linkMessageAttachments } from './message-attachment-link.js'
import { enqueueMessageAgentWake } from './message-agent-wake.js'
import { claimSentMessageEmbedding } from './message-embedding.js'
import { recordThoughtSteerChatSend } from './run-steering-inputs.js'
export { messageEmbeddingForSender } from './message-embedding.js'
export type { MessageEmbeddingRequest } from './message-embedding.js'
export type { CreateThreadMessageResult } from './message-create-contract.js'

// ─── Message creation: a person's send ─────────────────────────────────────
//
// The one door for a message a *person* posts, with everything that makes such
// a send real: the idempotency key, structured-mention validation, durable
// mention alerts, participate-to-follow and the "also send to #channel" copy.
// Messages the server authors on someone's behalf go through
// `system-authored-message.ts`, which states which of these it skips and why.

// Placeholder body for the "Also send to #channel" copy of an attachment-only
// reply (the copy never carries the attachments themselves).
const ATTACHMENT_ONLY_BROADCAST_CONTENT = 'Shared an attachment'

/**
 * Who a conversation's short title is made for: the person sending, with the
 * session identity a signed Ledger call needs. A send with no user session
 * behind it still names the conversation; the model is then asked only where
 * Ledger does not sign (`executeConversationTitleJob`).
 */
const conversationTitleOrigin = (
  actorContext: AuthorizedActionContext | undefined,
): ConversationTitleOrigin | undefined => {
  const uoaIdentity = actorContext?.actionContext.uoaIdentity
  return actorContext && uoaIdentity && actorContext.actor.actorType === 'user'
    ? { userId: actorContext.actor.actorId, uoaIdentity }
    : undefined
}

export const createThreadMessage = async (
  prisma: PrismaClient,
  input: CreateThreadMessageInput,
): Promise<CreateThreadMessageResult> => {
  // Idempotent send: the same key in the same thread is the same message. The
  // pre-check answers the common retry without a write; the unique index
  // `(thread_id, client_message_id)` is what makes two simultaneous attempts
  // resolve to one row, and the catch below turns that race into a replay.
  const existingMessage = input.clientMessageId
    ? await replayMessageByClientKey(prisma, input)
    : null
  if (existingMessage) {
    const replay = replayMessageWithoutPendingAgentInvitesIfUnaddressed(existingMessage)
    if (replay) return replay
  }

  const thread = await prisma.thread.findUnique({
    where: { id: input.threadId },
    select: {
      channel: {
        select: {
          agentBindings: {
            include: {
              agent: {
                select: {
                  agentKind: true,
                  id: true,
                  name: true,
                  role: true,
                  systemPrompt: true,
                },
              },
            },
            orderBy: { createdAt: 'asc' },
          },
          members: {
            select: {
              user: { select: { id: true, displayName: true } },
            },
          },
          id: true,
          organizationId: true,
          teamId: true,
          organization: { select: { externalOrgId: true } },
          team: { select: { externalTeamId: true, organizationWide: true } },
          project: announcementAudienceProjectSelect,
          adminOnlyPosting: true,
          mandatoryAnnouncements: true,
          systemChannelType: true,
          type: true,
          visibility: true,
        },
      },
      // The conversation this send may name: `agentId` says whether the thread
      // is a conversation with an agent at all, `title` whether it still
      // carries the placeholder one.
      agentId: true,
      title: true,
    },
  })

  if (existingMessage) {
    return replayMessageWithPendingAgentInvites(prisma, {
      channel: thread?.channel, message: existingMessage,
      teamId: selectedTeamIdOf(input.actorContext?.tenant), userId: input.userId,
    })
  }
  if (!thread) return { kind: 'thread_not_found' }
  if (input.directTextRecipientId && (thread.agentId || thread.channel.agentBindings.length
    || thread.channel.type !== 'dm' || thread.channel.members.length !== 2
    || !thread.channel.members.some(member => member.user.id === input.directTextRecipientId))) {
    throw new ChannelPostForbiddenError('The direct conversation has changed.')
  }
  await assertCommsActivityPost(prisma, thread.channel, input.userId, input.actorContext)
  const isVerifiedAdmin = await canAdminPostInChannel(
    prisma, thread.channel, input.userId, input.actorContext,
  )
  if (input.requiresConfirmation && (
    input.rootMessageId || thread.agentId !== null
    || !thread.channel.adminOnlyPosting || !isVerifiedAdmin
    || thread.channel.visibility !== 'public'
    || input.authorship !== PERSON_MESSAGE_AUTHORSHIP
  )) throw new ChannelPostForbiddenError('Confirmation requires a public read-only administrator post')
  const isAnnouncement = Boolean(
    (thread.channel.mandatoryAnnouncements && isVerifiedAdmin && input.authorship === PERSON_MESSAGE_AUTHORSHIP)
    || input.requiresConfirmation,
  )
  const announcementAudience = isAnnouncement && input.actorContext
    ? await prepareAnnouncementAudience(prisma, thread.channel, input.actorContext, input.userId)
    : { recipients: [] }
  const announcementRecipients = announcementAudience.recipients

  // An agent summoned by name comes from the team the sender stands in, whose
  // rooms are the only ones they reach (docs/standards/team-model.md).
  const mentionTeamId = selectedTeamIdOf(input.actorContext?.tenant)
  const ticketReference = await input.admitTicketReference?.()
  if (ticketReference && !input.rootMessageId) return { kind: 'invalid_root' }
  const target = ticketReference?.target
  const resolvedAgentMentions = await resolveAgentMentionsForSend(prisma, {
    channel: thread.channel,
    teamId: mentionTeamId,
    userId: input.userId,
    agentMentions: target ? [target] : input.agentMentions,
  })
  if (resolvedAgentMentions.kind === 'invalid') return { kind: 'invalid_agent_mention' }
  const { agentMentions, ordinaryMentionIds } = resolvedAgentMentions
  const resolvedChannelAgents = target
    ? resolvedAgentMentions.channelAgents.filter(agent =>
      agent.id === target.agentId && agent.principalUserId === target.principalUserId)
    : resolvedAgentMentions.channelAgents
  if (target && resolvedChannelAgents.length !== 1) {
    return { kind: 'invalid_agent_mention' }
  }

  if (input.admitInvestigation && (resolvedChannelAgents.length === 0 || agentMentions.some(mention =>
    !resolvedChannelAgents.some(agent => agent.id === mention.agentId
      && agent.principalUserId === mention.principalUserId)))) {
    return { kind: 'invalid_agent_mention' }
  }

  const mentions = await resolveHumanMessageMentions(prisma, {
    channel:thread.channel,content:input.content,teamId:mentionTeamId,
    channelMentionUserIds: input.directTextRecipientId ? [input.directTextRecipientId] : input.channelMentionUserIds,
    identity:input.actorContext?.actionContext.uoaIdentity,directory:input.identityDirectory,
  })

  const mergedMentions = {
    ...mentions,
    agentIds: ordinaryMentionIds,
    ...(agentMentions.length > 0 ? { agentMentions } : {}),
  }
  // Built here from server-resolved facts only; no client metadata reaches a
  // row, so `authorship` cannot arrive from a request body.
  const authorship = {
    ...(input.authorship === PERSON_MESSAGE_AUTHORSHIP ? { authorship: input.authorship } : {}),
    ...(input.postedByProgram ? { [MESSAGE_POSTED_BY_METADATA_KEY]: MESSAGE_POSTED_BY_PROGRAM } : {}),
  }
  const investigation = await input.admitInvestigation?.()
  const messageMetadata = {
    mentions: mergedMentions,
    ...authorship,
    ...(investigation ? { investigation } : {}),
    ...(ticketReference ? { ticketReference: ticketReference.intent } : {}),
    ...(input.authorship === PERSON_MESSAGE_AUTHORSHIP && input.wireframeContext
      ? { wireframeContext: input.wireframeContext } : {}),
    ...(input.clientsEmailRequest ? { clientsEmailRequest: input.clientsEmailRequest } : {}),
    ...(input.mailSurfaceDoorway ? { mailSurfaceDoorway: input.mailSurfaceDoorway } : {}),
    ...(input.authorship === PERSON_MESSAGE_AUTHORSHIP && input.explicitGoalIntent
      ? { explicitGoalIntent: true } : {}),
    ...(input.authorship === PERSON_MESSAGE_AUTHORSHIP && input.kelpieDeviceId
      ? { kelpieDeviceId: input.kelpieDeviceId } : {}),
    ...(input.authorship === PERSON_MESSAGE_AUTHORSHIP && input.nativeBrowserClientId
      ? { nativeBrowserClientId: input.nativeBrowserClientId } : {}),
    ...(input.authorship === PERSON_MESSAGE_AUTHORSHIP && input.nativeBrowserInstallationId
      ? { nativeBrowserInstallationId: input.nativeBrowserInstallationId } : {}),
    ...(input.ticketWorkSteer ? { [TICKET_WORK_STEER_METADATA_KEY]: true } : {}),
  } as Prisma.InputJsonValue

  // A steer in a ticket's work thread wakes the work through its own job,
  // written with the message so neither commits alone (ticket-work-thread.ts).
  const enqueueSteer = async (tx: Prisma.TransactionClient, messageId: string): Promise<void> => {
    if (!input.ticketWorkSteer) return
    await enqueueTicketWorkThreadMessage(tx, { organizationId: thread.channel.organizationId, messageId })
  }

  let message: MessageWithReactions
  let linkedAttachmentCount = 0
  let alertedUserIds: string[] = []
  let broadcastMessage: MessageWithReactions | undefined
  let conversationTitle: string | undefined
  let answeredCard: ChatAnsweredCard | undefined
  let replyRoot: Extract<CreateThreadMessageResult, { kind: 'created' }>['replyRoot']

  if (input.rootMessageId) {
    const rootMessageId = input.rootMessageId
    // Reply path (#233): validate the root, create the reply, and apply the
    // root bookkeeping + follows in one transaction so concurrent replies
    // cannot lose counts and a failed validation creates nothing. Replies to
    // replies attach to the same root, so a root that is itself a reply is
    // rejected (one level deep). Tombstoned roots reject new replies.
    const txResult = await prisma.$transaction(async (tx) => {
      const channelPolicy = await prepareChannelMessageInsert(tx, {
        channelId: thread.channel.id,
        isVerifiedAdmin,
        isHumanComposerSend: input.authorship === PERSON_MESSAGE_AUTHORSHIP,
        userId: input.userId,
      })
      if (channelPolicy.mandatoryAnnouncements !== thread.channel.mandatoryAnnouncements
        || channelPolicy.adminOnlyPosting !== thread.channel.adminOnlyPosting) {
        throw new ChannelPostForbiddenError('Channel settings changed. Retry this message.')
      }
      const root = await tx.message.findUnique({
        where: { id: rootMessageId },
        select: { id: true, threadId: true, rootMessageId: true, deletedAt: true, requiresConfirmation: true },
      })
      if (
        !root
        || root.threadId !== input.threadId
        || root.rootMessageId !== null
        || root.deletedAt !== null
        || root.requiresConfirmation
      ) {
        return { kind: 'invalid_root' as const }
      }
      const created = await tx.message.create({
        data: {
          threadId: input.threadId,
          userId: input.userId,
          role: 'user',
          content: input.content,
          rootMessageId,
          ...(input.clientMessageId ? { clientMessageId: input.clientMessageId } : {}),
          metadata: messageMetadata,
          isAnnouncement,
        },
        include: messageInclude,
      })
      // "Also send to #channel" (#233): an informational top-level copy of the
      // reply pointing back at the reply thread. No bookkeeping, no auto-follow
      // and no orchestration — but it is part of the same send, so it commits
      // with it rather than becoming an orphan of a half-applied post.
      const broadcast = input.alsoSendToChannel
        ? await tx.message.create({
          data: {
            threadId: input.threadId,
            userId: input.userId,
            role: 'user',
            // Copies carry no attachments, so an attachment-only reply would
            // render as an empty bubble in the channel — say what it points at.
            content:
              input.content.trim().length > 0
                ? input.content
                : ATTACHMENT_ONLY_BROADCAST_CONTENT,
            metadata: {
              mentions: mergedMentions,
              replyBroadcast: { rootMessageId },
              ...authorship,
    ...(input.authorship === PERSON_MESSAGE_AUTHORSHIP && input.wireframeContext
      ? { wireframeContext: input.wireframeContext } : {}),
    ...(input.clientsEmailRequest ? { clientsEmailRequest: input.clientsEmailRequest } : {}),
    ...(input.mailSurfaceDoorway ? { mailSurfaceDoorway: input.mailSurfaceDoorway } : {}),
            } as Prisma.InputJsonValue,
          },
          include: messageInclude,
        })
        : undefined
      const linkedAttachmentCount = await linkMessageAttachments(tx, { attachmentIds: input.attachmentIds,
        organizationId: thread.channel.organizationId, uploaderId: input.userId, messageId: created.id })
      await projectCreatedMessageTicketLinks(tx, { id: created.id, metadata: messageMetadata })
      await claimSentMessageEmbedding(tx, input.embedding, created, thread.channel.organizationId)
      await enqueueSteer(tx, created.id)
      await recordThoughtSteerChatSend(tx, created)
      if (broadcast) {
        await claimSentMessageEmbedding(tx, input.embedding, broadcast, thread.channel.organizationId)
      }
      const metadata = await applyReplyBookkeeping(tx, {
        rootMessageId,
        replyCreatedAt: created.createdAt,
        authorId: input.userId,
      })
      // Participate-to-follow: the reply author and every mentioned user
      // follow the reply thread.
      await followReplyThread(tx, {
        rootMessageId,
        userIds: [input.userId, ...mentions.userIds],
      })
      const alerted = isAnnouncement ? await persistAnnouncementAudience(tx, {
        organizationId: thread.channel.organizationId,
        messageId: created.id,
        threadId: input.threadId,
        rootMessageId,
        channelId: thread.channel.id,
        authorUserId: input.userId,
        recipients: announcementRecipients, preparedAudience: announcementAudience,
        mentionedUserIds: mentions.userIds,
      }) : await createMentionUserAlerts(tx, {
        organizationId: thread.channel.organizationId,
        messageId: created.id,
        threadId: input.threadId,
        channelId: thread.channel.id,
        actorUserId: input.userId,
        mentionedUserIds: mentions.userIds,
      })
      await enqueuePushDispatch(tx, {
        messageId: created.id,
        authorUserId: input.userId,
        channelId: thread.channel.id,
        threadId: input.threadId,
        rootMessageId,
        organizationId: thread.channel.organizationId,
        contentSnippet: notificationPreview(created.content, 140),
        mentionUserIds: mentions.userIds,
      }, `push:${created.id}`)
      await enqueueNessieSupportRelayInTransaction(tx, thread.channel.systemChannelType, { messageId: created.id })
      await enqueueMessageAgentWake(tx, { input, message: created, channelAgents: resolvedChannelAgents,
        agentMentions, channelId: thread.channel.id,
        selectedMentionUserIds: input.channelMentionUserIds?.length ? mentions.userIds : undefined })
      return {
        linkedAttachmentCount,
        alertedUserIds: alerted,
        broadcast,
        kind: 'created' as const,
        message: created,
        metadata,
      }
    }).catch(async (error: unknown) => {
      if (input.clientMessageId && isDuplicateClientKey(error)) {
        const won = await replayMessageByClientKey(prisma, input)
        if (won) return { kind: 'raced' as const, message: won }
      }
      throw error
    })
    if (txResult.kind === 'invalid_root') {
      return { kind: 'invalid_root' }
    }
    if (txResult.kind === 'raced') {
      return replayMessageWithPendingAgentInvites(prisma, {
        channel: thread.channel, message: txResult.message, teamId: mentionTeamId, userId: input.userId,
      })
    }
    message = txResult.message
    linkedAttachmentCount = txResult.linkedAttachmentCount
    alertedUserIds = txResult.alertedUserIds
    broadcastMessage = txResult.broadcast
    replyRoot = { rootMessageId, metadata: txResult.metadata }
  } else {
    const candidate = await prepareWaitingCardChatAnswer(prisma, input, thread.channel, resolvedChannelAgents)
    // Top-level posts atomically establish a follow and durable mention alerts.
    const txResult = await prisma.$transaction(async (tx) => {
      const channelPolicy = await prepareChannelMessageInsert(tx, {
        channelId: thread.channel.id,
        isVerifiedAdmin,
        isHumanComposerSend: input.authorship === PERSON_MESSAGE_AUTHORSHIP,
        userId: input.userId,
      })
      if (channelPolicy.mandatoryAnnouncements !== thread.channel.mandatoryAnnouncements
        || channelPolicy.adminOnlyPosting !== thread.channel.adminOnlyPosting) {
        throw new ChannelPostForbiddenError('Channel settings changed. Retry this message.')
      }
      const created = await tx.message.create({
        data: {
          threadId: input.threadId,
          userId: input.userId,
          role: 'user',
          content: input.content,
          ...(input.clientMessageId ? { clientMessageId: input.clientMessageId } : {}),
          metadata: messageMetadata,
          isAnnouncement,
          requiresConfirmation: input.requiresConfirmation === true,
        },
        include: messageInclude,
      })
      const linkedAttachmentCount = await linkMessageAttachments(tx, { attachmentIds: input.attachmentIds,
        organizationId: thread.channel.organizationId, uploaderId: input.userId, messageId: created.id })
      await projectCreatedMessageTicketLinks(tx, { id: created.id, metadata: messageMetadata })
      await claimSentMessageEmbedding(tx, input.embedding, created, thread.channel.organizationId)
      await enqueueSteer(tx, created.id)
      await recordThoughtSteerChatSend(tx, created)
      await followReplyThread(tx, {
        rootMessageId: created.id,
        // A direct mention is an explicit invitation into this reply
        // conversation just as it is for a reply. This keeps the durable
        // Threads inbox independent from whether its alert is later read.
        userIds: [input.userId, ...mentions.userIds],
      })
      const alerted = isAnnouncement ? await persistAnnouncementAudience(tx, {
        organizationId: thread.channel.organizationId,
        messageId: created.id,
        threadId: input.threadId,
        channelId: thread.channel.id,
        authorUserId: input.userId,
        recipients: announcementRecipients, preparedAudience: announcementAudience,
        mentionedUserIds: mentions.userIds,
      }) : await createMentionUserAlerts(tx, {
        organizationId: thread.channel.organizationId,
        messageId: created.id,
        threadId: input.threadId,
        channelId: thread.channel.id,
        actorUserId: input.userId,
        mentionedUserIds: mentions.userIds,
      })
      await enqueuePushDispatch(tx, {
        messageId: created.id,
        authorUserId: input.userId,
        channelId: thread.channel.id,
        threadId: input.threadId,
        organizationId: thread.channel.organizationId,
        contentSnippet: notificationPreview(created.content, 140),
        mentionUserIds: mentions.userIds,
      }, `push:${created.id}`)
      // Inside this transaction on purpose: a conversation named by a message
      // that then failed to commit would be named after nothing, and its
      // short-title job must exist exactly when the message does.
      const namedTitle = await nameConversationFromMessage(tx, {
        content: input.content,
        messageId: created.id,
        organizationId: thread.channel.organizationId,
        origin: conversationTitleOrigin(input.actorContext),
        requestingUserId: input.userId,
        thread: { agentId: thread.agentId, title: thread.title },
        threadId: input.threadId,
      })
      const answered = await answerWaitingCardInChat(tx, candidate, created.id, input.userId)
      await enqueueNessieSupportRelayInTransaction(tx, thread.channel.systemChannelType, { messageId: created.id })
      await enqueueMessageAgentWake(tx, { input, message: created, channelAgents: resolvedChannelAgents,
        agentMentions, channelId: thread.channel.id, answeredCard: Boolean(answered),
        selectedMentionUserIds: input.channelMentionUserIds?.length ? mentions.userIds : undefined })
      return {
        message: created,
        linkedAttachmentCount,
        alertedUserIds: alerted,
        answered,
        conversationTitle: namedTitle,
        raced: null,
      }
    }).catch(async (error: unknown) => {
      if (input.clientMessageId && isDuplicateClientKey(error)) {
        const won = await replayMessageByClientKey(prisma, input)
        if (won) {
          return {
            linkedAttachmentCount: 0,
            alertedUserIds: [] as string[],
            answered: null,
            conversationTitle: undefined,
            message: won,
            raced: won,
          }
        }
      }
      throw error
    })
    if (txResult.raced) {
      return replayMessageWithPendingAgentInvites(prisma, {
        channel: thread.channel, message: txResult.raced, teamId: mentionTeamId, userId: input.userId,
      })
    }
    message = txResult.message
    linkedAttachmentCount = txResult.linkedAttachmentCount
    alertedUserIds = txResult.alertedUserIds
    conversationTitle = txResult.conversationTitle
    answeredCard = txResult.answered ?? undefined
    // Parking can commit between the initial card read and the message claim. Both sides
    // reconcile the same durable answer so whichever commits last can wake the run.
    if (answeredCard && candidate?.waitingForPark) {
      await reconcileParkedCardBestEffort(prisma, answeredCard.id, input.humanAuthority)
    }
  }

  const pendingAgentInvites = ticketReference || input.directTextRecipientId
    ? [] : findPendingAgentInvites(resolvedAgentMentions)

  return {
    kind: 'created',
    message,
    linkedAttachmentCount,
    channelAgents: resolvedChannelAgents,
    alertedUserIds,
    pendingAgentInvites,
    ...(agentMentions.length > 0 ? { agentMentions } : {}),
    ...(replyRoot ? { replyRoot } : {}),
    ...(broadcastMessage ? { broadcastMessage } : {}),
    ...(conversationTitle ? { conversationTitle } : {}),
    ...(answeredCard ? { answeredCard } : {}),
  }
}

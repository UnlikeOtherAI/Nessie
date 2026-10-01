import { freshTeamAuthority, readCurrentTeamDirectory } from '@nessie/runtime'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  applyReplyBookkeeping,
  prepareOriginalNotificationIntents,
  followReplyThread,
  listOpenChannelMentionCandidates,
  mergeMentionCandidates,
  notificationPreview,
  resolveMessageMentions,
  type ReplyRootMetadata,
} from '@nessie/runtime'
import {
  PERSON_MESSAGE_AUTHORSHIP,
  TICKET_WORK_STEER_METADATA_KEY,
  type AgentMention,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  enqueueTicketWorkThreadMessage,
  nameConversationFromMessage,
} from '@nessie/team-admin'

import { messageInclude, type MessageWithReactions } from './message-read-model.js'
import { canAdminPostInChannel, ChannelPostForbiddenError, prepareChannelMessageInsert } from './channel-posting-policy.js'
import { listAnnouncementRecipients, persistAnnouncementAudience } from './announcement-audience.js'
import { findPendingAgentInvites, resolveAgentMentionsForSend,
  type ChannelAgent } from './message-agent-mentions.js'
import { enqueuePushDispatch } from '../queue/pgqueue.js'
import { claimSentMessageEmbedding, conversationTitleOrigin,
  type MessageEmbeddingRequest } from './message-inference-origin.js'
import { findMessageByClientKey, isDuplicateClientKey } from './message-send-idempotency.js'
export { messageEmbeddingForSender, type MessageEmbeddingRequest } from './message-inference-origin.js'

// ─── Message creation: a person's send ─────────────────────────────────────
//
// The one door for a message a *person* posts, with everything that makes such
// a send real: the idempotency key, structured-mention validation, durable
// notification intents, participate-to-follow and the "also send to #channel" copy.
// Messages the server authors on someone's behalf go through
// `system-authored-message.ts`, which states which of these it skips and why.

// Placeholder body for the "Also send to #channel" copy of an attachment-only
// reply (the copy never carries the attachments themselves).
const ATTACHMENT_ONLY_BROADCAST_CONTENT = 'Shared an attachment'

export type CreateThreadMessageResult =
  | {
      // The exact message this thread already holds for the caller's
      // idempotency key. A retried send lands here instead of creating a
      // second copy; the route replays the original response shape.
      kind: 'replayed'
      message: MessageWithReactions
    }
  | {
      kind: 'created'
      message: MessageWithReactions
      channelAgents: ChannelAgent[]
      // Metadata queued and explicit unavailable recipients; neither means delivered.
      notificationPreparation: Awaited<ReturnType<typeof prepareOriginalNotificationIntents>>
      // Agents @mentioned in the message that are not members of the channel.
      // They are NOT dispatched; the client offers to invite them.
      pendingAgentInvites: { id: string; name: string }[]
      // Structured agent mentions retained from the validated message.
      agentMentions?: AgentMention[]
      // Set when the message is a reply: the root id plus its post-bookkeeping
      // metadata, so the route can publish `message.reply.meta` without a
      // re-read.
      replyRoot?: { rootMessageId: string; metadata: ReplyRootMetadata }
      // Slack-parity "Also send to #channel": the top-level copy of a reply.
      broadcastMessage?: MessageWithReactions
      // Set only when this message named its conversation (the first top-level
      // user message in an agent thread still carrying the default title), so
      // the client can show the new name without a re-read. Additive: absent on
      // every other send.
      conversationTitle?: string
    }
  | {
      kind: 'thread_not_found'
    }
  | {
      // rootMessageId did not reference a top-level message in this thread.
      kind: 'invalid_root'
    }
  | {
      // A mention was not an agent identity the sender may address here.
      // Never treat client-provided ids as an authority.
      kind: 'invalid_agent_mention'
    }

export const createThreadMessage = async (
  prisma: PrismaClient,
  input: {
    content: string
    threadId: string
    userId: string
    rootMessageId?: string
    alsoSendToChannel?: boolean
    requiresConfirmation?: boolean
    agentMentions?: AgentMention[]
    /**
     * Set only by a route whose request is a signed-in person's composer send
     * (`POST /api/threads/:threadId/messages` and a conversation's opening
     * line). Stamped as `metadata.authorship`, the allowlist marker an
     * executor conversation lease carries on; a voice hand-off is written by
     * the voice model's tool call and leaves it unset.
     */
    authorship?: typeof PERSON_MESSAGE_AUTHORSHIP
    actorContext?: AuthorizedActionContext
    /**
     * Set only by the message route, for a person who can edit the board
     * writing in a ticket's work thread: stamped as `metadata.ticketWorkSteer`,
     * the mark a `ticket.work` run's conversation admits a person's words by,
     * with the `ticket-work.thread-message` job enqueued in the same
     * transaction (docs/standards/ticket-work.md → "The work thread").
     */
    ticketWorkSteer?: true
    clientMessageId?: string
    embedding?: MessageEmbeddingRequest
  },
): Promise<CreateThreadMessageResult> => {
  const original = await freshTeamAuthority()
  if (original.scope.principalKind !== 'user' || original.scope.principalId !== input.userId) {
    throw new ChannelPostForbiddenError('The original sender is unavailable')
  }
  // Idempotent send: the same key in the same thread is the same message. The
  // pre-check answers the common retry without a write; the unique index
  // `(thread_id, client_message_id)` is what makes two simultaneous attempts
  // resolve to one row, and the catch below turns that race into a replay.
  if (input.clientMessageId) {
    const existing = await findMessageByClientKey(
      prisma,
      input.threadId,
      input.clientMessageId,
    )
    if (existing) {
      await original.refresh()
      return { kind: 'replayed', message: existing }
    }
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
            select: { userId: true },
          },
          id: true,
          organizationId: true,
          teamId: true,
          project: { select: { channelRoot: true } },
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

  if (!thread || thread.channel.organizationId !== original.scope.organizationId
    || thread.channel.teamId !== original.scope.teamId) {
    return { kind: 'thread_not_found' }
  }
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
  const announcementRecipients = isAnnouncement && input.actorContext
    ? await listAnnouncementRecipients(prisma, thread.channel, input.actorContext, input.userId)
    : []

  const resolvedAgentMentions = await resolveAgentMentionsForSend(prisma, {
    channel: thread.channel,
    content: input.content,
    userId: input.userId,
    agentMentions: input.agentMentions,
  })
  if (resolvedAgentMentions.kind === 'invalid') return { kind: 'invalid_agent_mention' }
  const { agentMentions, channelAgents: resolvedChannelAgents,
    mentionedAgentIds } = resolvedAgentMentions

  // Resolve human + broadcast mentions on the inbound content. Agent mentions
  // are resolved below for engagement; here we record every mention class on
  // message.metadata.mentions so clients can highlight/notify deterministically.
  // Candidates are the channel's members, plus every active current-Team member
  // when the channel is open. A non-member of a private or protected channel is
  // never a candidate, so a send that did not invite them writes no alert, no
  // follow and no mention push for them.
  const openMentionCandidates = input.content.includes('@')
    ? await listOpenChannelMentionCandidates(prisma, thread.channel)
    : []
  const directory = await readCurrentTeamDirectory()
  const memberIds = new Set(thread.channel.members.map((member) => member.userId))
  const memberCandidates = directory.filter((member) => memberIds.has(member.userId))
    .map((member) => ({ userId: member.userId, displayName: member.displayName }))
  await original.refresh()
  const mentions = resolveMessageMentions(input.content, {
    members: mergeMentionCandidates(
      memberCandidates,
      openMentionCandidates,
    ),
  })

  const mergedMentions = {
    ...mentions,
    agentIds: mentionedAgentIds,
    ...(agentMentions.length > 0 ? { agentMentions } : {}),
  }
  // Built here from server-resolved facts only; no client metadata reaches a
  // row, so `authorship` cannot arrive from a request body.
  const authorship = input.authorship === PERSON_MESSAGE_AUTHORSHIP ? { authorship: input.authorship } : {}
  const messageMetadata = {
    mentions: mergedMentions,
    ...authorship,
    ...(input.ticketWorkSteer ? { [TICKET_WORK_STEER_METADATA_KEY]: true } : {}),
  } as Prisma.InputJsonValue

  // A steer in a ticket's work thread wakes the work through its own job,
  // written with the message so neither commits alone (ticket-work-thread.ts).
  const enqueueSteer = async (tx: Prisma.TransactionClient, messageId: string): Promise<void> => {
    if (!input.ticketWorkSteer) return
    await enqueueTicketWorkThreadMessage(tx, { organizationId: thread.channel.organizationId, messageId })
  }

  const prepareNotifications = (tx: Prisma.TransactionClient, messageId: string) =>
    isAnnouncement ? persistAnnouncementAudience(tx, {
      messageId, authorUserId: input.userId, recipients: announcementRecipients, mentionedUserIds: mentions.userIds,
    }) : prepareOriginalNotificationIntents(tx, {
      kind: 'mention', messageId, recipientUserIds: mentions.userIds.filter((userId) => userId !== input.userId),
    })

  let message: MessageWithReactions
  let notificationPreparation: Awaited<ReturnType<typeof prepareOriginalNotificationIntents>> = {
    preparedRecipientUserIds: [], unavailableRecipientUserIds: [],
  }
  let broadcastMessage: MessageWithReactions | undefined
  let conversationTitle: string | undefined
  let replyRoot: { rootMessageId: string; metadata: ReplyRootMetadata } | undefined

  if (input.rootMessageId) {
    const rootMessageId = input.rootMessageId
    // Reply path (#233): validate the root, create the reply, and apply the
    // root bookkeeping + follows in one transaction so concurrent replies
    // cannot lose counts and a failed validation creates nothing. Replies to
    // replies attach to the same root, so a root that is itself a reply is
    // rejected (one level deep). Tombstoned roots reject new replies.
    const txResult = await prisma.$transaction(async (tx) => {
      await original.refresh()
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
            } as Prisma.InputJsonValue,
          },
          include: messageInclude,
        })
        : undefined
      await claimSentMessageEmbedding(tx, input.embedding, created, thread.channel.organizationId)
      await enqueueSteer(tx, created.id)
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
      const notification = await prepareNotifications(tx, created.id)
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
      return {
        notificationPreparation: notification,
        broadcast,
        kind: 'created' as const,
        message: created,
        metadata,
      }
    }).catch(async (error: unknown) => {
      if (input.clientMessageId && isDuplicateClientKey(error)) {
        const won = await findMessageByClientKey(prisma, input.threadId, input.clientMessageId)
        if (won) return { kind: 'raced' as const, message: won }
      }
      throw error
    })
    if (txResult.kind === 'invalid_root') {
      return { kind: 'invalid_root' }
    }
    if (txResult.kind === 'raced') {
      return { kind: 'replayed', message: txResult.message }
    }
    message = txResult.message
    notificationPreparation = txResult.notificationPreparation
    broadcastMessage = txResult.broadcast
    replyRoot = { rootMessageId, metadata: txResult.metadata }
  } else {
    // Top-level posts atomically establish a follow and notification intents.
    const txResult = await prisma.$transaction(async (tx) => {
      await original.refresh()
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
      await claimSentMessageEmbedding(tx, input.embedding, created, thread.channel.organizationId)
      await enqueueSteer(tx, created.id)
      await followReplyThread(tx, {
        rootMessageId: created.id,
        // A direct mention is an explicit invitation into this reply
        // conversation just as it is for a reply. This keeps the durable
        // Threads inbox independent from whether its alert is later read.
        userIds: [input.userId, ...mentions.userIds],
      })
      const notification = await prepareNotifications(tx, created.id)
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
        thread: { agentId: thread.agentId, title: thread.title },
        threadId: input.threadId,
      })
      return {
        message: created,
        notificationPreparation: notification,
        conversationTitle: namedTitle,
        raced: null,
      }
    }).catch(async (error: unknown) => {
      if (input.clientMessageId && isDuplicateClientKey(error)) {
        const won = await findMessageByClientKey(prisma, input.threadId, input.clientMessageId)
        if (won) {
          return {
            notificationPreparation: { preparedRecipientUserIds: [], unavailableRecipientUserIds: [] },
            conversationTitle: undefined,
            message: won,
            raced: won,
          }
        }
      }
      throw error
    })
    if (txResult.raced) {
      await original.refresh()
      return { kind: 'replayed', message: txResult.raced }
    }
    message = txResult.message
    notificationPreparation = txResult.notificationPreparation
    conversationTitle = txResult.conversationTitle
  }

  const pendingAgentInvites = await findPendingAgentInvites(prisma, {
    channel: thread.channel,
    content: input.content,
    userId: input.userId,
    resolved: resolvedAgentMentions,
  })

  await original.refresh()
  return {
    kind: 'created',
    message,
    channelAgents: resolvedChannelAgents,
    notificationPreparation,
    pendingAgentInvites,
    ...(agentMentions.length > 0 ? { agentMentions } : {}),
    ...(replyRoot ? { replyRoot } : {}),
    ...(broadcastMessage ? { broadcastMessage } : {}),
    ...(conversationTitle ? { conversationTitle } : {}),
  }
}

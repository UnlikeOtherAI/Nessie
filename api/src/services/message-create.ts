import { Prisma } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'
import {
  applyReplyBookkeeping,
  createMentionUserAlerts,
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
import { findPendingAgentInvites, resolveAgentMentionsForSend } from './message-agent-mentions.js'
import { appendHumanMessageLearning, structuralLearningAgentIds } from './message-learning-capture.js'
import { claimSentMessageEmbedding, conversationTitleOrigin,
  type CreateThreadMessageResult, type MessageEmbeddingRequest } from './message-send-context.js'
export { messageEmbeddingForSender } from './message-send-context.js'
export type { CreateThreadMessageResult, MessageEmbeddingRequest } from './message-send-context.js'

import { enqueuePushDispatch } from '../queue/pgqueue.js'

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

// The message a previous attempt with this idempotency key created, if any.
const findMessageByClientKey = async (
  prisma: PrismaClient,
  threadId: string,
  clientMessageId: string,
): Promise<MessageWithReactions | null> =>
  prisma.message.findFirst({
    where: { threadId, clientMessageId },
    include: messageInclude,
  })

// Two attempts of the same send can race past the pre-check; the unique index
// `(thread_id, client_message_id)` then rejects the loser, and the losing
// attempt replays the winner's row rather than surfacing a conflict a person
// would read as "your message failed".
const isDuplicateClientKey = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'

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
            select: {
              user: { select: { id: true, displayName: true } },
            },
          },
          id: true,
          organizationId: true,
          teamId: true,
          organization: { select: { externalOrgId: true } },
          team: { select: { externalTeamId: true } },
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

  if (!thread) {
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
  // Candidates are the channel's members, plus every active organisation member
  // when the channel is open. A non-member of a private or protected channel is
  // never a candidate, so a send that did not invite them writes no alert, no
  // follow and no mention push for them.
  const openMentionCandidates = input.content.includes('@')
    ? await listOpenChannelMentionCandidates(prisma, thread.channel)
    : []
  const mentions = resolveMessageMentions(input.content, {
    members: mergeMentionCandidates(
      thread.channel.members.map((m) => ({
        userId: m.user.id,
        displayName: m.user.displayName,
      })),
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

  const learningAgentIds = structuralLearningAgentIds(thread.agentId, resolvedChannelAgents, input.userId)
  const captureLearning = (tx: Prisma.TransactionClient, created: MessageWithReactions) =>
    appendHumanMessageLearning(tx, { actorContext: input.actorContext, authorship: input.authorship,
      agentIds: learningAgentIds, message: created, threadId: input.threadId,
      userId: input.userId, organizationId: thread.channel.organizationId,
      teamId: thread.channel.teamId, visibility: thread.channel.visibility })

  let message: MessageWithReactions
  let alertedUserIds: string[] = []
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
      await captureLearning(tx, created)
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
      const alerted = isAnnouncement ? await persistAnnouncementAudience(tx, {
        organizationId: thread.channel.organizationId,
        messageId: created.id,
        threadId: input.threadId,
        rootMessageId,
        channelId: thread.channel.id,
        authorUserId: input.userId,
        recipients: announcementRecipients,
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
      return {
        alertedUserIds: alerted,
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
    alertedUserIds = txResult.alertedUserIds
    broadcastMessage = txResult.broadcast
    replyRoot = { rootMessageId, metadata: txResult.metadata }
  } else {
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
      await captureLearning(tx, created)
      await claimSentMessageEmbedding(tx, input.embedding, created, thread.channel.organizationId)
      await enqueueSteer(tx, created.id)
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
        recipients: announcementRecipients,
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
        thread: { agentId: thread.agentId, title: thread.title },
        threadId: input.threadId,
      })
      return {
        message: created,
        alertedUserIds: alerted,
        conversationTitle: namedTitle,
        raced: null,
      }
    }).catch(async (error: unknown) => {
      if (input.clientMessageId && isDuplicateClientKey(error)) {
        const won = await findMessageByClientKey(prisma, input.threadId, input.clientMessageId)
        if (won) {
          return {
            alertedUserIds: [] as string[],
            conversationTitle: undefined,
            message: won,
            raced: won,
          }
        }
      }
      throw error
    })
    if (txResult.raced) {
      return { kind: 'replayed', message: txResult.raced }
    }
    message = txResult.message
    alertedUserIds = txResult.alertedUserIds
    conversationTitle = txResult.conversationTitle
  }

  const pendingAgentInvites = await findPendingAgentInvites(prisma, {
    channel: thread.channel,
    content: input.content,
    userId: input.userId,
    resolved: resolvedAgentMentions,
  })

  return {
    kind: 'created',
    message,
    channelAgents: resolvedChannelAgents,
    learningAgentIds,
    alertedUserIds,
    pendingAgentInvites,
    ...(agentMentions.length > 0 ? { agentMentions } : {}),
    ...(replyRoot ? { replyRoot } : {}),
    ...(broadcastMessage ? { broadcastMessage } : {}),
    ...(conversationTitle ? { conversationTitle } : {}),
  }
}

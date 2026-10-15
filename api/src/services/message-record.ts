import { parseAgentId, parseThreadId, parseUserId } from '@nessie/schemas'
import type { MessageWithReactions } from '@nessie/team-admin'
import type { ThreadMessageRecord } from '../contracts/messaging.js'
import { neutralMessageAuthor } from './message-author-display.js'

/** Product facts and neutral author references; human display is viewer-scoped. */
export const mapThreadMessageRecord = (
  message: MessageWithReactions,
  // Omitted when the caller genuinely cannot know: the client then falls back
  // to fetching the attachment list, so a real attachment is never hidden.
  attachmentCount?: number,
  // True when the caller does not satisfy this message's disclosure basis. The
  // row is still returned — the client renders a placeholder — but never its
  // content. Withholding the row entirely would leave an unexplained gap.
  withheld = false,
  // Whether the caller satisfies the basis *directly*, rather than through a
  // grant someone gave them. Only a direct reader may share onward: a grant
  // recipient's share is refused by the server anyway, so offering them the
  // control was an affordance that could only fail. Defaults true for callers
  // that cannot distinguish, which is the pre-existing behaviour.
  readableWithoutGrant = true,
  // A private-conversation reply is shareable only by its original author, and
  // nothing is shareable in a room whose one reader is this viewer
  // (`isSoleReader`): there is nobody else to share it with.
  viewerMayShare = true,
): ThreadMessageRecord => ({
  attachmentCount: withheld ? 0 : attachmentCount,
  ...(withheld
    ? { restricted: true as const }
    : message.basisScopes.length > 0 && readableWithoutGrant && viewerMayShare
      // Readable on their own entitlement, and drew on restricted sources — so
      // this reader is the one who can share it. Private material offers no
      // standing rule.
      ? {
          restrictedSources: true as const,
          canShareStanding: message.disclosureSources.length === 0
            && !message.basisScopes.some((s) => s.scopeType === 'user'),
        }
      : {}),
  id: message.id,
  threadId: parseThreadId(message.threadId),
  agentId: message.agentId ? parseAgentId(message.agentId) : undefined,
  onBehalfOfUserId: message.onBehalfOfUserId ?? undefined,
  userId: message.userId ? parseUserId(message.userId) : undefined,
  author: message.userId ? neutralMessageAuthor(message.userId) : undefined,
  role: message.role,
  isAnnouncement: message.isAnnouncement,
  requiresConfirmation: message.requiresConfirmation,
  // Soft-deleted rows are returned as tombstones — content is already blanked
  // at delete time, but never surface stale content even if that changes.
  // A withheld message is the same shape: the row exists, the content does not.
  content: message.deletedAt || withheld ? '' : message.content,
  createdAt: message.createdAt.toISOString(),
  // Reply threads (#233): set on replies; the materialized reply metadata is
  // carried on root messages.
  rootMessageId: message.rootMessageId ?? undefined,
  replyCount: message.replyCount,
  lastReplyAt: message.lastReplyAt ? message.lastReplyAt.toISOString() : undefined,
  editedAt: message.editedAt ? message.editedAt.toISOString() : null,
  deletedAt: message.deletedAt ? message.deletedAt.toISOString() : null,
  // Metadata is derived from the content it accompanies — tool activity, watch
  // status text, run-stop reasons, document references, embed ids — and the
  // admin renders cards from it *outside* the placeholder branch, including an
  // actionable Continue button. A withheld row carries none of it.
  metadata:
    !withheld
    && message.metadata
    && typeof message.metadata === 'object'
    && !Array.isArray(message.metadata)
      ? (message.metadata as Record<string, unknown>)
      : undefined,
  // The social envelope names people, not just volume: who reacted to material
  // you cannot read, and who is in the sub-conversation about it. `replyCount`
  // and `lastReplyAt` stay — replies carry their own basis and are gated
  // independently, so a reader may well be entitled to some of them, and a
  // placeholder that admits a conversation exists is honest.
  replyParticipantIds: withheld ? [] : message.replyParticipantIds,
  reactions: withheld ? [] : message.reactions.map((r) => ({
    id: r.id,
    messageId: r.messageId,
    agentId: r.agentId ? parseAgentId(r.agentId) : undefined,
    onBehalfOfUserId: r.onBehalfOfUserId ?? undefined,
    userId: r.userId ? parseUserId(r.userId) : undefined,
    emoji: r.emoji,
    createdAt: r.createdAt.toISOString(),
  })),
})

export const mapMessageRecord = (
  message: MessageWithReactions,
  attachmentCount?: number,
): ThreadMessageRecord => mapThreadMessageRecord(message, attachmentCount)

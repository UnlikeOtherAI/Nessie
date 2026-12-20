import type { ThreadMessageRecord } from '../../../lib/api-client'
import type { ComposerDraft } from './composer-draft'

const CLOCK_SKEW_TOLERANCE_MS = 5_000

/**
 * Whether an unconfirmed send attempt stored in a composer draft has already
 * landed in the server-loaded messages for this thread or reply thread.
 *
 * Prefers the exact `clientMessageId` echoed by the API on the author's own
 * messages. Falls back to matching exact author, thread/reply target, and body
 * (or attachment count for attachment-only posts) created at or after the
 * attempt's `startedAt` when `clientMessageId` is absent on the loaded record.
 *
 * Never reconciles while pending direct-copy DMs remain unconfirmed.
 */
export const isSendAttemptConfirmedInMessages = ({
  attempt,
  attachmentCount,
  currentUserId,
  draftText,
  messages,
  threadId,
}: {
  attempt: NonNullable<ComposerDraft['sendAttempt']>
  attachmentCount: number
  currentUserId: string | undefined
  draftText: string
  messages: readonly ThreadMessageRecord[]
  threadId: string | undefined
}): boolean => {
  if (attempt.directCopies && attempt.directCopies.length > 0) return false
  const expectedRootId = attempt.extras.rootMessageId ?? null
  const expectedThreadId = attempt.threadId ?? threadId
  const expectedContent = (attempt.content ?? draftText).trim()
  const startedAtMs = attempt.startedAt ? Date.parse(attempt.startedAt) : Number.NaN

  for (const message of messages) {
    if (message.deletedAt || message.role !== 'user') continue
    if (expectedThreadId && message.threadId !== expectedThreadId) continue
    if ((message.rootMessageId ?? null) !== expectedRootId) continue
    if (message.clientMessageId) {
      if (message.clientMessageId === attempt.clientMessageId) return true
      continue
    }
    if (!currentUserId || message.userId !== currentUserId) continue
    if (Number.isNaN(startedAtMs)) continue
    const createdAtMs = Date.parse(message.createdAt)
    if (Number.isNaN(createdAtMs) || createdAtMs < startedAtMs - CLOCK_SKEW_TOLERANCE_MS) continue
    if (expectedContent.length > 0) {
      if (message.content.trim() === expectedContent) return true
    } else if (attachmentCount > 0 && (message.attachmentCount ?? 0) >= attachmentCount) {
      return true
    }
  }

  return false
}

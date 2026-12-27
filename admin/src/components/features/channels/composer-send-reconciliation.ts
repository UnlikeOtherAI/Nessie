import type { ThreadMessageRecord } from '../../../lib/api-client'
import type { ComposerDraft } from './composer-draft'

/**
 * The thread feed echoes the exact send key on the author's readable messages.
 * Other replies can have identical text, file counts and timestamps. When a row
 * has no key, keep the draft available for an idempotent retry.
 */
export const isSendAttemptConfirmedInMessages = ({
  attempt,
  currentUserId,
  messages,
  threadId,
}: {
  attempt: NonNullable<ComposerDraft['sendAttempt']>
  currentUserId: string | undefined
  messages: readonly ThreadMessageRecord[]
  threadId: string | undefined
}): boolean => {
  if (!currentUserId || attempt.directCopies?.length) return false
  const expectedRootId = attempt.extras.rootMessageId ?? null
  const expectedThreadId = attempt.threadId ?? threadId
  return messages.some((message) =>
    !message.deletedAt && !message.restricted && message.role === 'user'
    && (message.userId ?? message.author?.id) === currentUserId
    && message.threadId === expectedThreadId
    && (message.rootMessageId ?? null) === expectedRootId
    && message.clientMessageId === attempt.clientMessageId)
}

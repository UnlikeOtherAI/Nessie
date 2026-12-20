import { useEffect, type MutableRefObject } from 'react'
import type { ThreadMessageRecord } from '../../../lib/api-client'
import type { ComposerDraft } from './composer-draft'
import { isSendAttemptConfirmedInMessages } from './composer-send-reconciliation'

interface UseComposerSendReconciliationParams {
  activeThreadId: string | undefined
  attachmentCount: number
  currentUserId: string | undefined
  draftText: string
  isDeliveringCurrentAttempt: boolean
  isSendPending: boolean
  loadedMessages: readonly ThreadMessageRecord[] | undefined
  onConfirmed: (clientMessageId: string) => void
  sendInFlightRef: MutableRefObject<boolean>
  unresolvedAttempt: ComposerDraft['sendAttempt']
}

/**
 * Reconciles a stored unconfirmed send attempt against server-loaded messages
 * after a reload so a message that already landed clears its stale retry banner.
 */
export const useComposerSendReconciliation = ({
  activeThreadId,
  attachmentCount,
  currentUserId,
  draftText,
  isDeliveringCurrentAttempt,
  isSendPending,
  loadedMessages,
  onConfirmed,
  sendInFlightRef,
  unresolvedAttempt,
}: UseComposerSendReconciliationParams): boolean => {
  const reconciled = Boolean(
    unresolvedAttempt
    && !isDeliveringCurrentAttempt
    && !isSendPending
    && loadedMessages?.length
    && isSendAttemptConfirmedInMessages({
      attempt: unresolvedAttempt,
      attachmentCount,
      currentUserId,
      draftText,
      messages: loadedMessages,
      threadId: activeThreadId,
    }),
  )

  useEffect(() => {
    if (!reconciled || !unresolvedAttempt || sendInFlightRef.current) return
    onConfirmed(unresolvedAttempt.clientMessageId)
  }, [onConfirmed, reconciled, sendInFlightRef, unresolvedAttempt])

  return reconciled
}

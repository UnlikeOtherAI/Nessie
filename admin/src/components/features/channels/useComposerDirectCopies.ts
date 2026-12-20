import { useCallback, type Dispatch, type SetStateAction } from 'react'
import { useOpenDm } from '../../../facades/channels/hooks'
import { useSendMessageToThread } from '../../../facades/messages/hooks'
import type { ComposerDraft } from './composer-draft'

type DirectCopiesResult =
  | { ok: true }
  | { ok: false; aborted: true }
  | { ok: false; aborted: false; error: unknown }

/**
 * Delivers independent person-to-person DM copies after a room message posts,
 * retiring each recipient from the stored send attempt as it lands.
 */
export const useComposerDirectCopies = ({
  flushDraft,
  setDraft,
}: {
  flushDraft: () => Promise<void>
  setDraft: Dispatch<SetStateAction<ComposerDraft>>
}) => {
  const openDm = useOpenDm()
  const sendDirect = useSendMessageToThread()

  return useCallback(
    async ({
      attemptText,
      clientMessageId,
      directCopies,
      isCurrentAttempt,
    }: {
      attemptText: string
      clientMessageId: string
      directCopies: ReadonlyArray<{ userId: string; clientMessageId: string }>
      isCurrentAttempt: () => boolean
    }): Promise<DirectCopiesResult> => {
      try {
        for (const copy of directCopies) {
          if (!isCurrentAttempt()) return { ok: false, aborted: true }
          const dm = await openDm.mutateAsync(copy.userId)
          if (!isCurrentAttempt()) return { ok: false, aborted: true }
          await sendDirect.mutateAsync({
            threadId: dm.defaultThreadId,
            content: attemptText,
            clientMessageId: copy.clientMessageId,
            directTextRecipientId: copy.userId,
          })
          if (!isCurrentAttempt()) return { ok: false, aborted: true }
          setDraft((current) => {
            const attempt = current.sendAttempt
            if (attempt?.clientMessageId !== clientMessageId) return current
            return {
              ...current,
              sendAttempt: {
                ...attempt,
                directCopies: attempt.directCopies?.filter((recipient) => recipient.userId !== copy.userId),
              },
            }
          })
          await flushDraft()
        }
        return isCurrentAttempt() ? { ok: true } : { ok: false, aborted: true }
      } catch (error) {
        return { ok: false, aborted: false, error }
      }
    },
    [flushDraft, openDm, sendDirect, setDraft],
  )
}

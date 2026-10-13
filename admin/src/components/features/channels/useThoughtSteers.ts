import { useCallback, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSendMessage } from '../../../facades/messages/hooks'
import { threadKeys } from '../../../facades/threads/keys'
import type { ThoughtSteerHandlers } from './feed-steering'
import type { LocalSteer } from './thought-timeline'

export type SteerToChatState = 'sending' | 'sent' | 'failed'

/**
 * The thought-process dialog's own record of the steers it sent — drawn the
 * moment Send is pressed, and kept when the run ends under its composer — and
 * of "Send to the chat" for a steer the run never read. That posts the words
 * into the run's exchange through the conversation composer's send, keyed by
 * the steer's id, so a repeated send is the same message. This hook covers
 * the in-flight press; the timeline reads the server's durable receipt to
 * keep "Sent to the chat" after the dialog is reopened or the page reloads.
 */
export const useThoughtSteers = (threadId: string | undefined, rootMessageId: string | null, runId: string) => {
  const queries = useQueryClient()
  const [local, setLocal] = useState<LocalSteer[]>([])
  const steers = useMemo<ThoughtSteerHandlers>(() => ({
    failed: (id) => setLocal((current) => current.filter((steer) => steer.id !== id)),
    refused: ({ content, id }) => setLocal((current) => [
      ...current.filter((steer) => steer.id !== id),
      { content, createdAt: new Date().toISOString(), id, refused: true },
    ]),
    sending: ({ content, id }) => setLocal((current) => current.some((steer) => steer.id === id)
      ? current
      : [...current, { content, createdAt: new Date().toISOString(), id, refused: false }]),
  }), [])

  const { mutateAsync: send } = useSendMessage(threadId)
  const [chat, setChat] = useState<Record<string, SteerToChatState>>({})
  const sendToChat = useCallback((steer: { content: string; id: string }) => {
    setChat((current) => ({ ...current, [steer.id]: 'sending' }))
    send({ clientMessageId: steer.id, content: steer.content, ...(rootMessageId ? { rootMessageId } : {}) }).then(
      () => {
        setChat((current) => ({ ...current, [steer.id]: 'sent' }))
        void queries.invalidateQueries({ queryKey: threadKeys.runThinking(threadId, runId) })
      },
      () => setChat((current) => ({ ...current, [steer.id]: 'failed' })),
    )
  }, [queries, rootMessageId, runId, send, threadId])

  return { chat, local, sendToChat, steers }
}

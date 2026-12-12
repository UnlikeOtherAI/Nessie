import { useCallback, useEffect, useRef } from 'react'

import { useCommsTypingSignal } from '../../../facades/comms/hooks'
import { typingStep, type TypingState } from './customer-typing'

/**
 * Sends the typing bubble for one conversation's reply. Only an edit the
 * person makes puts it up — a draft restored on opening is not typing — and
 * a change of stream, mode or conversation, sending, or leaving takes it
 * down. `streamId` is the stream the reply would go to while the bubble is
 * allowed there (`typingAllowed`), else null.
 */
export const useCustomerTyping = (conversationId: string, streamId: string | null) => {
  const signal = useCommsTypingSignal(conversationId)
  const state = useRef<TypingState>(null)
  const apply = useCallback((draft: { streamId: string | null; hasText: boolean }) => {
    const step = typingStep(state.current, draft, Date.now())
    state.current = step.state
    for (const next of step.signals) signal(next)
  }, [signal])
  const stop = useCallback(() => apply({ streamId: null, hasText: false }), [apply])

  useEffect(() => {
    if (state.current && state.current.streamId !== streamId) stop()
  }, [stop, streamId])
  useEffect(() => stop, [stop])

  return {
    /** The person changed the reply's text. */
    edited: (body: string) => apply({ streamId, hasText: body.trim().length > 0 }),
    /** The reply is being sent: Meta clears the bubble when it arrives, and this says so at once. */
    stop,
  }
}

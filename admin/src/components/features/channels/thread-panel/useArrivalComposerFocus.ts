import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { whenStackSettled } from '../../../../navigation/transition-state'
import { readFocusComposerIntent } from '../../../../facades/agents/conversations/conversation-intent'

/**
 * Puts the caret in the reply composer when the panel was opened to write in
 * it — the main chat's "Open thread" row (`focusComposerState`, the same
 * one-shot arrival fact a new conversation uses). Once per arrival, and only
 * after the stack has settled: on a phone the reply thread is a pushed screen
 * whose settle focuses its heading, which would otherwise take the caret back.
 */
export const useArrivalComposerFocus = (focus: () => void, ready: boolean): void => {
  const location = useLocation()
  const wanted = readFocusComposerIntent(location.state)
  const handledArrival = useRef<string | null>(null)
  const focusRef = useRef(focus)
  focusRef.current = focus

  useEffect(() => {
    if (!wanted || !ready || handledArrival.current === location.key) return
    handledArrival.current = location.key
    void whenStackSettled().then(() => window.requestAnimationFrame(() => focusRef.current()))
  }, [location.key, ready, wanted])
}

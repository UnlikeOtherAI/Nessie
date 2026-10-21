import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent } from 'react'

/** Preserve semantic focus when a leading date becomes an interior history row. */
export const useFeedDateFocus = (scopeKey: string) => {
  const dateFocusRef = useRef<HTMLDivElement>(null)
  const [focus, setFocus] = useState<{ scope: string; key: string } | null>(null)
  const focusedDateKey = focus?.scope === scopeKey ? focus.key : null
  const remember = useCallback((target: EventTarget | null) => {
    const key = target instanceof Element && dateFocusRef.current?.contains(target) ? target.closest<HTMLElement>('[data-feed-date-key]')?.dataset.feedDateKey : null
    setFocus((current) => key ? current?.scope === scopeKey && current.key === key ? current : { scope: scopeKey, key }
      : null)
  }, [scopeKey])
  useLayoutEffect(() => {
    setFocus((current) => current?.scope === scopeKey ? current : null)
  }, [scopeKey])
  useEffect(() => {
    if (!focusedDateKey) return
    const moved = (event: Event) => remember(event.target)
    document.addEventListener('focusin', moved)
    document.addEventListener('pointerdown', moved)
    return () => {
      document.removeEventListener('focusin', moved)
      document.removeEventListener('pointerdown', moved)
    }
  }, [focusedDateKey, remember])
  useLayoutEffect(() => {
    if (!focusedDateKey || document.activeElement !== document.body) return
    dateFocusRef.current?.querySelector<HTMLElement>(`[data-feed-date-key="${CSS.escape(focusedDateKey)}"]`)
      ?.focus({ preventScroll: true })
  })
  return { dateFocusRef, focusedDateKey,
    onDateFocusCapture: (event: FocusEvent<HTMLElement>) => remember(event.target) }
}

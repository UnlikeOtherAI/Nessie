import { useLayoutEffect, useRef } from 'react'

/** One chat scroll policy for individual conversations and sender histories. */
export const useCommsChatScroll = (identity: string, contentVersion: unknown) => {
  const scroller = useRef<HTMLDivElement | null>(null)
  const content = useRef<HTMLDivElement | null>(null)
  const previousHeight = useRef<number | null>(null)
  const prependPending = useRef(false)
  const rendered = useRef<string | null>(null)
  const nearBottom = useRef(true)
  useLayoutEffect(() => {
    const element = scroller.current
    if (!element) return
    if (rendered.current !== identity) {
      rendered.current = identity
      previousHeight.current = null
      nearBottom.current = true
      element.scrollTop = element.scrollHeight
    } else if (previousHeight.current !== null) {
      element.scrollTop += element.scrollHeight - previousHeight.current
      previousHeight.current = prependPending.current ? element.scrollHeight : null
    } else if (nearBottom.current) element.scrollTop = element.scrollHeight
  }, [identity, contentVersion])
  useLayoutEffect(() => {
    const element = scroller.current
    if (!element || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => {
      if (nearBottom.current && previousHeight.current === null) element.scrollTop = element.scrollHeight
    })
    observer.observe(element)
    if (content.current) observer.observe(content.current)
    return () => observer.disconnect()
  }, [identity, contentVersion])
  return { scroller, content, previousHeight, prependPending,
    scrollToBottom: () => {
      nearBottom.current = true
      if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight
    },
    onScroll: () => {
    const element = scroller.current
    if (element) nearBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 72
  } }
}

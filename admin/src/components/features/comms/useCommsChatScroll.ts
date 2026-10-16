import { virtualTranscriptFor } from '../../../lib/virtual-transcript'
import { useLayoutEffect, useRef, useState } from 'react'

/** One chat scroll policy for individual conversations and sender histories. */
export const useCommsChatScroll = (identity: string, contentVersion: unknown) => {
  const scroller = useRef<HTMLDivElement | null>(null)
  const content = useRef<HTMLDivElement | null>(null)
  const previousHeight = useRef<number | null>(null)
  const prependPending = useRef(false)
  const [pagingVersion, setPagingVersion] = useState(0)
  const rendered = useRef<string | null>(null)
  const nearBottom = useRef(true)
  useLayoutEffect(() => {
    const element = scroller.current
    if (!element) return
    if (virtualTranscriptFor(element)) {
      previousHeight.current = null
      return
    }
    if (rendered.current !== identity) {
      rendered.current = identity
      previousHeight.current = null
      nearBottom.current = true
      element.scrollTop = element.scrollHeight
    } else if (previousHeight.current !== null) {
      element.scrollTop += element.scrollHeight - previousHeight.current
      previousHeight.current = prependPending.current ? element.scrollHeight : null
    } else if (nearBottom.current) element.scrollTop = element.scrollHeight
  }, [identity, contentVersion, pagingVersion])
  useLayoutEffect(() => {
    const element = scroller.current
    if (!element || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => {
      if (!virtualTranscriptFor(element) && nearBottom.current && previousHeight.current === null) {
        element.scrollTop = element.scrollHeight
      }
    })
    observer.observe(element)
    if (content.current) observer.observe(content.current)
    return () => observer.disconnect()
  }, [identity, contentVersion])
  return { scroller, content,
    startPrepend: () => {
      if (scroller.current) previousHeight.current = scroller.current.scrollHeight
      prependPending.current = true
    },
    finishPrepend: () => {
      prependPending.current = false
      // Commit the final height adjustment even when the query resolves before React renders its page.
      setPagingVersion((version) => version + 1)
    },
    scrollToBottom: () => {
      nearBottom.current = true
      if (scroller.current) {
        const transcript = virtualTranscriptFor(scroller.current)
        if (transcript) transcript.scrollToEnd()
        else scroller.current.scrollTop = scroller.current.scrollHeight
      }
    },
    onScroll: () => {
    const element = scroller.current
    if (element) nearBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 72
  } }
}

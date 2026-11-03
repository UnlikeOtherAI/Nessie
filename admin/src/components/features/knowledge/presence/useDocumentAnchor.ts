import { useEffect, useRef, useState } from 'react'
import type { CollabLocation } from '@nessie/schemas'
import {
  createIdleTracker,
  headingIndexAtLine,
  sectionAnchorAt,
} from '../../../../lib/collaboration-presence/document-anchor'
import { usePanePresent } from '../../../shared/presence/usePanePresent'
import { findScrollParent, headingIndexBefore, readHeadings } from './document-headings'

/**
 * The sender's side of a document's presence: where *this* pane is.
 *
 * Reader: the last heading above the top third of the scroll viewport,
 * re-read on scroll through a 100 ms throttle. Editor: the heading above the
 * caret's block when the selection is in the body, else the same viewport
 * rule — both are walks over the body's heading sequence, never a reading of
 * what the text says. 60 s without input in a visible tab is `idle`; any
 * input brings the mode back.
 */

const SCROLL_THROTTLE_MS = 100
const IDLE_CHECK_MS = 5_000
const INPUT_EVENTS = ['keydown', 'pointerdown', 'wheel', 'touchstart', 'scroll'] as const

export type DocumentAnchorInput = {
  container: HTMLElement | null
  mode: 'viewing' | 'editing'
}

export const useDocumentAnchor = ({ container, mode }: DocumentAnchorInput):
  Pick<CollabLocation, 'mode' | 'anchor'> | null => {
  const [anchor, setAnchor] = useState<CollabLocation['anchor'] | null>(null)
  const [idle, setIdle] = useState(false)
  const anchorKey = useRef<string>('')
  // A detached copy or a covered layer is not where the person is.
  const present = usePanePresent(container)

  useEffect(() => {
    if (!container || !present) return undefined
    const scroller = findScrollParent(container)
    const viewportLine = (): number => {
      const bodyTop = container.getBoundingClientRect().top
      const frame = scroller ? scroller.getBoundingClientRect() : { top: 0, height: window.innerHeight }
      return frame.top + frame.height / 3 - bodyTop
    }
    const read = (): void => {
      const headings = readHeadings(container)
      let index = -1
      if (mode === 'editing') {
        const selection = container.ownerDocument.getSelection()
        const node = selection?.anchorNode ?? null
        if (node && container.contains(node)) index = headingIndexBefore(headings, node)
      }
      if (index < 0) index = headingIndexAtLine(headings, viewportLine())
      const next = sectionAnchorAt(headings, index)
      const key = JSON.stringify(next)
      if (key === anchorKey.current) return
      anchorKey.current = key
      setAnchor(next)
    }
    let pending: ReturnType<typeof setTimeout> | null = null
    const schedule = (): void => {
      if (pending) return
      pending = setTimeout(() => { pending = null; read() }, SCROLL_THROTTLE_MS)
    }
    read()
    const scrollTarget: EventTarget = scroller ?? window
    scrollTarget.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    const doc = container.ownerDocument
    if (mode === 'editing') doc.addEventListener('selectionchange', schedule)
    // The body itself changes under the reader (a newer save) and the editor
    // (typing); the heading sequence is re-read when it does.
    const mutations = new MutationObserver(schedule)
    mutations.observe(container, { childList: true, subtree: true, characterData: true })
    return () => {
      if (pending) clearTimeout(pending)
      scrollTarget.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      doc.removeEventListener('selectionchange', schedule)
      mutations.disconnect()
    }
  }, [container, mode, present])

  useEffect(() => {
    if (!container || typeof document === 'undefined') return undefined
    const tracker = createIdleTracker()
    const onInput = (): void => {
      tracker.activity()
      setIdle(false)
    }
    for (const name of INPUT_EVENTS) document.addEventListener(name, onInput, { capture: true, passive: true })
    const check = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      if (tracker.isIdle()) setIdle(true)
    }, IDLE_CHECK_MS)
    return () => {
      for (const name of INPUT_EVENTS) document.removeEventListener(name, onInput, { capture: true })
      clearInterval(check)
    }
  }, [container])

  if (!container || !present) return null
  return { mode: idle ? 'idle' : mode, anchor }
}

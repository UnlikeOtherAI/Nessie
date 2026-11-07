import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'

import { useResizeHandleReveal } from '../../hooks/useResizeHandleReveal'
import { useViewport } from '../../hooks/useViewport'
import { useSiteAgentSeparator } from '../../hooks/useSiteAgentSeparator'
import { ColumnResizeHandle } from '../primitives/ColumnResizeHandle'

const KEYBOARD_RESIZE_STEP = 16

export type ColumnEdgeResize = {
  width: number
  min: number
  max: number
  /**
   * `commit` is false for drag frames and true once an interaction ends — the
   * pointer released or a key pressed — which is when a caller persists.
   */
  onResize: (width: number, commit: boolean) => void
}

type ColumnEdgeResizerProps = ColumnEdgeResize & {
  /** `end` sits on the column's trailing edge and grows it rightward; `start` the reverse. */
  edge: 'end' | 'start'
  label: string
}

/**
 * The shared resize pill for a page's own column — the Clients queue, the
 * customer context beside a conversation — with the section sidebar's
 * behaviour: pointer and touch drag coalesced per frame, arrow keys step,
 * Home/End jump, and on a touch screen the pill is revealed by a touch and
 * put away again (`useResizeHandleReveal`). Its host must be `relative` and
 * must not clip it: the separator overhangs the column edge.
 */
export const ColumnEdgeResizer = ({ edge, label, max, min, onResize, width }: ColumnEdgeResizerProps) => {
  const [isResizing, setIsResizing] = useState(false)
  const { capabilities: { coarsePointer } } = useViewport()
  const { hideHandle, isHandleRevealed, revealHandle, scheduleHandleHide } = useResizeHandleReveal(coarsePointer)
  // Tears down an in-progress drag if the column unmounts mid-drag.
  const cleanup = useRef<(() => void) | null>(null)
  const separator = useRef<HTMLDivElement | null>(null)
  useEffect(() => () => cleanup.current?.(), [])

  const direction = edge === 'end' ? 1 : -1
  const clamp = (value: number): number => Math.round(Math.min(max, Math.max(min, value)))
  useSiteAgentSeparator(separator, { value: width, min, max, unit: 'pixels', enabled: !isResizing,
    resize: (next) => onResize(clamp(next), true) })

  const startResize = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    // Keep receiving the gesture when it crosses the assistant's iframe.
    event.currentTarget.setPointerCapture(event.pointerId)
    revealHandle()
    setIsResizing(true)
    const startX = event.clientX
    const startWidth = width
    let lastWidth = startWidth
    let cancelled = false

    let frame: number | undefined
    let pendingClientX: number | null = null
    const flush = () => {
      frame = undefined
      if (pendingClientX === null) return
      const clientX = pendingClientX
      pendingClientX = null
      lastWidth = clamp(startWidth + direction * (clientX - startX))
      onResize(lastWidth, false)
    }
    const move = (moveEvent: globalThis.PointerEvent) => {
      pendingClientX = moveEvent.clientX
      if (frame === undefined) frame = requestAnimationFrame(flush)
    }
    // Every termination — pointerup, pointercancel, window blur, unmount —
    // restores the body cursor and selection and keeps the last width.
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
      if (frame !== undefined) cancelAnimationFrame(frame)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      if (!cancelled) flush()
      onResize(lastWidth, true)
      setIsResizing(false)
      if (cancelled) hideHandle()
      else scheduleHandleHide()
      cleanup.current = null
    }
    const cancel = () => {
      cancelled = true
      stop()
    }

    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
    cleanup.current = cancel
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }

  const resizeWithKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null
    if (event.key === 'ArrowRight') next = width + direction * KEYBOARD_RESIZE_STEP
    if (event.key === 'ArrowLeft') next = width - direction * KEYBOARD_RESIZE_STEP
    if (event.key === 'Home') next = min
    if (event.key === 'End') next = max
    if (next === null) return
    event.preventDefault()
    onResize(clamp(next), true)
  }

  return (
    <div
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemax={max}
      aria-valuemin={min}
      aria-valuenow={width}
      className={[
        'column-resize-control column-edge-resize-control',
        isResizing ? 'is-resizing' : '',
        isHandleRevealed ? 'is-revealed' : '',
      ].filter(Boolean).join(' ')}
      data-edge={edge}
      onBlur={() => !isResizing && hideHandle()}
      onFocus={revealHandle}
      onKeyDown={resizeWithKeyboard}
      onPointerDown={startResize}
      onPointerEnter={revealHandle}
      onPointerLeave={() => !isResizing && !coarsePointer && hideHandle()}
      role="separator"
      ref={separator}
      tabIndex={0}
    >
      <ColumnResizeHandle />
    </div>
  )
}

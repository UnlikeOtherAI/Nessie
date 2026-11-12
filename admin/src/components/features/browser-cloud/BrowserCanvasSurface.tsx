import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BrowserViewport } from '@nessie/schemas'

import type { HumanBrowserInput, HumanBrowserKey } from '../../../facades/browser-cloud/hooks'

const SPECIAL_KEYS: Record<string, HumanBrowserKey> = {
  ' ': 'Space', Alt: 'Alt', ArrowDown: 'ArrowDown', ArrowLeft: 'ArrowLeft',
  ArrowRight: 'ArrowRight', ArrowUp: 'ArrowUp', Backspace: 'Backspace',
  Delete: 'Delete', End: 'End', Enter: 'Enter', Escape: 'Escape', Home: 'Home',
  PageDown: 'PageDown', PageUp: 'PageUp', Tab: 'Tab',
}

/** Maps a pointer in the displayed picture back to the remote viewport. */
const remotePoint = (element: HTMLElement, clientX: number, clientY: number, viewport: BrowserViewport) => {
  const bounds = element.getBoundingClientRect()
  const scale = Math.min(bounds.width / viewport.width, bounds.height / viewport.height)
  const width = viewport.width * scale
  const height = viewport.height * scale
  const left = bounds.left + (bounds.width - width) / 2
  const top = bounds.top + (bounds.height - height) / 2
  return {
    x: Math.max(0, Math.min(viewport.width, (clientX - left) / scale)),
    y: Math.max(0, Math.min(viewport.height, (clientY - top) / scale)),
  }
}

type BrowserCanvasSurfaceProps = {
  /** Whoever is looking may drive: gestures go to `send`. Otherwise a picture. */
  canDrive: boolean
  label: string
  picture: string
  send: (input: HumanBrowserInput) => void
  viewport: BrowserViewport | null
}

/**
 * The remote page as a surface a controller can use: clicks, wheel and touch
 * scrolling, and a hidden keyboard field whose text is batched so a word
 * arrives as one insertion. Everyone else gets the same picture with no
 * handlers on it at all.
 */
export const BrowserCanvasSurface = ({ canDrive, label, picture, send, viewport }: BrowserCanvasSurfaceProps) => {
  const { t } = useTranslation('browserCloud')
  const keyboard = useRef<HTMLTextAreaElement | null>(null)
  const touchGesture = useRef<{ last: { x: number; y: number }; moved: boolean } | null>(null)
  const suppressTouchClick = useRef(false)
  const textBuffer = useRef('')
  const textTimer = useRef<number | null>(null)
  const [typedText, setTypedText] = useState('')

  const submit = (input: HumanBrowserInput): void => {
    if (canDrive) send(input)
  }
  const flushText = (): void => {
    if (textTimer.current !== null) window.clearTimeout(textTimer.current)
    textTimer.current = null
    const text = textBuffer.current
    textBuffer.current = ''
    if (text) submit({ type: 'text', text })
  }
  const queueText = (text: string): void => {
    textBuffer.current += text
    if (textTimer.current !== null) window.clearTimeout(textTimer.current)
    textTimer.current = window.setTimeout(flushText, 80)
  }
  useEffect(() => {
    if (!canDrive) {
      if (textTimer.current !== null) window.clearTimeout(textTimer.current)
      textTimer.current = null
      textBuffer.current = ''
    }
    return () => {
      if (textTimer.current !== null) window.clearTimeout(textTimer.current)
    }
  }, [canDrive])

  const onClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (suppressTouchClick.current) {
      suppressTouchClick.current = false
      return
    }
    if (!viewport) return
    submit({ type: 'click', ...remotePoint(event.currentTarget, event.clientX, event.clientY, viewport) })
    keyboard.current?.focus()
  }
  const onWheel = (event: React.WheelEvent<HTMLDivElement>): void => {
    if (!viewport) return
    event.preventDefault()
    const point = remotePoint(event.currentTarget, event.clientX, event.clientY, viewport)
    submit({ type: 'scroll', ...point, deltaX: event.deltaX, deltaY: event.deltaY })
  }
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (!viewport || event.pointerType !== 'touch') return
    // A drag may not synthesize a click, so it cannot suppress a later tap.
    suppressTouchClick.current = false
    touchGesture.current = {
      last: remotePoint(event.currentTarget, event.clientX, event.clientY, viewport),
      moved: false,
    }
  }
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (!viewport || event.pointerType !== 'touch' || !touchGesture.current) return
    const point = remotePoint(event.currentTarget, event.clientX, event.clientY, viewport)
    const gesture = touchGesture.current
    const deltaX = gesture.last.x - point.x
    const deltaY = gesture.last.y - point.y
    if (!gesture.moved && Math.hypot(deltaX, deltaY) < 6) return
    gesture.moved = true
    suppressTouchClick.current = true
    gesture.last = point
    event.preventDefault()
    submit({ type: 'scroll', ...point, deltaX, deltaY })
  }
  const onPointerEnd = (): void => {
    if (touchGesture.current?.moved) suppressTouchClick.current = true
    touchGesture.current = null
  }
  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    // Space is ordinary text. Sending a raw space key event to CDP can scroll
    // the page instead of inserting it, which silently joined words in forms.
    if (event.key === ' ') {
      event.preventDefault()
      queueText(' ')
      return
    }
    const key = SPECIAL_KEYS[event.key]
    if (!key) return
    event.preventDefault()
    flushText()
    submit({ type: 'key', key })
  }
  const onTextChange = (event: React.ChangeEvent<HTMLTextAreaElement>): void => {
    const text = event.target.value
    setTypedText('')
    if (text) queueText(text)
  }

  return (
    <>
      <div
        aria-label={label}
        className={canDrive ? 'h-full w-full touch-none cursor-default' : 'h-full w-full'}
        onClick={canDrive ? onClick : undefined}
        onPointerCancel={canDrive ? onPointerEnd : undefined}
        onPointerDown={canDrive ? onPointerDown : undefined}
        onPointerMove={canDrive ? onPointerMove : undefined}
        onPointerUp={canDrive ? onPointerEnd : undefined}
        onWheel={canDrive ? onWheel : undefined}
        role={canDrive ? 'application' : 'img'}
        tabIndex={canDrive ? 0 : undefined}
      >
        <img alt={t('navigation.currentScreen')} className="h-full w-full select-none object-contain" draggable={false} src={picture} />
      </div>
      {canDrive ? <details className="absolute bottom-2 right-2 max-w-[90%] rounded bg-[color:var(--panel)] p-2">
        <summary className="cursor-pointer text-sm">{t('navigation.keyboard')}</summary>
        <div className="mt-2 flex max-w-80 flex-wrap gap-1">
          {Object.values(SPECIAL_KEYS).map(key => <button key={key} type="button"
            className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => { flushText(); submit({ type: 'key', key }) }}>{t(`keys.${key}`)}</button>)}
        </div>
      </details> : null}
      <textarea
        aria-label={t('navigation.keyboard')}
        className="absolute bottom-0 left-0 h-px w-px resize-none border-0 bg-transparent p-0 opacity-0"
        disabled={!canDrive}
        onChange={onTextChange}
        onKeyDown={onKeyDown}
        ref={keyboard}
        value={typedText}
      />
    </>
  )
}

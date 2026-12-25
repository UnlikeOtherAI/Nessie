import {
  useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent,
} from 'react'
import { useTranslation } from 'react-i18next'
import type { PageParts } from './html-pick'

type Box = { height: number; left: number; top: number; width: number }

const boxOf = (element: Element): Box => {
  const { height, left, top, width } = element.getBoundingClientRect()
  return { height, left, top, width }
}
const STEPS: Record<string, number> = { ArrowDown: 1, ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1 }
/** A finger that moved this far was scrolling the page, not choosing on it. */
const TAP_SLOP = 8

/**
 * A sheet of glass over the page. The page's own frame runs no scripts and
 * cannot say what was pressed, so the press is taken here and looked up at the
 * same place in the page below. Scrolling goes through to it. With the keyboard
 * the arrows go from part to part, and Enter chooses.
 */
export const HtmlPickLayer = ({ chosen, frame, nameOf, onCancel, onPick, parts, picking }: {
  /** The element the next message is about. It stays outlined until the message has gone. */
  chosen: Element | null
  frame: () => HTMLIFrameElement | null
  /** What a part is called, for whoever hears the page rather than sees it. */
  nameOf: (element: Element) => string
  onCancel: () => void
  onPick: (element: Element) => void
  parts: PageParts
  picking: boolean
}) => {
  const { t } = useTranslation('knowledgeContent')
  const layer = useRef<HTMLDivElement>(null)
  const [under, setUnder] = useState<{ box: Box; element: Element } | null>(null)
  const [chosenBox, setChosenBox] = useState<Box | null>(null)
  const press = useRef<{ moved: boolean; x: number; y: number } | null>(null)

  useEffect(() => { if (!picking) setUnder(null) }, [picking])
  // The page scrolls, reflows and is rewritten under its outline, and tells nobody.
  useEffect(() => {
    if (!chosen) { setChosenBox(null); return undefined }
    let handle = 0
    const follow = () => {
      setChosenBox((now) => {
        if (!chosen.isConnected) return null
        const box = boxOf(chosen)
        return now && now.top === box.top && now.left === box.left && now.width === box.width
          && now.height === box.height ? now : box
      })
      handle = requestAnimationFrame(follow)
    }
    follow()
    return () => cancelAnimationFrame(handle)
  }, [chosen])
  useEffect(() => {
    if (!picking) return undefined
    const before = document.activeElement
    layer.current?.focus({ preventScroll: true })
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onCancel()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      // The sheet is gone and took the focus with it: back to where the person was.
      if (document.activeElement !== document.body || !(before instanceof HTMLElement)) return
      before.focus({ preventScroll: true })
    }
  }, [onCancel, picking])

  const at = (event: ReactPointerEvent): Element | null => {
    const view = frame()
    const edge = view?.getBoundingClientRect()
    return edge ? parts.at(view!.contentDocument?.elementFromPoint(event.clientX - edge.left, event.clientY - edge.top)
      ?? null) : null
  }
  const look = (event: ReactPointerEvent) => {
    const element = at(event)
    setUnder(element ? { box: boxOf(element), element } : null)
  }
  const walk = (event: ReactKeyboardEvent) => {
    if (event.key === 'Enter' && under) {
      event.preventDefault()
      return onPick(under.element)
    }
    const step = STEPS[event.key]
    if (!step) return undefined
    event.preventDefault()
    const all = [...frame()?.contentDocument?.body.querySelectorAll('*') ?? []].filter((element) =>
      parts.at(element) === element && element.getClientRects().length > 0)
    const from = under ? all.indexOf(under.element) : -1
    const next = from < 0 ? all.at(step > 0 ? 0 : -1) : all[(from + step + all.length) % all.length]
    next?.scrollIntoView({ behavior: 'instant', block: 'nearest' })
    return next ? setUnder({ box: boxOf(next), element: next }) : undefined
  }
  const scroll = (left: number, top: number) => frame()?.contentWindow?.scrollBy(left, top)

  const label = under ? parts.describe(under.element) : null
  return <>
    {chosenBox ? <div aria-hidden="true" className="html-pick-box" data-chosen="" style={chosenBox} /> : null}
    {picking ? <div aria-label={t('htmlWorkbench.pick.hint')} className="html-pick-layer" data-testid="html-pick-layer"
      onKeyDown={walk}
      onPointerDown={(event) => {
        press.current = { moved: false, x: event.clientX, y: event.clientY }
        look(event)
      }}
      onPointerLeave={() => setUnder(null)}
      onPointerMove={(event) => {
        const from = press.current
        if (from && event.pointerType !== 'mouse') {
          if (Math.hypot(event.clientX - from.x, event.clientY - from.y) > TAP_SLOP) from.moved = true
          if (from.moved) {
            scroll(from.x - event.clientX, from.y - event.clientY)
            press.current = { moved: true, x: event.clientX, y: event.clientY }
            setUnder(null)
            return
          }
        }
        look(event)
      }}
      onPointerUp={(event) => {
        const moved = press.current?.moved
        press.current = null
        const element = moved ? null : at(event)
        if (element) onPick(element)
      }}
      onWheel={(event) => {
        scroll(event.deltaX, event.deltaY)
        setUnder(null)
      }} ref={layer} role="application" tabIndex={-1}>
      {under && label ? <div className="html-pick-box" style={under.box}>
        <span data-below={under.box.top < 28 ? '' : undefined}>{t(`htmlWorkbench.pick.kinds.${label.kind}`)}</span>
      </div> : null}
      <span className="sr-only" role="status">{under ? nameOf(under.element) : null}</span>
    </div> : null}
  </>
}

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { PageParts } from './html-pick'

type Box = { height: number; left: number; top: number; width: number }

const boxOf = (element: Element): Box => {
  const { height, left, top, width } = element.getBoundingClientRect()
  return { height, left, top, width }
}
/** A finger that moved this far was scrolling the page, not choosing on it. */
const TAP_SLOP = 8

/**
 * A sheet of glass over the page. The page's own frame runs no scripts and
 * cannot say what was pressed, so the press is taken here and looked up at the
 * same place in the page below. Scrolling goes through to it.
 */
export const HtmlPickLayer = ({ chosen, frame, onCancel, onPick, parts, picking }: {
  /** The element the next message is about. It stays outlined until the message has gone. */
  chosen: Element | null
  frame: () => HTMLIFrameElement | null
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
    layer.current?.focus({ preventScroll: true })
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onCancel()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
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
  const scroll = (left: number, top: number) => frame()?.contentWindow?.scrollBy(left, top)

  const label = under ? parts.describe(under.element) : null
  return <>
    {chosenBox ? <div aria-hidden="true" className="html-pick-box" data-chosen="" style={chosenBox} /> : null}
    {picking ? <div aria-label={t('htmlWorkbench.pick.hint')} className="html-pick-layer" data-testid="html-pick-layer"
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
    </div> : null}
  </>
}

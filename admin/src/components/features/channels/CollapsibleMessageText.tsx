import { useTranscriptRowState } from '../../primitives/transcript-row-state'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useReducedMotion } from '../../../navigation/reduced-motion'

/** The height a folded long message shows. */
const COLLAPSED_HEIGHT_PX = 240
/** Only text clearly taller than the folded height is worth folding. */
const COLLAPSIBLE_MIN_HEIGHT_PX = 400
const COLLAPSE_TRANSITION = 'max-height 420ms cubic-bezier(0.4, 0, 0.2, 1)'
const FADE_MASK = 'linear-gradient(to bottom, #000 55%, transparent)'

interface CollapsibleMessageTextProps {
  /** An older message, not the conversation's newest, so long text may fold. */
  folded: boolean
  children: ReactNode
}

// Long text folds to a fixed height with a "Show all" control. Whether it
// folds is settled when it is drawn: a message drawn whole — the newest, or
// one that became the newest — stays whole while it is on screen, even once
// somebody writes after it, and folds the next time the conversation is
// opened. A message that mounts folded renders that way without animating;
// the height animates only when the person toggles it or a folded message
// becomes the newest.
export const CollapsibleMessageText = ({ folded: older, children }: CollapsibleMessageTextProps) => {
  const { t } = useTranslation('channels')
  const reducedMotion = useReducedMotion()
  const contentRef = useRef<HTMLDivElement>(null)
  const [contentHeight, setContentHeight] = useState<number | null>(null)
  const [expanded, setExpanded] = useTranscriptRowState('expanded', false)
  const [toggled, setToggled] = useState(false)
  const [foldedOnMount] = useState(older)
  // Once drawn whole it never folds under the reader; set while rendering, so
  // the render that sees it unfolded already holds it.
  const [shownWhole, setShownWhole] = useTranscriptRowState('shownWhole', !older)
  if (!older && !shownWhole) setShownWhole(true)
  const folded = older && !shownWhole

  useLayoutEffect(() => {
    const node = contentRef.current
    if (!node) return
    setContentHeight(node.scrollHeight)
    const observer = new ResizeObserver(() => setContentHeight(node.scrollHeight))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const collapsible = contentHeight !== null && contentHeight > COLLAPSIBLE_MIN_HEIGHT_PX
  const collapsed = folded && collapsible && !expanded
  // The transition must already be set on the render that changes the height,
  // so it is derived here rather than switched on by an effect afterwards.
  const animate = toggled || folded !== foldedOnMount

  const toggle = () => {
    setToggled(true)
    if (expanded) {
      contentRef.current?.closest('article')?.scrollIntoView({ block: 'nearest' })
    }
    setExpanded((current) => !current)
  }

  return (
    <>
      <div
        data-message-collapsed={collapsible ? collapsed : undefined}
        style={collapsible ? {
          maxHeight: collapsed ? COLLAPSED_HEIGHT_PX : contentHeight ?? undefined,
          overflow: 'hidden',
          transition: animate && !reducedMotion ? COLLAPSE_TRANSITION : undefined,
          maskImage: collapsed ? FADE_MASK : undefined,
          WebkitMaskImage: collapsed ? FADE_MASK : undefined,
        } : undefined}
      >
        <div ref={contentRef}>{children}</div>
      </div>
      {folded && collapsible ? (
        <button
          aria-expanded={!collapsed}
          className="mt-1 text-xs font-semibold text-[var(--accent)] hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          onClick={(event) => {
            event.stopPropagation()
            toggle()
          }}
          type="button"
        >
          {collapsed ? t('messageFeed.showAll') : t('messageFeed.showLess')}
        </button>
      ) : null}
    </>
  )
}

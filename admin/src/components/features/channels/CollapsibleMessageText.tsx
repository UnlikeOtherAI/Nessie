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
  /** The message is not being read right now, so long text folds. */
  folded: boolean
  children: ReactNode
}

// Long text folds to a fixed height with a "Show all" control. A message that
// mounts folded renders that way without animating; the fold animates only
// when it happens on screen (the message the viewer just watched arrive gets
// an answer) or when the person toggles it.
export const CollapsibleMessageText = ({ folded, children }: CollapsibleMessageTextProps) => {
  const { t } = useTranslation('channels')
  const reducedMotion = useReducedMotion()
  const contentRef = useRef<HTMLDivElement>(null)
  const [contentHeight, setContentHeight] = useState<number | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [toggled, setToggled] = useState(false)
  const foldedOnMount = useRef(folded)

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
  const animate = toggled || folded !== foldedOnMount.current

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

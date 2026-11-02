import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { PageFooter } from '../PageBody'

import { pageHeaderRenderProps } from '../screen-bar-actions'
import { useCallback, useEffect, useLayoutEffect, useRef, type PointerEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useScrollMemory } from '../../../hooks/useScrollMemory'
import { useSiteAgentSeparator } from '../../../hooks/useSiteAgentSeparator'
import { PhoneBackButton } from '../../../navigation/PhoneBackButton'
import { PhoneNavigationButton } from '../../../navigation/PhoneNavigationButton'
import { useColumnBackContext } from '../../../navigation/LocalBackContext'
import { useScreenBarLayer } from '../../../navigation/ScreenBarLayer'
import { ScreenHeader } from '../ScreenHeader'
import { ResponsivePageHeader, type PageHeaderAction, type PageHeaderButtonAction } from '../ResponsivePageHeader'

// A keyboard step for the resize handle below — arbitrary but matches the
// step every other pixel-resizable surface in the admin uses.
const RESIZE_STEP = 24

export type ColumnResizeConfig = {
  width: number
  min: number
  max: number
  /**
   * Called on every width change. `commit` is false for in-progress pointer
   * drag frames (cheap, may fire many times a second) and true for a
   * complete interaction — a keypress, or the pointer released — the moment
   * a caller should persist the width. Never call `onResize` at all when the
   * caller doesn't want resizing; the handle only renders when this whole
   * config is present.
   */
  onResize: (width: number, commit: boolean) => void
}

// A draggable + keyboard-operable divider pinned to the column's own trailing
// edge, centred on its `border-r`. Dragging (pointer) or arrow keys adjust the
// width; touch-none keeps the drag from being stolen by the browser's scroll
// gesture on touch devices.
export const BrowserColumnResizeHandle = ({ max, min, onResize, width }: ColumnResizeConfig) => {
  const { t } = useTranslation('common')
  // Tears down an in-progress drag's window listeners + body styles if the
  // column unmounts mid-drag (e.g. the browser opens/closes a deeper column).
  const cleanup = useRef<(() => void) | null>(null)
  const separator = useRef<HTMLDivElement | null>(null)
  useEffect(() => () => cleanup.current?.(), [])

  const clamp = (value: number): number => Math.min(max, Math.max(min, value))
  useSiteAgentSeparator(separator, { value: width, min, max, unit: 'pixels',
    resize: (next) => onResize(clamp(next), true) })

  const startResize = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = width
    let lastWidth = startWidth
    let cancelled = false

    // Coalesce each burst of pointermoves into one width update per frame.
    let frame: number | undefined
    let pendingClientX: number | null = null
    const flush = () => {
      frame = undefined
      if (pendingClientX === null) return
      const clientX = pendingClientX
      pendingClientX = null
      lastWidth = clamp(startWidth + (clientX - startX))
      onResize(lastWidth, false)
    }
    const move = (moveEvent: globalThis.PointerEvent) => {
      pendingClientX = moveEvent.clientX
      if (frame === undefined) frame = requestAnimationFrame(flush)
    }
    // Runs for every termination — pointerup, pointercancel, window blur,
    // unmount mid-drag — so the body cursor/userSelect can never stick.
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

  return (
    <div
      aria-label={t('resizeColumn')}
      aria-orientation="vertical"
      aria-valuemax={max}
      aria-valuemin={min}
      aria-valuenow={width}
      // No z-index of its own: the layer scale is the only source of one
      // (docs/navigation/overview.md §7), and as the column's last positioned child
      // this already paints over the in-flow content beside it.
      className="group absolute right-0 top-0 flex h-full w-4 translate-x-1/2 cursor-col-resize touch-none items-center justify-center focus:outline-none"
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') {
          event.preventDefault()
          onResize(clamp(width - RESIZE_STEP), true)
        } else if (event.key === 'ArrowRight') {
          event.preventDefault()
          onResize(clamp(width + RESIZE_STEP), true)
        } else if (event.key === 'Home') {
          event.preventDefault()
          onResize(min, true)
        } else if (event.key === 'End') {
          event.preventDefault()
          onResize(max, true)
        }
      }}
      onPointerDown={startResize}
      role="separator"
      ref={separator}
      tabIndex={0}
    >
      <div className="h-full w-px bg-[color:var(--sep)] transition-colors group-hover:bg-[color:var(--accent)] group-focus:w-0.5 group-focus:bg-[color:var(--accent)]" />
    </div>
  )
}

// A non-screen column's action row. A plain button strip is enough for the
// simple case, but a column that is the *only* header its browser has — the
// Documents Finder in a project's Docs tab, which has no root column to carry
// its toolbar — needs the menus, the toggles and the measured overflow too.
// That is `ResponsivePageHeader`'s job, and it is delegated rather than
// re-implemented: a second renderer is a second set of rules about what a
// header action looks like.
const isButtonAction = (action: PageHeaderAction): action is PageHeaderButtonAction =>
  !action.kind || action.kind === 'button'

const needsMeasuredHeader = (actions: PageHeaderAction[]): boolean =>
  actions.some((action) => !isButtonAction(action))

const ColumnHeaderActions = ({ actions }: { actions: PageHeaderAction[] }) => (
  <div className="flex flex-shrink-0 items-center gap-2">
    {actions.filter(isButtonAction).map((action) => (
      <button
        className={action.primary ? 'admin-button admin-button-primary' : 'admin-button admin-button-secondary'}
        disabled={action.disabled}
        key={action.id}
        onClick={action.onSelect}
        type="button"
      >
        {action.label}
      </button>
    ))}
  </div>
)

type ColumnBrowserColumnProps = {
  actions?: PageHeaderAction[]
  /**
   * A strip under the header, above the rows: the Finder's upload tray on a
   * single-column screen, where the column *is* the screen and anything the
   * browser draws outside it is on the underlay nobody is looking at.
   */
  banner?: ReactNode
  children: ReactNode
  footer?: ReactNode
  leading?: ReactNode
  onBack?: () => void
  /**
   * Renders a drag/keyboard-resizable handle on the column's trailing edge.
   * The column itself never owns the width — `ColumnBrowserViewport`'s own
   * `columnWidth` prop does, so the two stay in sync — this only draws the
   * affordance and reports the caller's intended next width.
   */
  resize?: ColumnResizeConfig
  // True when this column *is* the route's own screen — the first column of
  // a column-browser page that has no `ScreenHeader` of its own
  // (docs/navigation/deep-links-and-headers.md §9). It renders the real `h1`
  // and publishes the title through `ScreenHeader` instead of the column's
  // usual `h3` section bar. Every other column stays sectioning content
  // inside that one screen.
  screen?: boolean
  // True when this column owns a Back action at all — independent of layout.
  // A column browser that hosts its columns as navigation-stack layers takes
  // that action over the one-way report channel below and registers it once,
  // on the stage; this column then draws the shell's shared leading doorway.
  // Everywhere else (the split layout's multi-column track) the column paints
  // the shared circular Back beside its own title.
  showBack?: boolean
  title: string
  // When set, the column's scroll position is remembered under this key and
  // restored when the column remounts (e.g. after leaving and returning to the
  // section's tab). Must be stable and unique per scroll region.
  scrollKey?: string
}

export const ColumnBrowserColumn = ({
  actions,
  children,
  banner,
  footer,
  leading,
  onBack,
  resize,
  screen = false,
  showBack,
  title,
  scrollKey,
}: ColumnBrowserColumnProps) => {
  const navigate = useOpenRoute()
  const scroll = useScrollMemory(scrollKey)
  const { index, reportBack } = useColumnBackContext()
  const stacked = reportBack !== null && index !== null
  const backLabel = `Back from ${title}`

  // The report is one-way and stable: the caller's fresh closure lands in a
  // ref, so the effect's dependencies never change with a re-render and the
  // viewport's state cannot loop.
  const backRef = useRef(onBack)
  backRef.current = onBack
  const runBack = useCallback(() => {
    backRef.current?.()
  }, [])
  const hasBack = Boolean(showBack && onBack)

  useLayoutEffect(() => {
    if (!reportBack || index === null || !hasBack) return undefined
    reportBack(index, { label: backLabel, onBack: runBack })
    return () => reportBack(index, null)
  }, [backLabel, hasBack, index, reportBack, runBack])

  // Which columns publish the native bar.
  //
  // A pushed column is a stage and always does, taking the stage's own Back.
  // Column 0 is the page itself, in the route layer, so it must not: it would
  // win by mount order over the page's own screen header and put a column
  // title in the page's bar. Where column 0 *is* the route's screen it says
  // `screen` and renders `ScreenHeader`, which publishes — title, Back and
  // the typed actions — so there is nothing left for this column to do.
  //
  // `leading` is a ReactNode rather than a declared action, so it has no
  // native lane and stays with the column.
  const { back: stageBack, isStage } = useScreenBarLayer()

  return (
    <div className="relative flex h-full flex-col border-r border-[color:var(--sep)] bg-[color:var(--main)]">
      {screen ? (
        <ScreenHeader actions={actions} leading={leading} title={title} />
      ) : isStage ? (
        <ScreenHeader role="panel" actions={actions} leading={leading} title={title}
          flowOwnsBack onBack={stageBack?.onBack} backLabel={stageBack?.label} />
      ) : actions && needsMeasuredHeader(actions) ? (
        // A section header, not a screen one: `titleTone="section"` renders a
        // `SectionLabel as="h2"` with no `h1` and no doorway, so the screen
        // above keeps its own title and its own native bar.
        <ResponsivePageHeader
          {...pageHeaderRenderProps(actions, navigate)}
          heading="h2"
          leading={
            <>
              {leading}
              {showBack && onBack
                ? stacked
                  ? <PhoneNavigationButton />
                  : <PhoneBackButton label={backLabel} onBack={onBack} />
                : null}
            </>
          }
          title={title}
          titleTone="section"
        />
      ) : (
        <div className="flex h-[var(--page-header-height)] flex-shrink-0 items-center gap-2 border-b border-[color:var(--sep)] px-[var(--page-gutter)]">
          {leading}
          {showBack && onBack
            ? stacked
              ? <PhoneNavigationButton />
              : <PhoneBackButton label={backLabel} onBack={onBack} />
            : null}
          <h3 className="min-w-0 flex-1 truncate text-sm font-semibold text-[color:var(--tx)]">
            {title}
          </h3>
          {actions && actions.length > 0 ? <ColumnHeaderActions actions={actions} /> : null}
        </div>
      )}
      {banner}
      <div
        className="admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-3"
        onScroll={scroll.onScroll}
        ref={scroll.ref}
      >
        {children}
      </div>
      {footer ? <PageFooter>{footer}</PageFooter> : null}
      {resize ? <BrowserColumnResizeHandle {...resize} /> : null}
    </div>
  )
}

import { Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { lazyDoorway } from '../../hooks/lazy-doorway'
import { useOpenedOnce } from '../../hooks/useOpenedOnce'
import { useViewport } from '../../hooks/useViewport'
import { nativeChromeOverlayOwner, subscribeNativeChromeSuspended } from '../../navigation/full-bleed-layers'
import { siteAgentRailMode, useSiteAgentDrawer, useSiteAgentRail } from '../../providers/site-agent-context'
import { OverlayPortal } from '../overlays/OverlayPortal'
import { useOverlay } from '../overlays/useOverlay'
import { ColumnEdgeResizer } from './ColumnEdgeResizer'
import { SIDE_PANEL_MIN_WIDTH, useSidePanelGeometry } from '../../hooks/useSidePanelGeometry'

const HelpRail = lazyDoorway(() => import('./HelpRail').then((module) => module.HelpRail))

const NEVER_CHANGES = () => () => undefined
const ZERO = () => 0

/**
 * Persistent shared rail: its authenticated iframe never leaves this one portal,
 * including when pages contribute different help or the viewport changes.
 * The existing overlay owner supplies narrow-screen Back, focus and dismissal.
 * A background rail stays below dialogs. Its explicit Help doorway may raise
 * it over the same covering overlay, until that overlay lifetime ends.
 */
export const SiteAgentGlobalRail = ({ children }: { children: ReactNode }) => {
  const drawer = useSiteAgentDrawer()
  const path = useLocation().pathname
  const { t } = useTranslation('common')
  const wide = useViewport().atLeast.lg
  const coveringOwner = useSyncExternalStore(subscribeNativeChromeSuspended, nativeChromeOverlayOwner, () => null)
  const request = drawer?.overlayRequest
  const aboveCover = coveringOwner !== null && request?.owner === coveringOwner
  const geometry = useSidePanelGeometry('nessie.assistant.width', { isPresent: false })
  const anchor = useRef<HTMLDivElement>(null)
  const [bounds, setBounds] = useState({ top: 0, left: 0, width: 0, height: 0 })
  const store = drawer?.railStore
  useSyncExternalStore(store?.subscribe ?? NEVER_CHANGES, store?.getSnapshot ?? ZERO, ZERO)
  const help = store?.help(path)
  const pageAssistant = store?.pageAssistant(path)
  const { open, close: closeRail } = useSiteAgentRail(path)
  const close = () => {
    closeRail()
    if (!wide) requestAnimationFrame(() => {
      const buttons = [...document.querySelectorAll<HTMLButtonElement>('button')]
        .filter((button) => button.getClientRects().length > 0)
      const doorway = buttons.find((button) => button.getAttribute('aria-label') ===
        t('siteAgent.chat'))
        ?? buttons.find((button) => button.getAttribute('aria-label') === t('header.moreActions'))
      doorway?.focus({ preventScroll: true })
    })
  }
  const overlay = useOverlay({ id: 'site-agent-global-rail', kind: wide ? 'popover' : 'sheet', side: 'right',
    // Only a Help request made during this exact overlay lifetime rises above it.
    // Opening a dialog never raises an already-open background rail.
    ownerKind: aboveCover ? 'modal' : undefined,
    label: t('helpRail.hide'), open, motionReady: !wide, onClose: close })
  useLayoutEffect(() => {
    // An explicit Help request above a dialog must own the next keyboard action.
    // Releasing a newer overlay does not repeat this request or steal its restored focus.
    if (wide && open && request?.owner && request.owner === nativeChromeOverlayOwner()) {
      overlay.panelRef.current?.focus({ preventScroll: true })
    }
  }, [open, overlay.panelRef, request, wide])
  useLayoutEffect(() => {
    const element = anchor.current
    if (!element) return
    const update = () => {
      const rect = element.getBoundingClientRect()
      setBounds((current) => current.top === rect.top && current.left === rect.left && current.width === rect.width
        && current.height === rect.height ? current : { top: rect.top, left: rect.left,
          width: rect.width, height: rect.height })
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    window.addEventListener('resize', update)
    return () => { observer.disconnect(); window.removeEventListener('resize', update) }
  }, [open, wide])
  const enabled = drawer?.enabled && drawer.globalRail
  // The same rule HelpRail uses to show its Chat panel: Chat is on screen when
  // the rail is open and either the page has no Help or Help's Chat tab is chosen.
  const chatVisible = Boolean(enabled && open && siteAgentRailMode(drawer.mode, Boolean(help), Boolean(pageAssistant)) === 'chat')
  const setChatVisible = drawer?.setChatVisible
  useEffect(() => { setChatVisible?.(chatVisible) }, [chatVisible, setChatVisible])
  const visible = wide ? open : open || overlay.mounted
  const railOpenedOnce = useOpenedOnce(open)
  return <div className="flex min-h-0 min-w-0 flex-1">
    <div className="flex min-h-0 min-w-0 flex-1">{children}</div>
    <div className="shrink-0" ref={anchor} style={{ width: wide && open ? geometry.panelWidth : 0 }} />
    {enabled && railOpenedOnce ? <OverlayPortal>
      <div {...overlay.scrimProps} data-nessie-assistant-panel data-nessie-site-agent-ignore
        style={{ position: 'fixed', inset: 0, ...overlay.layerStyle,
          // A docked rail is part of the page, below its menus. Only Help explicitly
          // opened for the current covering overlay takes its owned layer.
          ...(wide && !aboveCover ? { zIndex: 'var(--layer-card)' } : {}),
          display: visible ? 'block' : 'none', pointerEvents: wide || !open ? 'none' : 'auto',
          background: wide ? 'transparent' : 'var(--scrim)' }}>
        <div aria-modal={!wide && open ? true : undefined} ref={overlay.panelRef}
          role={!wide ? 'dialog' : undefined} aria-label={t(help ? 'siteAgent.tabs' : 'siteAgent.pageAssistant')} tabIndex={-1}
          className="flex min-h-0 flex-col border-l border-[color:var(--sep)] bg-[color:var(--main)]"
          style={{ position: 'fixed', pointerEvents: open ? 'auto' : 'none',
            ...(wide ? { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height }
              : { right: 0, top: 0, bottom: 0, width: 'min(22rem,85vw)' }) }}>
          {wide && open ? <ColumnEdgeResizer edge="start" label={t('siteAgent.pageAssistant')}
            min={SIDE_PANEL_MIN_WIDTH} max={Math.max(SIDE_PANEL_MIN_WIDTH, Math.floor(geometry.viewportWidth / 2))}
            width={geometry.panelWidth} onResize={(width, commit) => {
              if (commit) geometry.resizePanelWithKeyboard(width)
              else geometry.resizePanel(width)
            }} /> : null}
          <Suspense fallback={null}>
            <HelpRail global hasHelp={Boolean(help)} id="site-agent-global-help" onClose={close}>
              {help}
            </HelpRail>
          </Suspense>
        </div>
      </div>
    </OverlayPortal> : null}
  </div>
}

import {
  useId,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react'
import { useTranslation } from 'react-i18next'
import { OverlayPortal } from '../overlays/OverlayPortal'
import { OverlayOwnerProvider } from '../overlays/overlay-owner'
import { useOverlay } from '../overlays/useOverlay'

/**
 * The admin's one centred modal shell.
 *
 * Every centred dialog in the admin was hand-assembling the same three things —
 * a fixed `--scrim-strong` scrim, a `.create-channel-panel` card, and a
 * `.create-channel-header` row ending in the same 24-viewBox close cross — and
 * roughly half of them shipped with no keyboard or screen-reader affordances at
 * all: no Escape, no focus trap, no focus restore, no `role="dialog"`. This
 * composes {@link useOverlay} unconditionally — Back registration, Escape,
 * focus trap and restore, the drag-safe scrim, the modal layer and the open /
 * close motion — so a dialog cannot be built without them
 * (docs/navigation/overview.md §7).
 *
 * `size` names the four panel geometries the admin actually ships. It is not a
 * general scale: a dialog whose panel is none of these keeps its own markup
 * rather than growing another token here.
 */

type DialogSize = 'md' | 'lg' | 'xl' | 'full'

// The panel is its natural height until its content cannot fit in the dynamic
// viewport. `overflowY: auto` makes it a scroll owner only in that case.
// The iPhone shell publishes the tab bar and home indicator together, and
// zero when the docked keyboard covers them. Browser dialogs use the safe area.
const PANEL_BASE_MAX_HEIGHT = [
  'calc(100dvh - env(safe-area-inset-top, 0px)',
  '- var(--nessie-native-phone-tabbar-clearance, env(safe-area-inset-bottom, 0px)) - 2rem)',
].join(' ')
const PANEL_MAX_HEIGHT = [
  `min(${PANEL_BASE_MAX_HEIGHT},`,
  `var(--overlay-visible-height, ${PANEL_BASE_MAX_HEIGHT}))`,
].join(' ')

// `md` is the `.create-channel-panel` default (440px, 16px gutter). The other
// sizes are the exact inline overrides their call sites require.
const PANEL_STYLE: Record<DialogSize, CSSProperties> = {
  md: {
    maxHeight: PANEL_MAX_HEIGHT,
    overflowY: 'auto',
  },
  lg: {
    maxHeight: PANEL_MAX_HEIGHT,
    maxWidth: 640,
    overflowY: 'auto',
    width: '100%',
  },
  xl: {
    maxHeight: PANEL_MAX_HEIGHT,
    maxWidth: 'none',
    overflowY: 'auto',
    // 80vw on a desktop; on a phone 80vw is a 300 px panel, so the panel
    // widens to the page gutter there (up to 40rem) — the task dialog's
    // two-column form stacks into it (ticket plan ui.md §5.13).
    width: 'min(max(80vw, min(100vw - 2 * var(--page-gutter), 40rem)), 1100px)',
  },
  // A table needs to stay within a small viewport gutter while preserving its
  // columns, not inherit the constrained editor geometry of ordinary dialogs.
  full: {
    display: 'flex',
    flexDirection: 'column',
    height: PANEL_MAX_HEIGHT,
    maxHeight: 'none',
    maxWidth: 'none',
    minHeight: 0,
    overflowX: 'hidden',
    overflowY: 'hidden',
    width: 'calc(100vw - 2rem)',
  },
}

// A panel with a footer scrolls its body instead of itself. Longhands only,
// like every size above: when a footer went away, React cleared an `overflow`
// shorthand and took the `overflowY: 'auto'` it shadowed with it, so a dialog
// whose step had no footer — Add contacts' columns — stopped scrolling and its
// buttons sat below a phone's screen out of reach.
const FOOTER_PANEL_STYLE: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  overflowX: 'hidden',
  overflowY: 'hidden',
}

const SCRIM_STYLE: CSSProperties = {
  alignItems: 'center',
  backdropFilter: 'blur(4px)',
  background: 'var(--scrim-strong)',
  display: 'flex',
  inset: 0,
  justifyContent: 'center',
  // Centre above the larger obstruction. The visual viewport can already
  // exclude the tab bar when a keyboard covers it.
  paddingBottom: 'max(var(--overlay-visual-inset, 0px), var(--nessie-native-phone-tabbar-clearance, 0px))',
  position: 'fixed',
}

const closeButtonClass = [
  'admin-dialog-close flex h-7 w-7 shrink-0 items-center justify-center',
  'rounded text-[color:var(--tx3)]',
  'hover:bg-[color:var(--overlay)] hover:text-[color:var(--tx)]',
  'disabled:cursor-wait disabled:opacity-50',
].join(' ')

type DialogProps = {
  children: ReactNode
  /**
   * The one sanctioned nesting: a confirm over an open modal renders in the
   * blocking layer and outranks the modal beneath it for Back. Everything
   * else is a plain modal, and a second modal is a Flow step, not a stack.
   */
  blocking?: boolean
  /**
   * Refuses every close path the shell owns — scrim, Escape, and the close
   * cross — while a submit is in flight. The cross is visibly disabled and
   * leaves the tab order, so dismissing cannot be mistaken for cancellation.
   */
  dismissDisabled?: boolean
  description?: ReactNode
  /** Give a scrollable reader the same viewport-bounded height in every state. */
  fillHeight?: boolean
  /** Focused on open; without one, focus lands on the first focusable child. */
  initialFocusRef?: RefObject<HTMLElement | null>
  /** Actions that belong beside the close control, such as expanding a reader. */
  headerActions?: ReactNode
  largeClose?: boolean
  /** A fixed action row below the scrolling body, for multi-step forms. */
  footer?: ReactNode
  /** Optional tighter viewport cap; the shared safe-area limit still applies. */
  maxHeight?: string
  maxWidth?: string
  onClose: () => void
  open: boolean
  size?: DialogSize
  title: string
}

export const Dialog = ({
  blocking = false,
  children,
  description,
  dismissDisabled = false,
  fillHeight = false,
  headerActions,
  largeClose = false,
  footer,
  initialFocusRef,
  maxHeight,
  maxWidth,
  onClose,
  open,
  size = 'md',
  title,
}: DialogProps) => {
  const { t } = useTranslation('common')
  const titleId = useId()
  const descriptionId = useId()
  const overlay = useOverlay({
    dismissDisabled,
    id: titleId,
    initialFocusRef,
    kind: blocking ? 'blocking' : 'modal',
    label: t('closeNamed', { name: title }),
    onClose,
    open,
  })
  const { requestClose } = overlay

  if (!overlay.mounted) return null

  return (
    <OverlayPortal>
      <div
        {...overlay.scrimProps}
        style={{
          ...SCRIM_STYLE,
          ...overlay.layerStyle,
          ...(overlay.closing ? { pointerEvents: 'none' } : undefined),
        }}
      >
        <div
          aria-describedby={description ? descriptionId : undefined}
          aria-labelledby={titleId}
          aria-modal="true"
          className="create-channel-panel"
          ref={overlay.panelRef}
          role="dialog"
          style={{ ...PANEL_STYLE[size], ...(footer || fillHeight ? FOOTER_PANEL_STYLE : undefined),
            ...(fillHeight ? { height: PANEL_MAX_HEIGHT } : undefined),
            ...(maxHeight ? { maxHeight: `min(${PANEL_MAX_HEIGHT}, ${maxHeight})` } : undefined),
            ...(maxWidth ? { maxWidth } : undefined) }}
          tabIndex={-1}
        >
          <div className="create-channel-header shrink-0">
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-[color:var(--tx)]" id={titleId}>
                {title}
              </h2>
              {description ? (
                <div className="text-xs text-[color:var(--tx3)]" id={descriptionId}>
                  {description}
                </div>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {headerActions}
              <button
                aria-label={t('close')}
                className={closeButtonClass + (footer || largeClose ? ' min-h-11 min-w-11' : '')}
                disabled={dismissDisabled}
                onClick={requestClose}
                type="button"
              >
                <svg
                  aria-hidden="true"
                  className="h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                >
                  <path d="M6 18L18 6M6 6l12 12" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            </div>
          </div>

          {/* An anchored control mounted in here takes the modal-owned layer
              without being told, so a shared picker cannot open behind the
              dialog that holds it. A `blocking` panel announces nothing: it
              sits at 80, above every popover layer there is, so claiming an
              owner would promise a menu it still cannot rise above. */}
          <OverlayOwnerProvider value={blocking ? null : 'modal'}>
            {footer ? <>
              <div className="min-h-0 overflow-y-auto pb-4">{children}</div>
              <div className="shrink-0">{footer}</div>
            </> : children}
          </OverlayOwnerProvider>
        </div>
      </div>
    </OverlayPortal>
  )
}

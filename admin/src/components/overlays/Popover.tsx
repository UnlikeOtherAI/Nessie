import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { OverlayPortal } from './OverlayPortal'
import { useOverlayOwner } from './overlay-owner'
import { useOverlay } from './useOverlay'
import { usePopoverOutsidePress } from './usePopoverOutsidePress'
import { placePopover, viewportBounds, type PopoverAnchorRect, type PopoverPlacement } from '../../lib/popover-placement'

/**
 * The admin's one anchored overlay (docs/navigation/overview.md §7).
 *
 * Every menu, picker and suggestion list in the admin was hand-assembling the
 * same four things — a fixed panel, a `z-[6x]` of its own, an outside-press
 * listener and (in five of them) a private flip/clamp routine. This composes
 * {@link useOverlay}, so a popover cannot ship without Escape, without the
 * shared open/close motion, or without closing before a route change slides;
 * and it places itself through the one {@link placePopover} helper, so it
 * cannot ship without a flip.
 *
 * It deliberately does **not** trap focus: `useOverlay` gives a popover Escape
 * alone, because a menu that steals focus from the trigger it hangs off is a
 * dialog wearing a menu's clothes.
 */

export type PopoverRole = 'menu' | 'listbox' | 'dialog' | 'tooltip'
export type PopoverLayer = 'popover' | 'modal' | 'sheet' | 'native'

type PopoverProps = {
  /**
   * The trigger. Its rect is the anchor, and a press on it is not an outside
   * press — the trigger owns the toggle, so the popover must not close first
   * and let the trigger re-open it.
   */
  anchorRef: RefObject<HTMLElement | null>
  /** A composite anchor may return keyboard focus to its own disclosure button. */
  returnFocusRef?: RefObject<HTMLElement | null>
  /**
   * A rect to anchor to instead of the trigger's own — the text caret an
   * editor suggestion list hangs off. The trigger still governs outside press.
   */
  anchorRect?: PopoverAnchorRect | null
  /** Reveal the panel from the trigger through the shared overlay motion. */
  anchorOrigin?: boolean
  children: ReactNode
  className?: string
  /** Close on a keyboard or assistive click elsewhere, without swallowing the activation. */
  closeOnOutsideActivation?: boolean
  focusOnOpen?: boolean
  id?: string
  /** The accessible name; also what the Back control announces on `single`. */
  label: string
  /**
   * A modal-owned menu sits above its modal but remains below blocking.
   * Left unset, an enclosing `Dialog` answers this — a picker that can be
   * mounted on a page or inside a dialog gets the right layer either way.
   */
  layer?: PopoverLayer
  /** Sizes the panel to its anchor, the way a combobox listbox matches its input. */
  matchAnchorWidth?: boolean
  onClose: () => void
  onKeyDown?: (event: ReactKeyboardEvent<HTMLDivElement>) => void
  open: boolean
  placement?: PopoverPlacement
  privateContent?: boolean
  role?: PopoverRole
  style?: CSSProperties
}

type Placed = {
  left: number
  maxHeight: number
  top: number
  width: number | null
}

const samePlacement = (a: Placed | null, b: Placed): boolean =>
  a !== null
  && a.left === b.left
  && a.top === b.top
  && a.maxHeight === b.maxHeight
  && a.width === b.width

export const Popover = ({
  anchorRef,
  anchorRect = null,
  anchorOrigin = false,
  children,
  className,
  closeOnOutsideActivation = false,
  focusOnOpen = false,
  id,
  label,
  layer,
  matchAnchorWidth = false,
  onClose,
  onKeyDown,
  open,
  placement = 'bottom-start',
  privateContent = false,
  role = 'dialog',
  returnFocusRef,
  style,
}: PopoverProps) => {
  const generatedId = useId()
  const [rectPlaced, setRectPlaced] = useState<Placed | null>(null)
  const motionAnchor = anchorOrigin && rectPlaced
    ? anchorRect ?? anchorRef.current?.getBoundingClientRect()
    : null
  const revealOrigin = motionAnchor && rectPlaced
    ? {
        x: (motionAnchor.left + motionAnchor.right) / 2 - rectPlaced.left,
        y: (motionAnchor.top + motionAnchor.bottom) / 2 - rectPlaced.top,
      }
    : null
  // The layer the call site asked for, else the one its surroundings imply.
  const owner = useOverlayOwner()
  const effectiveLayer: PopoverLayer = layer ?? owner ?? 'popover'
  const overlay = useOverlay({
    id: id ?? generatedId,
    kind: 'popover',
    label,
    onClose,
    open,
    ownerKind: effectiveLayer === 'popover' || effectiveLayer === 'native' ? undefined : effectiveLayer,
    nativeChrome: effectiveLayer === 'native',
    escapeAnchorRef: returnFocusRef ?? anchorRef,
    motionReady: !anchorOrigin || rectPlaced !== null,
    revealOrigin,
  })
  const { panelRef, requestClose } = overlay
  const focusedOpen = useRef(false)
  useEffect(() => {
    if (!open) { focusedOpen.current = false; return }
    if ((!focusOnOpen && effectiveLayer !== 'native') || !rectPlaced || focusedOpen.current) return
    // Wait until placement makes the panel visible before moving keyboard focus into it.
    const selector = focusOnOpen
      ? 'input:not(:disabled):not([type="hidden"]), select:not(:disabled), '
        + 'button:not(:disabled):not([tabindex="-1"]), a[href], [tabindex="0"]'
      : 'button:not(:disabled), a[href], select:not(:disabled), [tabindex="0"]'
    panelRef.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true })
    focusedOpen.current = true
  }, [effectiveLayer, focusOnOpen, open, panelRef, rectPlaced])

  const measure = useCallback(() => {
    const panel = panelRef.current
    if (!panel) return
    const anchorElement = anchorRef.current
    const anchor = anchorRect ?? anchorElement?.getBoundingClientRect() ?? null
    if (!anchor) return
    const rect = panel.getBoundingClientRect()
    // The content's natural height, not the box's: once `maxHeight` is applied
    // the box is capped at it, so content that arrives later (the account
    // menu's statuses) would be measured at the old height and stay clipped.
    const height = rect.height - panel.clientHeight + panel.scrollHeight
    const width = matchAnchorWidth && anchorElement
      ? anchorElement.getBoundingClientRect().width
      : null
    const next = placePopover({
      anchor,
      bounds: viewportBounds(),
      panel: { height, width: width ?? rect.width },
      placement,
    })
    const value: Placed = {
      left: next.left,
      maxHeight: next.maxHeight,
      top: next.top,
      width,
    }
    setRectPlaced((current) => (samePlacement(current, value) ? current : value))
  }, [anchorRect, anchorRef, matchAnchorWidth, panelRef, placement])

  // Measure every anchor through the same viewport geometry. The panel leaves
  // the page tree for the overlay host, so an overflow ancestor of the trigger
  // cannot be its clipping box: it is precisely what the portal escaped. This
  // also makes the first open deterministic — the layout effect measures before
  // the hidden panel is first painted, instead of waiting for a later resize.
  useLayoutEffect(() => {
    if (!open) {
      setRectPlaced(null)
      return undefined
    }
    measure()
    window.addEventListener('resize', measure)
    // Capture, so a scroll inside any ancestor — a message feed, a settings
    // form — moves the panel with its anchor rather than leaving it behind.
    window.addEventListener('scroll', measure, true)

    if (typeof ResizeObserver === 'undefined') {
      return () => {
        window.removeEventListener('resize', measure)
        window.removeEventListener('scroll', measure, true)
      }
    }
    const observer = new ResizeObserver(measure)
    const panel = panelRef.current
    const anchor = anchorRef.current
    if (panel) observer.observe(panel)
    if (anchor) observer.observe(anchor)
    // The viewport changes when the document's layout changes even in engines
    // that do not report an element-level resize for the anchor.
    observer.observe(document.body)
    // The capped panel box does not resize when its content grows, so watch
    // the content itself — including children mounted after the first open.
    const observeChildren = () => {
      if (!panel) return
      for (const child of Array.from(panel.children)) observer.observe(child)
    }
    observeChildren()
    const mutations = new MutationObserver(() => {
      observeChildren()
      measure()
    })
    if (panel) mutations.observe(panel, { childList: true })
    return () => {
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
      observer.disconnect()
      mutations.disconnect()
    }
  }, [anchorRef, measure, open, panelRef])

  const placed = rectPlaced

  usePopoverOutsidePress({
    active: open && !overlay.covered,
    anchorRef,
    closeOnOutsideActivation,
    layer: overlay.layer,
    onClose: requestClose,
    panelRef,
  })

  if (!overlay.mounted) return null

  return (
    <OverlayPortal>
      <div
        aria-label={label}
        className={className}
        data-nessie-private={privateContent ? 'overlay' : undefined}
        id={id}
        onKeyDown={onKeyDown}
        ref={panelRef}
        role={role}
        style={{
          position: 'fixed',
          ...overlay.layerStyle,
          // Until the first measurement the panel is laid out but not painted:
          // it has to be in the DOM at its natural size to be measured at all.
          ...(placed
            ? { left: placed.left, maxHeight: placed.maxHeight, top: placed.top }
            : { left: 0, top: 0, visibility: 'hidden' as const }),
          ...(placed?.width === null || placed?.width === undefined
            ? undefined
            : { width: placed.width }),
          ...(overlay.closing ? { pointerEvents: 'none' as const } : undefined),
          ...style,
        }}
      >
        {children}
      </div>
    </OverlayPortal>
  )
}

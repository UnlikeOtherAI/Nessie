import { useEffect, type RefObject } from 'react'

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

/**
 * Minimal modal a11y for a panel rendered as `role="dialog" aria-modal="true"`:
 * moves focus into the panel on mount (or its supplied initial control), traps
 * Tab within it, closes on Escape, and restores focus to the previously-focused
 * element on unmount. The panel element should carry `tabIndex={-1}` so it can
 * receive focus when it has no focusable children yet.
 */
export const useModalA11y = (
  panelRef: RefObject<HTMLElement | null>,
  onClose: () => void,
  enabled = true,
  initialFocusRef?: RefObject<HTMLElement | null>,
): void => {
  useEffect(() => {
    if (!enabled) {
      return
    }
    const panel = panelRef.current
    if (!panel) {
      return
    }
    const previouslyFocused = document.activeElement as HTMLElement | null

    const focusables = (): HTMLElement[] =>
      Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (element) => !element.hasAttribute('data-modal-focus-guard') && element.getClientRects().length > 0
          && element.tabIndex >= 0 && getComputedStyle(element).visibility !== 'hidden'
          && !element.closest('[hidden], [inert], [aria-hidden="true"]'),
      )

    // Native Tab order crosses a child browsing context without delivering its
    // keydown to this document. Guards contain that exit in the owning modal;
    // a focusable shadow host can delegate entry to its protected iframe.
    const guard = (edge: 'start' | 'end') => {
      const element = document.createElement('span')
      element.tabIndex = 0
      element.setAttribute('data-modal-focus-guard', edge)
      element.setAttribute('data-nessie-site-agent-ignore', '')
      Object.assign(element.style, { position: 'fixed', width: '1px', height: '1px', opacity: '0' })
      element.addEventListener('focus', () => {
        const items = focusables()
        ;(edge === 'start' ? items[items.length - 1] ?? panel : items[0] ?? panel).focus()
      })
      return element
    }
    const start = guard('start')
    const end = guard('end')
    panel.prepend(start)
    panel.append(end)

    ;(initialFocusRef?.current ?? focusables()[0] ?? panel).focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        // A modal owns Escape exclusively: without this, the same keypress
        // also reaches window-level listeners (e.g. the reply panel's
        // close-on-Escape) and dismisses the surface under the dialog.
        event.stopPropagation()
        onClose()
        return
      }
      if (event.key !== 'Tab') {
        return
      }
      const items = focusables()
      const first = items[0]
      const last = items[items.length - 1]
      if (!first || !last) {
        event.preventDefault()
        return
      }
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    // Disabling or removing the focused control can send focus to the body.
    // Keep that loss inside the dialog without stealing focus from a newer
    // overlay, whose control will already be the document's active element.
    let active = true
    let recoveryFrame: number | undefined
    const ownerWindow = panel.ownerDocument.defaultView
    const onFocusOut = () => {
      if (recoveryFrame !== undefined) ownerWindow?.cancelAnimationFrame(recoveryFrame)
      // Native pointer focus dispatches blur before focus. A microtask can run
      // between them, see the temporary body focus and steal the input's turn.
      recoveryFrame = ownerWindow?.requestAnimationFrame(() => {
        recoveryFrame = undefined
        if (active && panel.isConnected && document.activeElement === document.body) {
          panel.focus({ preventScroll: true })
        }
      })
    }

    panel.addEventListener('focusout', onFocusOut)
    panel.addEventListener('keydown', onKeyDown)
    return () => {
      active = false
      if (recoveryFrame !== undefined) ownerWindow?.cancelAnimationFrame(recoveryFrame)
      panel.removeEventListener('focusout', onFocusOut)
      panel.removeEventListener('keydown', onKeyDown)
      start.remove()
      end.remove()
      previouslyFocused?.focus?.()
    }
  }, [enabled, initialFocusRef, panelRef, onClose])
}

import { useEffect, type RefObject } from 'react'

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  '[contenteditable]:not([contenteditable="false"])',
  'details > summary:first-of-type',
  'iframe',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

const insideClosedDetails = (element: HTMLElement): boolean => {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (parent.localName === 'details' && !parent.hasAttribute('open')
      && !parent.querySelector(':scope > summary')?.contains(element)) return true
  }
  return false
}

const readableFrameDocument = (frame: HTMLIFrameElement): Document | null => {
  if (frame.hasAttribute('sandbox') && !frame.sandbox.contains('allow-same-origin')) return null
  const source = frame.getAttribute('src')
  if (!frame.hasAttribute('srcdoc') && source && source !== 'about:blank') {
    let target: URL
    try { target = new URL(source, frame.ownerDocument.baseURI) } catch { return null }
    if (target.origin !== new URL(frame.ownerDocument.URL).origin) return null
  }
  // A same-origin URL can redirect or the frame can navigate after loading.
  try { return frame.contentDocument } catch (error) {
    if (error instanceof DOMException && error.name === 'SecurityError') return null
    throw error
  }
}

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

    const focusables = (root: ParentNode = panel): HTMLElement[] =>
      Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (element) => !element.hasAttribute('data-modal-focus-guard') && element.getClientRects().length > 0
          // Editable regions and the first summary are native Tab stops even
          // when tabIndex reports -1. Explicit negative tabindex still opts out.
          && (element.tabIndex >= 0 || !element.hasAttribute('tabindex')
            && (element.isContentEditable || element.matches('details > summary:first-of-type')))
          && !element.matches(':disabled') && getComputedStyle(element).visibility !== 'hidden'
          && !insideClosedDetails(element)
          && !element.closest('[hidden], [inert], [aria-hidden="true"]'),
      )

    const focusTarget = (target: HTMLElement | undefined, reverse = false): void => {
      if (target?.localName === 'iframe') {
        // Same-origin document previews have their own native Tab order. Focus
        // the edge control, so wrapping backwards does not land on the frame's
        // body and make the next Tab re-enter its first input. A protected frame
        // exposes no document; its browser-owned focus remains on the iframe.
        const child = readableFrameDocument(target as HTMLIFrameElement)
        const items = child ? focusables(child) : []
        const nested = reverse ? items.at(-1) : items[0]
        if (nested) { focusTarget(nested, reverse); return }
      }
      ;(target ?? panel).focus()
    }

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
        focusTarget(edge === 'start' ? items.at(-1) : items[0], edge === 'start')
      })
      return element
    }
    const start = guard('start')
    const end = guard('end')
    panel.prepend(start)
    panel.append(end)

    focusTarget(initialFocusRef?.current ?? focusables()[0])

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
        focusTarget(last, true)
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        focusTarget(first)
      }
    }

    // Disabling or removing the focused control can send focus to the body.
    // Keep that loss inside the dialog without stealing focus from a newer
    // overlay, whose control will already be the document's active element.
    let active = true
    let focusedControl = panel.contains(document.activeElement) ? document.activeElement : null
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
    const onFocusIn = (event: FocusEvent) => { focusedControl = event.target as Element | null }
    // WebKit can remove the active field without dispatching focusout. Observe
    // this panel's removals and use the same settled recovery as native blur.
    const observer = ownerWindow ? new ownerWindow.MutationObserver(() => {
      if (focusedControl && !panel.contains(focusedControl)) onFocusOut()
    }) : null
    observer?.observe(panel, { childList: true, subtree: true })

    panel.addEventListener('focusin', onFocusIn)
    panel.addEventListener('focusout', onFocusOut)
    panel.addEventListener('keydown', onKeyDown)
    return () => {
      active = false
      if (recoveryFrame !== undefined) ownerWindow?.cancelAnimationFrame(recoveryFrame)
      observer?.disconnect()
      panel.removeEventListener('focusin', onFocusIn)
      panel.removeEventListener('focusout', onFocusOut)
      panel.removeEventListener('keydown', onKeyDown)
      start.remove()
      end.remove()
      previouslyFocused?.focus?.()
    }
  }, [enabled, initialFocusRef, panelRef, onClose])
}

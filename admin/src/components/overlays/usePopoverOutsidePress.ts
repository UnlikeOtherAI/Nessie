import { useEffect, type RefObject } from 'react'

type OutsidePress = {
  active: boolean
  anchorRef: RefObject<HTMLElement | null>
  closeOnOutsideActivation?: boolean
  layer: number
  onClose: () => void
  panelRef: RefObject<HTMLElement | null>
}
type Registration = OutsidePress & { document: Document }
const popovers = new Set<Registration>()
const pendingGestures = new WeakMap<Document, () => void>()

const consume = (event: Event) => {
  event.preventDefault()
  event.stopImmediatePropagation()
}

// Closing may unmount the entire menu at pointerdown. Keep the rest of that
// gesture out of the page even after its component and listeners are gone.
const consumeRelease = (doc: Document) => {
  pendingGestures.get(doc)?.()
  const types = ['pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend',
    'click', 'auxclick', 'contextmenu'] as const
  const detach = () => {
    for (const type of types) doc.removeEventListener(type, stop, true)
    doc.removeEventListener('pointerdown', detach, true)
    doc.removeEventListener('pointercancel', detach, true)
    doc.defaultView?.removeEventListener('blur', detach)
    pendingGestures.delete(doc)
  }
  const stop = (event: Event) => {
    // Keyboard and assistive activation are independent of the pointer press.
    if (event.type === 'click' && (event as MouseEvent).detail === 0) return
    consume(event)
    if (event.type === 'click' || event.type === 'auxclick' || event.type === 'contextmenu') detach()
  }
  for (const type of types) doc.addEventListener(type, stop, { capture: true, passive: false })
  // A scroll/cancel may produce no click. The next press must work normally.
  doc.addEventListener('pointerdown', detach, true)
  doc.addEventListener('pointercancel', detach, true)
  doc.defaultView?.addEventListener('blur', detach)
  pendingGestures.set(doc, detach)
}

const isHigherOverlay = (target: Node, panel: HTMLElement, layer: number): boolean => {
  const element = target.nodeType === 1 ? target as Element : target.parentElement
  const slot = element?.closest('.admin-overlay-slot')
  if (!slot || slot === panel.closest('.admin-overlay-slot')) return false
  const surface = slot.firstElementChild
  const view = panel.ownerDocument.defaultView
  return Boolean(surface && view && Number(view.getComputedStyle(surface).zIndex) > layer)
}

/** The first outside press dismisses only the top menu, without activating the page. */
export const usePopoverOutsidePress = (options: OutsidePress): void => {
  const { active, anchorRef, closeOnOutsideActivation = false, layer, onClose, panelRef } = options
  useEffect(() => {
    const panel = panelRef.current
    if (!active || !panel) return undefined
    const doc = panel.ownerDocument
    const registration = { active, anchorRef, closeOnOutsideActivation, layer, onClose, panelRef, document: doc }
    // Sibling popovers on the same layer are mutually exclusive; keep parent/child
    // submenus open when the new popover's anchor lives inside an existing panel.
    const anchor = anchorRef.current
    for (const entry of [...popovers]) {
      if (entry.document !== doc || entry.layer !== layer) continue
      const existingPanel = entry.panelRef.current
      const existingAnchor = entry.anchorRef.current
      if ((existingPanel && anchor && existingPanel.contains(anchor))
        || (existingAnchor && panel.contains(existingAnchor))) continue
      entry.onClose()
    }
    popovers.add(registration)
    const onPress = (event: MouseEvent) => {
      // A direct activation can arrive without pointerdown or a focus change.
      // A pointer click belongs to the gesture already handled at pointerdown.
      if (event.type === 'click' && event.detail !== 0) return
      const top = [...popovers].filter((entry) => entry.document === doc)
        .reduce((highest, entry) => entry.layer >= highest.layer ? entry : highest, registration)
      if (top !== registration) return
      const target = event.target
      const domNode = doc.defaultView?.Node
      if (!domNode || !(target instanceof domNode)) return
      if (panel.contains(target) || anchorRef.current?.contains(target)) return
      // A dialog opened from the menu owns its controls until it closes.
      if (isHigherOverlay(target, panel, layer)) return
      if (event.type === 'pointerdown') {
        consume(event)
        consumeRelease(doc)
      }
      onClose()
    }
    doc.addEventListener('pointerdown', onPress, true)
    if (closeOnOutsideActivation) doc.addEventListener('click', onPress, true)
    return () => {
      popovers.delete(registration)
      doc.removeEventListener('pointerdown', onPress, true)
      if (closeOnOutsideActivation) doc.removeEventListener('click', onPress, true)
    }
  }, [active, anchorRef, closeOnOutsideActivation, layer, onClose, panelRef])
}

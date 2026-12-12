import type { SiteAgentCommand, SiteAgentResult } from './contract.js'
import { isSiteAgentVisible, SiteObserver } from './observer.js'
import { SITE_AGENT_FILL_TYPES } from './control-support.js'
import { siteAgentEditableControl } from './editable-control.js'
import { executeSiteAgentCallback } from './capability-execution.js'
import { siteAgentControlGestures, siteAgentControlModifiers, siteAgentTargetPoint } from './control-gestures.js'
import { dispatchSiteAgentEvent } from './control-events.js'

export const prepareSiteAgentTarget = (element: Element, document: Document): string | null => {
  if (!element.isConnected) return 'stale_target'
  if (element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true') return 'disabled'
  if (!isSiteAgentVisible(element)) return 'not_visible'
  element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
  if (!element.isConnected || !isSiteAgentVisible(element)) return 'stale_target'
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return 'not_visible'
  return siteAgentTargetPoint(element as HTMLElement, document) ? null : 'covered'
}

const setNativeValue = (element: HTMLInputElement | HTMLTextAreaElement, value: string): void => {
  const prototype = element instanceof HTMLInputElement
    ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value')
  if (!descriptor?.set) throw new Error('value_setter_unavailable')
  descriptor.set.call(element, value)
  dispatchSiteAgentEvent(element, new Event('input', { bubbles: true }))
}

/** Only observed refs and closed operations are accepted. Dispatch is never business success. */
export const executeSiteCommand = async (
  observer: SiteObserver,
  document: Document,
  command: SiteAgentCommand,
  signal?: AbortSignal,
  current: () => boolean = () => true,
  allowNavigation?: (destination: URL) => boolean,
  allowActivation?: (element: Element) => boolean,
): Promise<SiteAgentResult> => {
  if (command.kind === 'inspect') {
    return { status: 'observed', value: await observer.inspect(command.limit, signal) }
  }
  if (signal?.aborted) return { status: 'failed', error: 'cancelled' }
  if (!current()) return { status: 'failed', error: 'stale_page' }
  if (command.kind === 'click') {
    const element = observer.resolve(command.ref)
    if (!element || !(element instanceof HTMLElement)) return { status: 'failed', error: 'stale_target' }
    if (allowActivation && !allowActivation(element)) return { status: 'failed', error: 'activation_forbidden' }
    if (element instanceof HTMLInputElement && element.type === 'file') {
      return { status: 'unsupported', error: 'file_input' }
    }
    const link = element.closest('a[href],area[href]')
    if (link && allowNavigation && !allowNavigation(new URL(link.getAttribute('href')!, document.baseURI))) {
      return { status: 'unsupported', error: 'navigation_forbidden' }
    }
    const failure = prepareSiteAgentTarget(element, document)
    if (failure) return { status: 'failed', error: failure }
    const gesture = command.gesture ?? 'primary'
    const supported = siteAgentControlModifiers(element)
    if (!siteAgentControlGestures(element).includes(gesture)
      || Object.entries(command.modifiers ?? {}).some(([key, value]) => value && !supported.includes(
        key as typeof supported[number]))) return { status: 'unsupported', error: 'unsupported_gesture' }
    const point = siteAgentTargetPoint(element, document)
    if (!point) return { status: 'failed', error: 'covered' }
    observer.invalidate()
    try {
      const dispatch = (type: string, detail: number) => element.dispatchEvent(new MouseEvent(type, {
        bubbles: true, cancelable: true, composed: true, view: document.defaultView,
        clientX: point.x, clientY: point.y, button: gesture === 'context' ? 2 : 0, detail,
        shiftKey: command.modifiers?.shift === true, ctrlKey: command.modifiers?.control === true,
        metaKey: command.modifiers?.meta === true,
      }))
      const pointAvailable = () => {
        const available = siteAgentTargetPoint(element, document)
        return Boolean(available && available.x === point.x && available.y === point.y)
      }
      element.focus({ preventScroll: true })
      if (signal?.aborted || !current() || prepareSiteAgentTarget(element, document) || !pointAvailable()) {
        return { status: 'failed', error: 'stale_target' }
      }
      if (link && allowNavigation && !allowNavigation(new URL(link.getAttribute('href')!, document.baseURI))) {
        return { status: 'unsupported', error: 'navigation_forbidden' }
      }
      if (allowActivation && !allowActivation(element)) return { status: 'failed', error: 'activation_forbidden' }
      if (gesture === 'context') dispatch('contextmenu', 0)
      else {
        // A primary command is semantic activation, like HTMLElement.click().
        // Press abstractions use detail=0 to distinguish it from an incomplete mouse gesture.
        dispatch('click', gesture === 'primary' ? 0 : 1)
        if (gesture === 'double') {
          await Promise.resolve()
          if (signal?.aborted || !current() || !observer.contains(element)
            || prepareSiteAgentTarget(element, document)
            || !pointAvailable()
            || !siteAgentControlGestures(element).includes('double')) {
            return { status: 'outcome_unknown', error: 'target_changed_during_gesture' }
          }
          dispatch('click', 2)
          await Promise.resolve()
          if (signal?.aborted || !current() || !observer.contains(element)
            || prepareSiteAgentTarget(element, document) || !pointAvailable()) {
            return { status: 'outcome_unknown', error: 'target_changed_during_gesture' }
          }
          dispatch('dblclick', 2)
        }
      }
      return { status: 'dispatched' }
    } catch {
      // An event handler may already have produced a side effect.
      return { status: 'outcome_unknown', error: 'dispatch_threw' }
    }
  }
  const fields: { ref: string; status: 'dispatched' | 'failed' | 'outcome_unknown'; error?: string }[] = []
  for (const field of command.fields) {
    if (signal?.aborted) {
      fields.push({ ref: field.ref, status: 'outcome_unknown', error: 'cancelled_after_dispatch' })
      break
    }
    const element = observer.resolve(field.ref)
    const semantic = element && siteAgentEditableControl(element)
    if (element instanceof HTMLElement && semantic) {
      const failure = prepareSiteAgentTarget(element, document)
      if (failure) { fields.push({ ref: field.ref, status: 'failed', error: failure }); break }
      try {
        const bounded = AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(15_000)])
        const changed = await executeSiteAgentCallback(bounded, () => {
          if (!current()) throw new Error('stale_target')
          return semantic.fill(field.value, { signal: bounded })
        })
        fields.push(changed ? { ref: field.ref, status: 'dispatched' }
          : { ref: field.ref, status: 'failed', error: 'editor_refused' })
      } catch (error) {
        fields.push(error instanceof Error && error.message === 'stale_target'
          ? { ref: field.ref, status: 'failed', error: 'stale_target' }
          : { ref: field.ref, status: 'outcome_unknown', error: 'dispatch_threw' })
      }
      if (fields.at(-1)?.status !== 'dispatched') break
      continue
    }
    if (!element || !(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) {
      fields.push({ ref: field.ref, status: 'failed', error: 'stale_target' })
      break
    }
    if (element.readOnly || (element instanceof HTMLInputElement && !SITE_AGENT_FILL_TYPES.has(element.type))) {
      fields.push({ ref: field.ref, status: 'failed', error: 'unsupported_field' })
      break
    }
    const failure = prepareSiteAgentTarget(element, document)
    if (failure) {
      fields.push({ ref: field.ref, status: 'failed', error: failure })
      break
    }
    try {
      const observedValue = element.value
      element.focus({ preventScroll: true })
      if (!current() || document.activeElement !== element || element.value !== observedValue) {
        fields.push({ ref: field.ref, status: 'failed', error: 'stale_target' }); break
      }
      if (element.readOnly || (element instanceof HTMLInputElement && !SITE_AGENT_FILL_TYPES.has(element.type))) {
        fields.push({ ref: field.ref, status: 'failed', error: 'unsupported_field' }); break
      }
      const focusedFailure = prepareSiteAgentTarget(element, document)
      if (focusedFailure) { fields.push({ ref: field.ref, status: 'failed', error: focusedFailure }); break }
      if (!current() || document.activeElement !== element || element.value !== observedValue) {
        fields.push({ ref: field.ref, status: 'failed', error: 'stale_target' }); break
      }
      setNativeValue(element, field.value)
      await Promise.resolve()
      fields.push(element.value === field.value
        ? { ref: field.ref, status: 'dispatched' }
        : { ref: field.ref, status: 'outcome_unknown', error: 'value_reverted' })
    } catch {
      fields.push({ ref: field.ref, status: 'outcome_unknown', error: 'dispatch_threw' })
    }
    if (fields.at(-1)?.status !== 'dispatched') break
  }
  observer.invalidate()
  const uncertain = fields.some((field) => field.status === 'outcome_unknown')
  return { status: uncertain ? 'outcome_unknown' : fields.some((field) => field.status === 'failed')
    ? 'failed' : 'dispatched', value: fields }
}

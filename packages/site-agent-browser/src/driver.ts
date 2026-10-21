import type { SiteAgentCommand, SiteAgentResult } from './contract.js'
import { isSiteAgentVisible, SiteObserver } from './observer.js'
import { SITE_AGENT_FILL_TYPES } from './control-support.js'
import { siteAgentEditableControl } from './editable-control.js'
import { executeSiteAgentCallback } from './capability-execution.js'

export const prepareSiteAgentTarget = (element: Element, document: Document): string | null => {
  if (!element.isConnected) return 'stale_target'
  if (element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true') return 'disabled'
  if (!isSiteAgentVisible(element)) return 'not_visible'
  element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
  if (!element.isConnected || !isSiteAgentVisible(element)) return 'stale_target'
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return 'not_visible'
  const x = rect.left + rect.width / 2
  const y = rect.top + rect.height / 2
  if (x < 0 || y < 0 || x >= document.documentElement.clientWidth || y >= document.documentElement.clientHeight) {
    return 'not_visible'
  }
  const top = document.elementFromPoint(x, y)
  if (!top || (top !== element && !element.contains(top))) return 'covered'
  return null
}

const setNativeValue = (element: HTMLInputElement | HTMLTextAreaElement, value: string): void => {
  const prototype = element instanceof HTMLInputElement
    ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value')
  if (!descriptor?.set) throw new Error('value_setter_unavailable')
  descriptor.set.call(element, value)
  element.dispatchEvent(new Event('input', { bubbles: true }))
  element.dispatchEvent(new Event('change', { bubbles: true }))
}

/** Only observed refs and closed operations are accepted. Dispatch is never business success. */
export const executeSiteCommand = async (
  observer: SiteObserver,
  document: Document,
  command: SiteAgentCommand,
  signal?: AbortSignal,
): Promise<SiteAgentResult> => {
  if (command.kind === 'inspect') {
    return { status: 'observed', value: await observer.inspect(command.limit, signal) }
  }
  if (signal?.aborted) return { status: 'failed', error: 'cancelled' }
  if (command.kind === 'click') {
    const element = observer.resolve(command.ref)
    if (!element || !(element instanceof HTMLElement)) return { status: 'failed', error: 'stale_target' }
    if (element instanceof HTMLInputElement && element.type === 'file') {
      return { status: 'unsupported', error: 'file_input' }
    }
    const failure = prepareSiteAgentTarget(element, document)
    if (failure) return { status: 'failed', error: failure }
    observer.invalidate()
    try {
      element.click()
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
        const changed = await executeSiteAgentCallback(bounded, () => semantic.fill(field.value, { signal: bounded }))
        fields.push(changed ? { ref: field.ref, status: 'dispatched' }
          : { ref: field.ref, status: 'failed', error: 'editor_refused' })
      } catch { fields.push({ ref: field.ref, status: 'outcome_unknown', error: 'dispatch_threw' }) }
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
      element.focus({ preventScroll: true })
      const focusedFailure = prepareSiteAgentTarget(element, document)
      if (focusedFailure) { fields.push({ ref: field.ref, status: 'failed', error: focusedFailure }); break }
      setNativeValue(element, field.value)
      element.blur()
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

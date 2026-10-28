import { executeSiteCommand, prepareSiteAgentTarget } from './driver.js'
import { isRecord, type SiteAgentResult } from './contract.js'
import { SiteObserver, isSiteAgentPrivate, isSiteAgentVisible } from './observer.js'
import { WebMcpCapabilityIndex } from './capability-index.js'
import { readSiteAgentClick, SITE_AGENT_GESTURES, SITE_AGENT_MODIFIERS } from './control-gestures.js'
import { dispatchSiteAgentEvent, isSiteAgentEvent } from './control-events.js'
import { captureSiteAgentScreenshot } from './screenshot.js'

export const PAGE_TOOL_NAMES = [
  'page_inspect', 'page_click', 'page_fill', 'page_blur', 'page_select', 'page_scroll', 'help_show', 'page_back', 'page_tool_execute',
  'page_screenshot',
] as const
export type PageToolName = typeof PAGE_TOOL_NAMES[number]
export type PageToolDescriptor = {
  name: PageToolName
  description: string
  inputSchema: Record<string, unknown>
  annotations?: { readOnlyHint: boolean; untrustedContentHint: boolean; consequentialHint: boolean }
}
export type PageToolOptions = {
  document: Document
  epoch: () => string
  roots: () => readonly Element[]
  showHelp: (mode: 'help' | 'chat') => void | boolean
  back: () => void | boolean | Promise<void | boolean>
  allowNavigation?: (destination: URL) => boolean
  authorize?: () => Promise<boolean>
  beforeInspect?: () => Promise<void>
  beforeAction?: () => Promise<void>
  available?: () => boolean
  onCapabilitiesChanged?: () => void
}

const string = { type: 'string', minLength: 1, maxLength: 80 }
const input = (properties: Record<string, unknown>, required: string[]) => ({
  type: 'object', properties, required, additionalProperties: false,
})
export const PAGE_TOOL_DESCRIPTORS: PageToolDescriptor[] = [
  { name: 'page_screenshot', description: 'DOM-render a bounded image of this viewport. The preview appears in chat; '
      + 'the assistant receives capture metadata, not pixels. Private fields and assistant layers are excluded. '
      + 'Some embedded content cannot be captured.',
    inputSchema: input({}, []) },
  { name: 'page_inspect', description: 'Read the page and live refs. Native selects expose 20 options; use the new select ref and optionsPage.nextOffset to read more.',
    inputSchema: { ...input({ limit: { type: 'integer', minimum: 1, maximum: 200 }, selectRef: string,
      optionOffset: { type: 'integer', minimum: 0, maximum: 20000 } }, []),
    dependentRequired: { optionOffset: ['selectRef'] } } },
  { name: 'page_click', description: 'Activate a live control with its observed primary/double/context gesture and optional declared shift/control/meta modifiers. Reinspect after activation.',
    inputSchema: input({ ref: string, gesture: { enum: SITE_AGENT_GESTURES },
      modifiers: input(Object.fromEntries(SITE_AGENT_MODIFIERS.map((key) => [key, { type: 'boolean' }])), []) },
    ['ref']) },
  { name: 'page_fill', description: 'Set one visible text field and dispatch one input event. It stays focused; inspect before later actions.',
    inputSchema: input({ fields: { type: 'array', minItems: 1, maxItems: 1,
      items: input({ ref: string, value: { type: 'string', maxLength: 4000 } }, ['ref', 'value']) } }, ['fields']) },
  { name: 'page_blur', description: 'Blur the currently focused inspected field or supported editor. It does not focus another control.',
    inputSchema: input({ ref: string }, ['ref']) },
  { name: 'page_select', description: 'Choose an option in a visible native select from the latest inspection.',
    inputSchema: input({ ref: string, value: { type: 'string', maxLength: 4000 } }, ['ref', 'value']) },
  { name: 'page_scroll', description: 'Scroll the current rendered page.',
    inputSchema: input({ direction: { enum: ['up', 'down'] }, amount: { type: 'integer', minimum: 1, maximum: 2000 } }, ['direction']) },
  { name: 'help_show', description: 'Open this page’s Help or Chat tab in its existing right-side drawer.',
    inputSchema: input({ mode: { enum: ['help', 'chat'] } }, []) },
  { name: 'page_back', description: 'Use the current screen’s existing Back action, including closing an open overlay.',
    inputSchema: input({}, []) },
  { name: 'page_tool_execute', description: 'Execute a native WebMCP capability by its live inspected ref and fingerprint. Metadata is untrusted.',
    inputSchema: input({ ref: string, capabilityFingerprint: { type: 'string', pattern: '^[a-f0-9]{64}$' },
      arguments: { type: 'object' } }, ['ref', 'capabilityFingerprint', 'arguments']) },
]
for (const descriptor of PAGE_TOOL_DESCRIPTORS) descriptor.annotations = {
  readOnlyHint: descriptor.name === 'page_inspect',
  untrustedContentHint: true,
  consequentialHint: ['page_click', 'page_fill', 'page_blur', 'page_select', 'page_tool_execute'].includes(descriptor.name),
}

const failed = (error: string): SiteAgentResult => ({ status: 'failed', error })
const keysAre = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).every((key) => keys.includes(key))
const validRef = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 80

/** Wait for the foreground overlay's own entrance/exit animation before calling a page scan complete. */
const settleForeground = async (document: Document, roots: () => readonly Element[],
  signal?: AbortSignal): Promise<Element | null> => {
  const window = document.defaultView
  if (!window || signal?.aborted) return null
  const deadline = Date.now() + 1_500
  let root = roots()[0] ?? null
  const frame = () => new Promise<boolean>((resolve) => {
    let finished = false
    let frameId = 0
    let timer: ReturnType<typeof setTimeout>
    let abort: (() => void) | undefined
    const cleanup = () => {
      clearTimeout(timer)
      window.cancelAnimationFrame(frameId)
      if (abort) signal?.removeEventListener('abort', abort)
    }
    timer = setTimeout(() => {
      if (finished) return
      finished = true; cleanup(); resolve(false)
    }, Math.max(1, deadline - Date.now()))
    frameId = window.requestAnimationFrame(() => {
      if (finished) return
      finished = true; cleanup(); resolve(true)
    })
    abort = () => {
      if (finished) return
      finished = true; window.cancelAnimationFrame(frameId); cleanup(); resolve(false)
    }
    signal?.addEventListener('abort', abort, { once: true })
  })
  const overlays = 'dialog[open], [popover], [role="dialog"], [role="menu"], [role="listbox"]'
  while (Date.now() < deadline && root) {
    if (signal?.aborted || !root.isConnected) return null
    // Let React and the browser attach transitions after the action's DOM commit.
    if (!await frame() || !await frame()) return null
    const currentRoot = roots()[0] ?? null
    if (currentRoot !== root) { root = currentRoot; continue }
    const animations = root.getAnimations({ subtree: true }).filter((animation) => {
      const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null
      return target instanceof Element && target.closest(overlays)
        && !target.closest('[data-nessie-assistant-panel]')
        && (animation.playState === 'running' || animation.pending)
    })
    if (!animations.length) {
      const nextRoot = roots()[0] ?? null
      if (nextRoot === root) return root
      root = nextRoot
      continue
    }
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    let timer: ReturnType<typeof setTimeout> | undefined
    let abort: (() => void) | undefined
    const completed = await Promise.race([
      Promise.all(animations.map((animation) => animation.finished.catch(() => undefined)))
        .then(() => 'finished' as const),
      new Promise<'timeout' | 'cancelled'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), remaining)
        abort = () => resolve('cancelled')
        signal?.addEventListener('abort', abort, { once: true })
      }),
    ])
    if (timer !== undefined) clearTimeout(timer)
    if (abort) signal?.removeEventListener('abort', abort)
    if (completed !== 'finished') return null
  }
  return null
}

/** Closing the assistant changes its portalled shell, never the observed application controls. */
const assistantMutation = (record: MutationRecord): boolean => {
  const element = record.target instanceof Element ? record.target : record.target.parentElement
  if (element?.closest('[data-nessie-site-agent-ignore], [data-nessie-assistant-panel]')) return true
  // Every overlay has its own slot. The assistant's scrim and dialog share that slot.
  const slot = element?.closest('.admin-overlay-slot')
  if (slot?.querySelector('[data-nessie-assistant-panel]')) return true
  const changed = [...record.addedNodes, ...record.removedNodes]
  return record.type === 'childList' && changed.length > 0 && changed.every((node) => node instanceof Element
    && (node.matches('[data-nessie-site-agent-ignore], [data-nessie-assistant-panel]')
      || node.querySelector('[data-nessie-assistant-panel]')))
}

/** A business-root mutation retires every control lease because sibling DOM may identify its record. */
const mutationTouchesRoot = (record: MutationRecord, root: Element | undefined): boolean => {
  if (!root) return false
  const target = record.target instanceof Element ? record.target : record.target.parentElement
  if (target && root.contains(target)) return true
  return [...record.addedNodes, ...record.removedNodes].some((node) =>
    root.contains(node) || (node instanceof Element && node.contains(root)))
}

/** One registry serves native WebMCP and the in-page agent; neither can reach application APIs. */
export const createPageTools = (options: PageToolOptions) => {
  const observer = new SiteObserver(options.document, (text) => text,
    { roots: options.roots, includeText: true, contextRevision: options.epoch })
  const index = new WebMcpCapabilityIndex(options.document, () => {
    observer.invalidate(); options.onCapabilitiesChanged?.()
  }, options.roots)
  let observedRoot = options.roots()[0]
  let businessRootRevision = 0
  const dispatchFence = (expectedEpoch: string, signal?: AbortSignal) => {
    const root = options.roots()[0]
    const revision = businessRootRevision
    return () => {
      flushPendingMutations()
      return !signal?.aborted && expectedEpoch === options.epoch() && root === options.roots()[0]
        && revision === businessRootRevision
    }
  }
  const processMutations = (records: MutationRecord[]) => {
    const attributeRecords = new Map<Element,
      Map<string, { first: MutationRecord; records: MutationRecord[] }>>()
    for (const record of records) {
      if (record.type !== 'attributes' || !(record.target instanceof Element) || !record.attributeName) continue
      const attributes = attributeRecords.get(record.target)
        ?? new Map<string, { first: MutationRecord; records: MutationRecord[] }>()
      const group = attributes.get(record.attributeName) ?? { first: record, records: [] }
      group.records.push(record)
      attributes.set(record.attributeName, group)
      attributeRecords.set(record.target, attributes)
    }
    const netNoOpAttributeRecords = new Set<MutationRecord>()
    for (const [target, attributes] of attributeRecords) {
      for (const [name, group] of attributes) {
        if (group.first.oldValue === target.getAttribute(name)) {
          group.records.forEach((record) => netNoOpAttributeRecords.add(record))
        }
      }
    }
    const businessMutations = records.filter((record) => !netNoOpAttributeRecords.has(record)
      && !assistantMutation(record))
    if (!businessMutations.length) return
    const root = options.roots()[0]
    if (root !== observedRoot) {
      observedRoot = root
      businessRootRevision++
      observer.invalidate()
    } else if (businessMutations.some((record) => mutationTouchesRoot(record, root))) {
      businessRootRevision++
      observer.invalidate()
    } else observer.invalidateSnapshot()
    index.invalidate()
  }
  const mutations = new MutationObserver(processMutations)
  const flushPendingMutations = () => processMutations(mutations.takeRecords())
  mutations.observe(options.document.documentElement, {
    childList: true, subtree: true, characterData: true, attributes: true, attributeOldValue: true,
  })
  const scrolled = (event: Event) => {
    if (event.target instanceof Element
      && event.target.closest('[data-nessie-site-agent-ignore], [data-nessie-assistant-panel]')) return
    observer.invalidate(); index.invalidate()
  }
  options.document.addEventListener('scroll', scrolled, true)
  const interacted = (event: Event) => {
    if (!(event.target instanceof Element)
      || event.target.closest('[data-nessie-site-agent-ignore], [data-nessie-assistant-panel]')
      || !options.roots().some((root) => root.contains(event.target as Element))) return
    if (isSiteAgentEvent(event)) { observer.invalidateSnapshot(); index.invalidate() }
    else {
      if (['click', 'keydown', 'pointerdown'].includes(event.type) && !event.isTrusted) return
      observer.interacted(); index.invalidateInteraction()
    }
  }
  const interactionEvents = ['input', 'change', 'click', 'keydown', 'pointerdown'] as const
  interactionEvents.forEach((type) => options.document.addEventListener(type, interacted, true))

  const inspect = async (signal?: AbortSignal, limit = 200,
    selection?: { element: HTMLSelectElement; offset: number }): Promise<SiteAgentResult> => {
    if (options.available && !options.available()) return { status: 'unsupported', error: 'page_unavailable' }
    if (options.authorize && !await options.authorize()) return failed('host_session_required')
    await options.beforeInspect?.()
    if (signal?.aborted) return failed('cancelled')
    const epoch = options.epoch()
    const root = await settleForeground(options.document, options.roots, signal)
    if (!root) {
      if (epoch !== options.epoch()) return failed('stale_page')
      return failed(signal?.aborted ? 'cancelled' : 'page_transition_pending')
    }
    const retireChangedRoot = () => {
      observer.invalidate()
      index.invalidate()
      return failed('page_transition_pending')
    }
    try {
      const observation = await observer.inspectWithRevision(limit, signal, selection)
      const { snapshot, revision } = observation
      if (options.roots()[0] !== root) return retireChangedRoot()
      if (!observer.isCurrentRevision(revision)) return failed('page_changed')
      const capabilities = await index.inspect(snapshot.controls, PAGE_TOOL_DESCRIPTORS, !snapshot.truncated)
      if (epoch !== options.epoch()) return failed('stale_page')
      if (options.roots()[0] !== root) return retireChangedRoot()
      if (!observer.isCurrentRevision(revision)) return failed('page_changed')
      return { status: 'observed', value: { ...snapshot, ...capabilities, epoch } }
    } catch (error) {
      observer.invalidate()
      if (error instanceof Error && ['page_changed', 'stale_capabilities', 'cancelled'].includes(error.message)) {
        return failed(error.message)
      }
      throw error
    }
  }

  const execute = async (name: string, args: unknown, signal?: AbortSignal): Promise<SiteAgentResult> => {
    if (options.available && !options.available()) return { status: 'unsupported', error: 'page_unavailable' }
    if (name !== 'page_inspect' && options.authorize && !await options.authorize()) return failed('host_session_required')
    if (!isRecord(args) || !PAGE_TOOL_NAMES.some((item) => item === name)) return failed('invalid_tool')
    if (signal?.aborted) return failed('cancelled')
    if (name === 'page_inspect') {
      if (!keysAre(args, ['limit', 'selectRef', 'optionOffset']) || (args.limit !== undefined
        && (!Number.isInteger(args.limit) || Number(args.limit) < 1 || Number(args.limit) > 200))
        || (args.selectRef !== undefined && !validRef(args.selectRef))
        || (args.optionOffset !== undefined && (args.selectRef === undefined || !Number.isInteger(args.optionOffset)
          || Number(args.optionOffset) < 0 || Number(args.optionOffset) > 20000))) return failed('invalid_arguments')
      const selected = validRef(args.selectRef) ? observer.resolve(args.selectRef) : undefined
      if (args.selectRef !== undefined && !(selected instanceof HTMLSelectElement)) return failed('stale_target')
      return inspect(signal, args.limit === undefined ? 200 : Number(args.limit),
        selected instanceof HTMLSelectElement
          ? { element: selected, offset: Number(args.optionOffset) || 0 } : undefined)
    }
    if (name === 'page_screenshot') {
      if (!keysAre(args, [])) return failed('invalid_arguments')
      const epoch = options.epoch()
      if (!options.roots()[0]) return { status: 'unsupported', error: 'page_unavailable' }
      const root = await settleForeground(options.document, options.roots, signal)
      if (!root) {
        if (epoch !== options.epoch()) return failed('stale_page')
        return failed(signal?.aborted ? 'cancelled' : 'page_transition_pending')
      }
      try {
        const screenshot = await captureSiteAgentScreenshot(options.document, root, signal)
        if (signal?.aborted) return failed('cancelled')
        if (epoch !== options.epoch() || root !== options.roots()[0]
          || (options.available && !options.available())) return failed('stale_page')
        return { status: 'observed', value: screenshot }
      } catch (error) {
        return signal?.aborted ? failed('cancelled') : { status: 'unsupported', error: error instanceof Error
          && error.message === 'screenshot_unsupported_content' ? error.message : 'screenshot_unavailable' }
      }
    }
    const epoch = options.epoch()
    if (name === 'page_tool_execute') {
      if (!keysAre(args, ['ref', 'capabilityFingerprint', 'arguments']) || !validRef(args.ref)
        || typeof args.capabilityFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(args.capabilityFingerprint)
        || !isRecord(args.arguments)) return failed('invalid_arguments')
      const retained = index.retain(args.ref, args.capabilityFingerprint)
      if (!retained) return failed('stale_capability')
      await options.beforeAction?.()
      if (signal?.aborted || epoch !== options.epoch()) return failed('stale_page')
      if (!retained()) return failed('stale_capability')
      try { return await index.execute(args.ref, args.capabilityFingerprint, args.arguments, signal) }
      finally { observer.invalidate(); index.invalidate() }
    }
    if (name === 'help_show') {
      if (!keysAre(args, ['mode']) || (args.mode !== undefined && args.mode !== 'help' && args.mode !== 'chat')) return failed('invalid_arguments')
      const shown = options.showHelp(args.mode ?? 'help')
      observer.invalidate()
      return shown === false ? { status: 'unsupported', error: 'help_unavailable' } : { status: 'dispatched' }
    }
    if (name === 'page_back') {
      if (!keysAre(args, [])) return failed('invalid_arguments')
      if (await options.back() === false) return { status: 'unsupported', error: 'navigation_unavailable' }
      observer.invalidate()
      return { status: 'dispatched' }
    }
    if (name === 'page_fill') {
      if (!keysAre(args, ['fields']) || !Array.isArray(args.fields) || args.fields.length !== 1
        || !args.fields.every((field) => isRecord(field) && keysAre(field, ['ref', 'value']) && validRef(field.ref)
          && typeof field.value === 'string' && field.value.length <= 4000)) return failed('invalid_arguments')
      const fields = args.fields as { ref: string; value: string }[]
      const leases = fields.map((field) => observer.retain(field.ref))
      const targets = fields.map((field) => observer.resolve(field.ref))
      if (leases.some((lease) => !lease) || targets.some((target) => !target)) return failed('stale_target')
      await options.beforeAction?.()
      if (signal?.aborted || epoch !== options.epoch()) return failed('stale_page')
      const isCurrent = dispatchFence(epoch, signal)
      const results: SiteAgentResult[] = []
      for (let index = 0; index < fields.length; index += 1) {
        if (!isCurrent() || !leases[index]?.()) { results.push(failed('stale_target')); break }
        const result = await executeSiteCommand(observer, options.document,
          { kind: 'fill', fields: [fields[index]!] }, signal, isCurrent)
        results.push(result)
        if (result.status !== 'dispatched') break
      }
      observer.invalidate(); index.invalidate()
      return { status: results.every((result) => result.status === 'dispatched') ? 'dispatched'
        : results.some((result) => result.status === 'outcome_unknown') ? 'outcome_unknown' : 'failed', value: results }
    }
    if (name === 'page_click' && !readSiteAgentClick(args)) return failed('invalid_arguments')
    if (!keysAre(args, name === 'page_scroll' ? ['direction', 'amount']
      : name === 'page_click' ? ['ref', 'gesture', 'modifiers']
        : name === 'page_blur' ? ['ref'] : ['ref', 'value'])) {
      return failed('invalid_arguments')
    }
    if (name !== 'page_scroll' && !validRef(args.ref)) return failed('invalid_arguments')
    if (name === 'page_scroll' && (args.direction !== 'up' && args.direction !== 'down')) return failed('invalid_arguments')
    if (name === 'page_scroll' && args.amount !== undefined
      && (!Number.isInteger(args.amount) || Number(args.amount) < 1 || Number(args.amount) > 2000)) return failed('invalid_arguments')
    if (name === 'page_select' && (typeof args.value !== 'string' || args.value.length > 4000)) {
      return failed('invalid_arguments')
    }
    if (name === 'page_blur' && !keysAre(args, ['ref'])) return failed('invalid_arguments')
    // Keep the exact observed element across closing the assistant drawer. A new page/overlay still refuses it.
    const target = validRef(args.ref) ? observer.resolve(args.ref) : null
    const lease = validRef(args.ref) ? observer.retain(args.ref) : null
    if (args.ref !== undefined && !target) return failed('stale_target')
    await options.beforeAction?.()
    if (signal?.aborted) return failed('cancelled')
    if (epoch !== options.epoch()) return failed('stale_page')
    if (target && !lease?.()) return failed('stale_target')
    if (target && (!target.isConnected || isSiteAgentPrivate(target)
      || !options.roots().some((root) => root.contains(target)))) return failed('stale_target')
    const isCurrent = dispatchFence(epoch, signal)
    if (name === 'page_blur') {
      if (!validRef(args.ref)) return failed('invalid_arguments')
      const active = options.document.activeElement
      if (!(target instanceof HTMLElement) || !observer.canBlur(args.ref)) return failed('stale_target')
      if (!isCurrent() || !lease?.() || options.document.activeElement !== active) return failed('stale_target')
      if (!(active instanceof HTMLElement)) return failed('stale_target')
      active.blur()
      observer.invalidate(); index.invalidate()
      return { status: 'dispatched' }
    }
    if (name === 'page_scroll') {
      const root = options.roots()[0]
      const scroller = [...root?.querySelectorAll<HTMLElement>('.admin-page-body') ?? []]
        .find((element) => isSiteAgentVisible(element))
        ?? (root === options.document.body || root === options.document.documentElement
          ? options.document.scrollingElement : [root, ...root?.querySelectorAll<HTMLElement>('*') ?? []]
            .find((element) => element instanceof HTMLElement && isSiteAgentVisible(element)
              && element.scrollHeight > element.clientHeight
              && ['auto', 'scroll'].includes(options.document.defaultView?.getComputedStyle(element).overflowY ?? '')))
        ?? root
      scroller?.scrollBy({ top: (args.direction === 'up' ? -1 : 1) * (Number(args.amount) || 500), behavior: 'instant' })
      observer.invalidate()
      return { status: 'dispatched' }
    }
    if (name === 'page_select') {
      if (!(target instanceof HTMLSelectElement) || !isSiteAgentVisible(target) || target.disabled) {
        return failed('unsupported_option')
      }
      const choice = [...target.options].findIndex((option) => option.value === args.value && !option.disabled
        && !option.closest('optgroup[disabled]') && !isSiteAgentPrivate(option))
      if (choice < 0) return failed('unsupported_option')
      const optionSnapshot = [...target.options].map((option) => ({ option, value: option.value,
        disabled: option.disabled, groupDisabled: option.closest('optgroup')?.disabled === true,
        private: isSiteAgentPrivate(option) }))
      const failure = prepareSiteAgentTarget(target, options.document)
      if (failure) return failed(failure)
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex')?.set
      if (!setter) return failed('unsupported_option')
      const observedSelection = target.selectedIndex
      target.focus({ preventScroll: true })
      if (!isCurrent() || options.document.activeElement !== target) return failed('stale_target')
      const focusedFailure = prepareSiteAgentTarget(target, options.document)
      if (focusedFailure) return failed(focusedFailure)
      if (!isCurrent() || options.document.activeElement !== target
        || target.selectedIndex !== observedSelection || target.disabled
        || [...target.options].some((option, index) => {
          const observed = optionSnapshot[index]
          return !observed || observed.option !== option || observed.value !== option.value
            || observed.disabled !== option.disabled || observed.groupDisabled !== (option.closest('optgroup')?.disabled === true)
            || observed.private !== isSiteAgentPrivate(option)
        }) || target.options.length !== optionSnapshot.length) return failed('stale_target')
      setter.call(target, choice)
      const uncertainSelection = (error: string): SiteAgentResult => {
        observer.invalidate(); index.invalidate()
        return { status: 'outcome_unknown', error }
      }
      if (!isCurrent()) return uncertainSelection('target_changed_after_selection')
      dispatchSiteAgentEvent(target, new Event('input', { bubbles: true }))
      if (!isCurrent()) return uncertainSelection('target_changed_after_input')
      dispatchSiteAgentEvent(target, new Event('change', { bubbles: true }))
      observer.invalidate(); index.invalidate()
      return target.selectedIndex === choice ? { status: 'dispatched' }
        : { status: 'outcome_unknown', error: 'value_reverted' }
    }
    // The low-level driver accepts only this just-inspected reference. It checks visibility and occlusion again.
    if (!validRef(args.ref)) return failed('invalid_arguments')
    return executeSiteCommand(observer, options.document, { kind: 'click', ...readSiteAgentClick(args)! },
      signal, isCurrent, options.allowNavigation)
  }

  return { descriptors: PAGE_TOOL_DESCRIPTORS, inspect, execute,
    invalidate: () => { observer.invalidate(); index.invalidate() },
    dispose: () => {
      mutations.disconnect(); options.document.removeEventListener('scroll', scrolled, true)
      interactionEvents.forEach((type) => options.document.removeEventListener(type, interacted, true))
      observer.invalidate(); index.dispose()
    } }
}

export type PageTools = ReturnType<typeof createPageTools>

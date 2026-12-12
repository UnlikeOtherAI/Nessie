import { SITE_AGENT_FILL_TYPES, siteAgentInputOperations } from './control-support.js'
import { siteAgentEditableControl } from './editable-control.js'
import { siteAgentControlGestures, siteAgentControlModifiers } from './control-gestures.js'
import type { SiteAgentGesture, SiteAgentModifier } from './control-gestures.js'

export type ObservedControl = {
  ref: string
  role: string
  name: string
  disabled: boolean
  type?: string
  operations?: ('click' | 'fill' | 'select' | 'blur')[]
  gestures?: SiteAgentGesture[]
  modifiers?: SiteAgentModifier[]
  state?: { checked?: boolean | 'mixed'; indeterminate?: boolean; selected?: boolean;
    pressed?: boolean | 'mixed'; expanded?: boolean }
  options?: { value: string; name: string; disabled: boolean; selected: boolean }[]
  optionsPage?: { offset: number; total: number; nextOffset?: number; truncated: boolean }
}

export type SiteSnapshot = {
  url: string
  text?: string
  controls: ObservedControl[]
  visited: number
  truncated: boolean
  gaps: string[]
  webmcp: 'absent' | 'present_unverified'
}

const CONTROL_TAGS = new Set(['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA', 'SUMMARY'])
const CONTROL_ROLES = new Set(['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
  'checkbox', 'radio', 'option', 'combobox', 'textbox', 'searchbox', 'slider', 'spinbutton', 'switch', 'treeitem'])
const SKIP_SELECTOR = '[data-nessie-private], [data-nessie-site-agent-ignore], [hidden], [inert], [aria-hidden="true"]'
const MAX_VISITED = 20_000

const yieldToPage = async (): Promise<void> => {
  const scheduler = (globalThis as typeof globalThis & {
    scheduler?: { yield?: () => Promise<void> }
  }).scheduler
  if (scheduler?.yield) await scheduler.yield()
  else await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

const roleOf = (element: Element): string => {
  const explicit = element.getAttribute('role')
  if (explicit) return explicit
  if (element instanceof HTMLAnchorElement) return 'link'
  if (element instanceof HTMLButtonElement) return 'button'
  if (element.tagName === 'SUMMARY') return 'button'
  if (element instanceof HTMLInputElement) {
    if (element.type === 'checkbox') return 'checkbox'
    if (element.type === 'radio') return 'radio'
    if (element.type === 'range') return 'slider'
    if (element.type === 'number') return 'spinbutton'
    if (['button', 'submit', 'reset'].includes(element.type)) return 'button'
    return 'textbox'
  }
  if (element instanceof HTMLTextAreaElement) return 'textbox'
  if (element instanceof HTMLSelectElement) return 'combobox'
  return 'control'
}

const visibleLabelText = (element: Element): string => {
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const parts: string[] = []
  let node: Node | null
  while ((node = walker.nextNode()) && parts.length < 100) {
    const parent = node.parentElement
    if (parent && !parent.closest('script, style, template, input, textarea, select, option')
      && isSiteAgentVisible(parent)) parts.push(node.textContent ?? '')
  }
  return parts.join(' ')
}

export const siteAgentControlName = (element: Element): string => {
  const labelled = element.getAttribute('aria-label')
  if (labelled) return labelled
  const references = (element.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
    .map((id) => element.ownerDocument.getElementById(id))
    .filter((label): label is HTMLElement => Boolean(label && isSiteAgentVisible(label)))
  if (references.length) return references.map(visibleLabelText).join(' ')
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
    || element instanceof HTMLSelectElement) {
    const label = [...(element.labels ?? [])].filter(isSiteAgentVisible).map(visibleLabelText).join(' ')
    if (label) return label
  }
  // Values, placeholders, nested select options and contenteditable text are deliberately absent.
  if (element instanceof HTMLElement && element.isContentEditable) return ''
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return ''
  return visibleLabelText(element)
}

export const isSiteAgentPrivate = (element: Element): boolean => {
  if (element.matches(SKIP_SELECTOR) || element.closest(SKIP_SELECTOR)) return true
  const editable = element.closest('[contenteditable]')
  if (editable && (editable !== element || !siteAgentEditableControl(element))) return true
  if (element instanceof HTMLInputElement) {
    if (element.type === 'password' || element.type === 'hidden') return true
    const tokens = element.autocomplete.toLowerCase().split(/\s+/)
    if (tokens.some((token) => ['current-password', 'new-password', 'one-time-code'].includes(token)
      || token.startsWith('cc-'))) return true
  }
  return element instanceof HTMLElement && element.isContentEditable && !siteAgentEditableControl(element)
}

export const isSiteAgentVisible = (element: Element): boolean => {
  if (isSiteAgentPrivate(element) || element.getClientRects().length === 0) return false
  for (let current: Element | null = element; current; current = current.parentElement) {
    const style = element.ownerDocument.defaultView?.getComputedStyle(current)
    if (style?.visibility === 'hidden' || style?.visibility === 'collapse' || style?.display === 'none'
      || style?.opacity === '0') return false
  }
  return true
}

const isSiteAgentDisabled = (element: Element): boolean => element.matches(':disabled')
  || element.closest('[aria-disabled="true"]') !== null

/** Blur is advertised only for a visible, supported field that already owns focus. */
export const siteAgentCanBlur = (element: Element, document: Document): boolean => {
  if (!(element instanceof HTMLElement) || isSiteAgentPrivate(element) || !isSiteAgentVisible(element)
    || isSiteAgentDisabled(element)) return false
  const editable = siteAgentEditableControl(element)
  const supportedInput = element instanceof HTMLInputElement && SITE_AGENT_FILL_TYPES.has(element.type)
    && !element.readOnly
  const supportedNative = supportedInput || element instanceof HTMLTextAreaElement && !element.readOnly
    || element instanceof HTMLSelectElement
  const active = document.activeElement
  const privateActiveControl = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement
    || active instanceof HTMLSelectElement ? isSiteAgentPrivate(active) : false
  const privateActiveContent = active instanceof Element
    && (active.matches(SKIP_SELECTOR) || active.closest(SKIP_SELECTOR) !== null)
  const ownsFocus = active === element || Boolean(editable && active instanceof Element && element.contains(active))
  return ownsFocus && !privateActiveControl && !privateActiveContent && (supportedNative || Boolean(editable))
}

/** Scrolling exposes new controls before offscreen controls exhaust the observation budget. */
const inViewport = (element: Element): boolean => {
  const rect = element.getBoundingClientRect()
  let left = 0; let top = 0
  let right = element.ownerDocument.documentElement.clientWidth
  let bottom = element.ownerDocument.documentElement.clientHeight
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const style = element.ownerDocument.defaultView?.getComputedStyle(parent)
    const clip = parent.getBoundingClientRect()
    if (['auto', 'scroll', 'hidden', 'clip'].includes(style?.overflowX ?? '')) {
      left = Math.max(left, clip.left); right = Math.min(right, clip.right)
    }
    if (['auto', 'scroll', 'hidden', 'clip'].includes(style?.overflowY ?? '')) {
      top = Math.max(top, clip.top); bottom = Math.min(bottom, clip.bottom)
    }
  }
  return rect.bottom > top && rect.top < bottom && rect.right > left && rect.left < right
}

export type SiteObserverOptions = {
  roots?: () => readonly Element[]
  includeText?: boolean
  contextRevision?: () => string
}

type ControlLease = {
  element: Element
  markup: string
  formState: string
  blurFocus: Element | null
  root: Element
  contextRevision: string
  interactionRevision: number
  leaseGeneration: number
}

/** Live form properties are not reflected in outerHTML. Keep this signature private to a lease. */
const formStateOf = (element: Element): string => {
  if (element instanceof HTMLInputElement) {
    if (element.type === 'file' || element.type === 'password' || element.type === 'hidden') return ''
    const state: { checked?: boolean; indeterminate?: boolean; value?: string } = {}
    if (element.type === 'checkbox' || element.type === 'radio') state.checked = element.checked
    if (element.type === 'checkbox') state.indeterminate = element.indeterminate
    if (!['checkbox', 'radio', 'button', 'submit', 'reset', 'image'].includes(element.type)) {
      state.value = element.value
    }
    return JSON.stringify(state)
  }
  if (element instanceof HTMLTextAreaElement) return JSON.stringify({ value: element.value })
  if (element instanceof HTMLSelectElement) return JSON.stringify({
    selectedIndex: element.selectedIndex,
    selected: [...element.options].map((option) => option.selected),
  })
  return ''
}

const isCandidate = (element: Element): boolean => CONTROL_TAGS.has(element.tagName)
  || element.hasAttribute('data-nessie-site-agent-gestures')
  || Boolean(siteAgentEditableControl(element))
  || CONTROL_ROLES.has(element.getAttribute('role') ?? '')
  || (element instanceof HTMLElement && element.hasAttribute('tabindex') && element.tabIndex >= 0)

const operationsOf = (element: Element, document: Document): NonNullable<ObservedControl['operations']> => {
  let operations: NonNullable<ObservedControl['operations']>
  if (siteAgentEditableControl(element)) operations = ['click', 'fill']
  else if (element instanceof HTMLSelectElement) operations = ['click', 'select']
  else if (element instanceof HTMLInputElement) {
    operations = siteAgentInputOperations(element.type).filter((operation) => operation !== 'fill' || !element.readOnly)
  } else if (element instanceof HTMLTextAreaElement) operations = element.readOnly ? ['click'] : ['click', 'fill']
  else operations = ['click']
  if (siteAgentCanBlur(element, document)) operations.push('blur')
  return operations
}

const stateOf = (element: Element): ObservedControl['state'] => {
  const state: NonNullable<ObservedControl['state']> = {}
  for (const [key, attribute] of [['checked', 'aria-checked'], ['selected', 'aria-selected'],
    ['pressed', 'aria-pressed'], ['expanded', 'aria-expanded']] as const) {
    const value = element.getAttribute(attribute)
    if (value === 'true' || value === 'false') state[key] = value === 'true'
    else if (value === 'mixed' && (key === 'checked' || key === 'pressed')) state[key] = 'mixed'
  }
  if (element instanceof HTMLInputElement && ['checkbox', 'radio'].includes(element.type)) {
    state.checked = element.checked
    if (element.type === 'checkbox') state.indeterminate = element.indeterminate
  }
  return Object.keys(state).length ? state : undefined
}

/** One document's bounded refs, retired by the caller when their observed root changes. */
export class SiteObserver {
  private refs = new Map<string, ControlLease>()
  private nextRef = 0
  private revision = 0
  private leaseGeneration = 0
  private interactionRevision = 0

  // A customer has to opt into sharing semantic labels. The default never
  // exports page text, including names embedded in buttons or links.
  constructor(private readonly document: Document, private readonly redact: (text: string) => string = () => '',
    private readonly options: SiteObserverOptions = {}) {}

  invalidate(): void {
    this.refs.clear()
    this.revision += 1
    this.leaseGeneration += 1
  }

  /** Abort a partial scan; the caller decides whether the mutation also retires target leases. */
  invalidateSnapshot(): void { this.revision += 1 }

  interacted(): void { this.interactionRevision++; this.invalidate() }

  resolve(ref: string): Element | null {
    const lease = this.refs.get(ref)
    return lease && this.isCurrentLease(lease) ? lease.element : null
  }

  private isCurrentLease(lease: ControlLease): boolean {
    const { element } = lease
    return lease.leaseGeneration === this.leaseGeneration
      && lease.interactionRevision === this.interactionRevision
      && lease.contextRevision === (this.options.contextRevision?.() ?? '')
      && element.isConnected && element.outerHTML === lease.markup && formStateOf(element) === lease.formState
      && !isSiteAgentDisabled(element)
      && !isSiteAgentPrivate(element) && isSiteAgentVisible(element)
      && lease.root.isConnected && this.roots().includes(lease.root) && lease.root.contains(element)
  }

  contains(element: Element): boolean {
    return element.isConnected && isSiteAgentVisible(element) && this.roots().some((root) => root.contains(element))
  }

  /** A drawer may close before dispatch. Only the same unchanged observed control can be revalidated. */
  retain(ref: string): (() => boolean) | null {
    const lease = this.refs.get(ref)
    if (!lease || !this.isCurrentLease(lease)) return null
    return () => {
      if (!this.isCurrentLease(lease)) return false
      this.refs.set(ref, lease)
      return true
    }
  }

  /** Blur authority belongs to this exact observation and focused element, not its mutable public operations list. */
  canBlur(ref: string): boolean {
    const lease = this.refs.get(ref)
    return Boolean(lease?.blurFocus && this.document.activeElement === lease.blurFocus
      && this.isCurrentLease(lease) && siteAgentCanBlur(lease.element, this.document))
  }

  private roots(): readonly Element[] { return this.options.roots?.() ?? [this.document.documentElement] }

  async inspect(limit = 100, signal?: AbortSignal,
    selection?: { element: HTMLSelectElement; offset: number }): Promise<SiteSnapshot> {
    return (await this.inspectWithRevision(limit, signal, selection)).snapshot
  }

  /** The revision stays private to the host so async indexing can reject an obsolete scan. */
  async inspectWithRevision(limit = 100, signal?: AbortSignal,
    selection?: { element: HTMLSelectElement; offset: number }): Promise<{ snapshot: SiteSnapshot; revision: number }> {
    this.invalidate()
    const revision = this.revision
    const leaseGeneration = this.leaseGeneration
    const contextRevision = this.options.contextRevision?.() ?? ''
    const staleScan = (): never => {
      if (this.leaseGeneration === leaseGeneration) this.invalidate()
      throw new Error('page_changed')
    }
    const controls: ObservedControl[] = []
    const candidates: { element: Element; onscreen: boolean }[] = []
    const gaps: string[] = []
    const roots = this.roots()
    const walker = this.document.createTreeWalker(this.document.documentElement, NodeFilter.SHOW_ELEMENT)
    let visited = 0
    let node: Node | null = walker.currentNode
    let sliceStarted = performance.now()
    while (node && visited < MAX_VISITED) {
      if (revision !== this.revision || leaseGeneration !== this.leaseGeneration) staleScan()
      if (signal?.aborted) {
        if (this.leaseGeneration === leaseGeneration) this.invalidate()
        throw new Error('cancelled')
      }
      visited += 1
      const element = node as Element
      if (roots.some((root) => root.contains(element))) {
        if (element.shadowRoot && isSiteAgentVisible(element)) gaps.push('open_shadow_root')
        if (element.tagName === 'IFRAME' && isSiteAgentVisible(element)) gaps.push('frame')
        if (element.tagName === 'CANVAS' && isSiteAgentVisible(element)) gaps.push('canvas')
        if (element.hasAttribute('contenteditable') && !siteAgentEditableControl(element)
          && element.getClientRects().length > 0) gaps.push('contenteditable')
      }
      if (roots.some((root) => root.contains(element)) && isCandidate(element) && isSiteAgentVisible(element)) {
        candidates.push({ element, onscreen: inViewport(element) })
      }
      node = walker.nextNode()
      if (performance.now() - sliceStarted >= 5) {
        await yieldToPage()
        sliceStarted = performance.now()
      }
    }
    candidates.sort((left, right) => Number(right.element === selection?.element)
      - Number(left.element === selection?.element)
      || Number(right.onscreen) - Number(left.onscreen))
    for (const { element } of candidates.slice(0, limit)) {
        if (revision !== this.revision || leaseGeneration !== this.leaseGeneration) staleScan()
        if (signal?.aborted) {
          if (this.leaseGeneration === leaseGeneration) this.invalidate()
          throw new Error('cancelled')
        }
        const root = roots.find((candidate) => candidate.contains(element))
        if (!root) continue
        const ref = `r${this.revision}-${++this.nextRef}`
        const operations = operationsOf(element, this.document)
        const blurFocus = operations.includes('blur') ? this.document.activeElement : null
        this.refs.set(ref, { element, markup: element.outerHTML, formState: formStateOf(element),
          blurFocus, root, contextRevision,
          interactionRevision: this.interactionRevision, leaseGeneration })
        const name = this.redact(siteAgentControlName(element).replace(/\s+/g, ' ').trim()).slice(0, 160)
        const options = element instanceof HTMLSelectElement
          ? [...element.options].filter((option) => !isSiteAgentPrivate(option)) : []
        const offset = element === selection?.element ? selection.offset : 0
        if (element instanceof HTMLInputElement && element.type === 'file') gaps.push('file_input')
        controls.push({ ref, role: roleOf(element), name, operations,
          gestures: siteAgentControlGestures(element), modifiers: siteAgentControlModifiers(element),
          ...(stateOf(element) ? { state: stateOf(element) } : {}),
          ...(element instanceof HTMLInputElement ? { type: element.type }
            : siteAgentEditableControl(element) ? { type: siteAgentEditableControl(element)!.format } : {}),
          disabled: isSiteAgentDisabled(element),
          ...(this.options.includeText && element instanceof HTMLSelectElement
            ? { options: options.slice(offset, offset + 20)
              .map((option) => ({
            value: option.value.slice(0, 200), name: this.redact(option.label).slice(0, 160),
            disabled: option.disabled || Boolean(option.closest('optgroup[disabled]')),
            selected: option.selected,
            })), optionsPage: { offset, total: options.length, truncated: offset > 0 || offset + 20 < options.length,
              ...(offset + 20 < options.length ? { nextOffset: offset + 20 } : {}) } } : {}),
        })
        if (new TextEncoder().encode(JSON.stringify(controls)).length > 24_000) {
          controls.pop()
          this.refs.delete(ref)
          break
        }
    }
    // A pathname can contain a person's name, record key or a secret token.
    const origin = this.document.location.origin
    if (revision !== this.revision || contextRevision !== (this.options.contextRevision?.() ?? '')) {
      staleScan()
    }
    const snapshot: SiteSnapshot = {
      url: origin,
      controls,
      visited,
      truncated: node !== null || candidates.length > controls.length,
      gaps: [...new Set(gaps)],
      ...(this.options.includeText ? { text: this.readText(roots) } : {}),
      webmcp: 'modelContext' in this.document
        ? 'present_unverified' : 'absent',
    }
    return { snapshot, revision }
  }

  isCurrentRevision(revision: number): boolean { return this.revision === revision }

  private readText(roots: readonly Element[]): string {
    const parts: string[] = []
    let length = 0
    let visited = 0
    for (const root of roots) {
      const walker = this.document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      let node: Node | null
      while ((node = walker.nextNode()) && visited++ < MAX_VISITED && length < 20_000) {
        const parent = node.parentElement
        if (!parent || parent.closest('script, style, template, input, textarea, select, [contenteditable]')
          || !isSiteAgentVisible(parent)) continue
        const text = this.redact(node.textContent?.replace(/\s+/g, ' ').trim() ?? '')
        if (text) { parts.push(text); length += text.length + 1 }
      }
    }
    return parts.join('\n').slice(0, 20_000)
  }
}

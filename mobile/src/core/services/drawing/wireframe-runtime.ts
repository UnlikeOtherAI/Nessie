import type { DrawnBox, DrawnDocument, DrawnLayer } from '@nessie/mobile-ui'
import type { Meaning } from './boxes'
import type { Cascade } from './cascade'
import { draw } from './draw'
import type { HtmlDocument, HtmlElement } from './html'
import { writtenPicture } from './pictures'
import { refresh, selectionOf } from './wireframe-refresh'
import { copyOf, isObject, isOn, jsonOf, Memory, type State } from './wireframe-state'

/** A field somebody tapped: the app asks for its value in its own words and hands it back. */
export type Question = {
  key: string
  label: string
  value: string
  kind: 'text' | 'long' | 'choice'
  options?: { value: string; title: string }[]
}

/** What the element says it did, which the app puts into words. */
export type Notice = { kind: 'submitted' | 'action' | 'broken'; detail: string }

export type Outcome = {
  notices: Notice[]
  /** The route an element leads to. */
  route?: string
  ask?: Question
  /** Something closes by itself after this many milliseconds: the app sends `tick` then. */
  later?: number
}

export type RuntimeOptions = {
  document: HtmlDocument
  cascade: Cascade
  width: number
  window: number
  route: string
  app: State
  page: State
  /** Whether a route leads anywhere. */
  leads: (route: string) => boolean
  /** The word for closing something, for people who hear the page. */
  close: string
}

export const TICK = 'tick'
const CLOSE = 'close:'
const CLOSES_AFTER = 3000

const FIELDS = new Set(['input', 'textarea', 'select'])
const SWITCHES = new Set(['checkbox', 'radio'])
const PRESSED = new Set(['submit', 'button', 'reset', 'image', 'hidden'])
const ANCHORED = new Set(['dropdown', 'popover', 'menu', 'tooltip'])
const SIDES = new Set(['top', 'right', 'bottom', 'left', 'center'])

const typeOf = (element: HtmlElement): string => (element.get('type') ?? 'text').toLowerCase()

const isShown = (overlay: HtmlElement): boolean => overlay.hasClass('wf-visible')

const interactionsOf = (element: HtmlElement): State[] => {
  const list = jsonOf(element.get('data-wf-interactions'))
  // Gestures belong to the engine's own phone player; the preview has none, on the web either.
  return Array.isArray(list) ? list.filter((item): item is State => isObject(item) && item.type !== 'gesture') : []
}

/**
 * One page of a wireframe while somebody tries it. It does what the script does that the engine gives a browser,
 * without running anything out of the package: elements are read as data, and only the steps below exist.
 */
export class WireframeRuntime {
  private readonly memory: Memory
  private readonly elements = new Map<string, HtmlElement>()
  private readonly overlays: HtmlElement[] = []
  private readonly closing = new Map<HtmlElement, number>()

  constructor(private readonly options: RuntimeOptions, private readonly now: () => number = Date.now) {
    this.memory = new Memory(options.app, copyOf(options.page), options.route)
    options.document.root.walk(element => {
      this.elements.set(String(element.key), element)
      if (element.hasClass('wf-overlay')) this.overlays.push(element)
    })
    refresh(options.document.root, this.memory)
  }

  draw(): DrawnDocument {
    const { document, cascade, width, window, close } = this.options
    const drawn = draw({
      document, cascade, width, window,
      hooks: {
        fixed: 'over', picture: writtenPicture,
        meaning: element => this.meaning(element), layer: element => this.layer(element),
      },
    })
    // A tap beside an open menu closes it: a clear box under it takes the tap.
    const layers = (drawn.layers ?? []).flatMap((layer): DrawnLayer[] => {
      const overlay = this.overlays.find(item => isShown(item) && `overlay:${item.key}` === layer.box.id)
      const asks = overlay && !this.backdropOf(overlay) && this.dismissedBy(overlay, 'outside')
      const under: DrawnBox = { place: [0, 0, 0, 0], action: `${CLOSE}${overlay?.key}`, label: close }
      return asks ? [{ box: under }, layer] : [layer]
    })
    return { ...drawn, ...(layers.length > 0 ? { layers } : {}) }
  }

  act(action: string): Outcome {
    const outcome: Outcome = { notices: [] }
    if (action === TICK) this.tick()
    else if (action.startsWith(CLOSE)) this.show(this.elements.get(action.slice(CLOSE.length)), false)
    else {
      const element = this.elements.get(action)
      if (element) this.tap(element, outcome)
    }
    const next = Math.min(...this.closing.values())
    if (Number.isFinite(next)) outcome.later = Math.max(0, next - this.now())
    return outcome
  }

  /** Puts an answer into the field it was asked for. */
  answer(key: string, value: string): Outcome {
    const outcome: Outcome = { notices: [] }
    const field = this.elements.get(key)
    if (!field || !FIELDS.has(field.tag)) return outcome
    if (field.tag === 'input') field.attributes.set('value', value)
    else if (field.tag === 'textarea') field.setText(value)
    else for (const option of field.all(item => item.tag === 'option')) {
      if ((option.get('value') ?? option.text.trim()) === value) option.attributes.set('selected', '')
      else option.attributes.delete('selected')
    }
    this.press(field, outcome)
    return outcome
  }

  // What an element is

  private meaning(element: HtmlElement): Meaning | undefined {
    if (element.tag.startsWith('::')) return undefined
    const found: Meaning = {}
    const id = element.get('id')
    if (element.hasClass('wf-overlay')) found.id = `overlay:${element.key}`
    else if (id && this.overlays.some(item => item.get('data-wf-overlay-trigger') === id)) found.id = `node:${id}`
    if (this.does(element)) {
      found.action = String(element.key)
      if (FIELDS.has(element.tag) && !SWITCHES.has(typeOf(element)) && !PRESSED.has(typeOf(element))) found.role = 'field'
      else if (element.has('data-wf-route-target') && !element.has('data-wf-interactions')) found.role = 'link'
      else found.role = 'button'
      if (element.hasClass('wf-overlay-close') || element.hasClass('wf-overlay-backdrop')) found.label = this.options.close
      if (element.tag === 'label' && this.switchOf(element)?.has('checked')) found.label = `✓ ${element.text.trim()}`
    }
    return found.id || found.action ? found : undefined
  }

  private does(element: HtmlElement): boolean {
    if (FIELDS.has(element.tag)) return !element.has('disabled') && !element.has('readonly')
    if (element.tag === 'label') return this.switchOf(element) !== undefined
    if (element.hasClass('wf-overlay-close')) return true
    if (element.hasClass('wf-overlay-backdrop')) {
      const overlay = this.overlayOf(element)
      return overlay !== null && this.dismissedBy(overlay, 'backdrop')
    }
    if (this.isChoice(element)) return true
    if (element.has('data-wf-interactions')) {
      return interactionsOf(element).some(item => item.type !== 'navigation' || this.options.leads(String(item.targetRoute)))
    }
    const route = element.get('data-wf-route-target')
    return Boolean(route && this.options.leads(route))
  }

  private isChoice(element: HtmlElement): boolean {
    return element.hasClass('wf-selectable') && Boolean(element.get('data-selection-key'))
      && element.get('data-selection-selectable') !== 'false'
  }

  /** The switch a label names or holds. */
  private switchOf(label: HtmlElement): HtmlElement | undefined {
    const name = label.get('for')
    const field = name ? this.byId(name) : label.first(item => item.tag === 'input')
    return field?.tag === 'input' && SWITCHES.has(typeOf(field)) && !field.has('disabled') ? field : undefined
  }

  private byId(id: unknown): HtmlElement | undefined {
    return typeof id === 'string' && id ? this.options.document.root.first(item => item.get('id') === id) : undefined
  }

  // Layers

  private layer(element: HtmlElement): Omit<DrawnLayer, 'box'> | undefined {
    const trigger = element.get('data-wf-overlay-trigger')
    if (!trigger || !ANCHORED.has(element.get('data-wf-overlay-type') ?? '')) return undefined
    const side = element.get('data-wf-overlay-placement') ?? ''
    return { beside: `node:${trigger}`, side: SIDES.has(side) ? side as DrawnLayer['side'] : 'bottom' }
  }

  private overlayOf(element: HtmlElement): HtmlElement | null { return element.closest(item => item.hasClass('wf-overlay')) }

  private backdropOf(overlay: HtmlElement): HtmlElement | undefined {
    return overlay.first(item => item.hasClass('wf-overlay-backdrop'))
  }

  /** A phone has no Escape key, so what closes on it closes on a tap outside. */
  private dismissedBy(overlay: HtmlElement, way: 'backdrop' | 'outside'): boolean {
    const ways = jsonOf(overlay.get('data-wf-overlay-dismiss'))
    return Array.isArray(ways) && (ways.includes(way) || ways.includes('escape'))
  }

  private show(overlay: HtmlElement | null | undefined, on: boolean): void {
    if (!overlay) return
    overlay.setClass('wf-visible', on)
    this.backdropOf(overlay)?.setStyle('display', on ? 'block' : 'none')
    this.closing.delete(overlay)
    if (!on) return
    const type = overlay.get('data-wf-overlay-type')
    if (type === 'menu' || type === 'dropdown') overlay.setStyle('min-width', '160px')
    const ways = jsonOf(overlay.get('data-wf-overlay-dismiss'))
    if (Array.isArray(ways) && ways.includes('timeout')) this.closing.set(overlay, this.now() + CLOSES_AFTER)
  }

  private tick(): void {
    // A timer may be a little early.
    for (const [overlay, end] of [...this.closing]) if (end <= this.now() + 50) this.show(overlay, false)
  }

  // Taps

  private tap(element: HtmlElement, outcome: Outcome): void {
    if (element.hasClass('wf-overlay-close') || element.hasClass('wf-overlay-backdrop')) {
      this.show(this.overlayOf(element), false)
      return
    }
    const field = element.tag === 'label' ? this.switchOf(element) : FIELDS.has(element.tag) ? element : undefined
    if (!field) return this.press(element, outcome)
    const type = typeOf(field)
    if (field.tag === 'input' && SWITCHES.has(type)) this.turn(field, type)
    else if (field.tag !== 'input' || !PRESSED.has(type)) {
      outcome.ask = this.question(field)
      return
    }
    this.press(field, outcome)
  }

  private turn(field: HtmlElement, type: string): void {
    if (type === 'checkbox' && field.has('checked')) return void field.attributes.delete('checked')
    const name = field.get('name')
    if (type === 'radio' && name) {
      for (const other of this.options.document.root.all(item => item.tag === 'input' && item.get('name') === name)) {
        other.attributes.delete('checked')
      }
    }
    field.attributes.set('checked', '')
  }

  private question(field: HtmlElement): Question {
    const label = this.labelOf(field)?.text.trim()
    const asked = field.get('aria-label') ?? (label || (field.get('placeholder') ?? ''))
    if (field.tag === 'select') {
      const options = field.all(item => item.tag === 'option')
        .map(item => ({ value: item.get('value') ?? item.text.trim(), title: (item.get('label') ?? item.text).trim() }))
      return { key: String(field.key), label: asked, value: valueOf(field), kind: 'choice', options }
    }
    return { key: String(field.key), label: asked, value: valueOf(field), kind: field.tag === 'textarea' ? 'long' : 'text' }
  }

  /** The label that names a field, or the nearest one that stands before it. */
  private labelOf(field: HtmlElement): HtmlElement | undefined {
    const id = field.get('id')
    const named = id ? this.options.document.root.first(item => item.tag === 'label' && item.get('for') === id) : undefined
    if (named) return named
    let around = field.parent
    for (let step = 0; around && step < 3; step += 1, around = around.parent) {
      const label = around.tag === 'label' ? around : around.elements.find(item => item.tag === 'label')
      if (label) return label
    }
    return undefined
  }

  /** A tap goes to the element and on to everything around it, as it does in a browser. */
  private press(target: HtmlElement, outcome: Outcome): void {
    const event: State = {
      value: FIELDS.has(target.tag) ? valueOf(target) : '', checked: target.has('checked'), targetId: target.get('id') ?? '',
    }
    const chain: HtmlElement[] = []
    for (let at: HtmlElement | null = target; at; at = at.parent) chain.push(at)
    for (const element of chain) {
      if (this.isChoice(element)) {
        this.memory.write(element.get('data-selection-scope'), element.get('data-selection-key'), selectionOf(element))
      }
      for (const interaction of interactionsOf(element)) this.run(interaction, event, outcome)
    }
    const link = chain.find(element => element.has('data-wf-route-target'))
    if (link && !link.has('data-wf-interactions')) this.lead(link.get('data-wf-route-target'), outcome)
    refresh(this.options.document.root, this.memory)
  }

  private lead(route: unknown, outcome: Outcome): void {
    if (typeof route === 'string' && this.options.leads(route)) outcome.route = route
  }

  private run(interaction: State, event: State, outcome: Outcome): void {
    if (interaction.condition && !this.memory.holds(interaction.condition, event)) return
    const broken = (detail: string): void => void outcome.notices.push({ kind: 'broken', detail })
    const { scope, stateKey } = interaction
    switch (interaction.type) {
      case 'navigation': return this.lead(interaction.targetRoute, outcome)
      case 'open_overlay': return this.show(this.byId(interaction.targetOverlay), true)
      case 'close_overlay': return this.show(this.byId(interaction.targetOverlay), false)
      case 'toggle': return this.memory.write(scope, stateKey, !isOn(this.memory.read(scope, stateKey)))
      case 'set_state': return this.memory.write(scope, stateKey, this.memory.resolve(interaction.value, event))
      case 'submit': {
        const form = this.byId(interaction.formId)
        if (!form) return broken(String(interaction.formId ?? ''))
        outcome.notices.push({ kind: 'submitted', detail: JSON.stringify(this.values(form)) })
        return
      }
      case 'action':
        if (!interaction.actionId) return broken('')
        outcome.notices.push({ kind: 'action', detail: String(interaction.actionId) })
        return
      default:
    }
  }

  /** What stands in the fields of a form, each under the nearest name around it. */
  private values(form: HtmlElement): State {
    const values: State = {}
    for (const field of form.all(item => FIELDS.has(item.tag))) {
      const named = field.closest(item => item === form || Boolean(item.get('id')))
      const name = named === form ? undefined : named?.get('id')
      if (name) values[name] = typeOf(field) === 'checkbox' && field.tag === 'input' ? field.has('checked') : valueOf(field)
    }
    return values
  }
}

const valueOf = (field: HtmlElement): string => {
  if (field.tag === 'textarea') return field.text
  if (field.tag === 'input') return field.get('value') ?? (SWITCHES.has(typeOf(field)) ? 'on' : '')
  const options = field.all(item => item.tag === 'option')
  const chosen = options.find(item => item.has('selected')) ?? options[0]
  return chosen ? chosen.get('value') ?? chosen.text.trim() : ''
}

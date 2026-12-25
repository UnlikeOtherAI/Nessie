import type { HtmlElement } from './html'
import { isObject, isOn, jsonOf, type Memory, type State } from './wireframe-state'

const FIELD = /^(?:input|textarea|select)$/

const words = (value: unknown): string => value === null || value === undefined ? '' : String(value)

/** Shows on every element what the wireframe remembers now, by the rules of the engine's own page script. */
export const refresh = (root: HtmlElement, memory: Memory): void => {
  root.walk(element => {
    const bound = element.get('data-bind')
    if (bound) element.setText(words(memory.resolve(`{{${bound}}}`) || ''))
    const bindings = jsonOf(element.get('data-wf-state-bindings'))
    if (isObject(bindings)) {
      for (const name of Object.keys(bindings)) bind(element, name, memory.resolve(bindings[name]))
    }
    const seen = jsonOf(element.get('data-wf-visibility'))
    if (isObject(seen)) element.setStyle('display', memory.holds(seen.condition ?? seen) ? null : 'none')
    if (element.hasClass('wf-selectable') && element.has('data-selection-key')) {
      const now = memory.read(element.get('data-selection-scope'), element.get('data-selection-key'))
      element.setClass('wf-selected', now === selectionOf(element))
    }
    const pane = jsonOf(element.get('data-wf-pane'))
    if (isObject(pane)) showPane(element, pane, memory)
  })
}

const bind = (element: HtmlElement, name: string, value: unknown): void => {
  if (name === 'text' || name === 'label') element.setText(words(value))
  else if (name === 'placeholder') element.first(item => FIELD.test(item.tag))?.attributes.set('placeholder', words(value))
  else if (name === 'checked' || name === 'disabled') {
    const target = element.first(item => item.tag === 'input') ?? element
    if (value === true || value === 'true') target.attributes.set(name, '')
    else target.attributes.delete(name)
  } else if (name === 'visibility') element.setStyle('display', value ? null : 'none')
  else if (name.startsWith('style.')) {
    element.setStyle(name.slice(6).replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`), words(value))
  }
}

/** What choosing an element writes down: its value, or its own name. */
export const selectionOf = (element: HtmlElement): unknown => {
  const words = element.get('data-selection-value')
  if (!words) return element.get('id') ?? ''
  try { return JSON.parse(words) as unknown } catch { return words }
}

const numberOf = (value: unknown): number | undefined => {
  const number = typeof value === 'string' ? parseFloat(value) : value
  return typeof number === 'number' && Number.isFinite(number) ? number : undefined
}

/** A pane that folds, or that has a size of its own. */
const showPane = (element: HtmlElement, pane: State, memory: Memory): void => {
  const axis = pane.axis === 'height' ? 'height' : 'width'
  const usual = numberOf(pane.defaultSize)
  const folded = numberOf(pane.collapsedSize)
  const clamped = (size: number): number =>
    Math.min(Math.max(Math.round(size), numberOf(pane.minSize) ?? 0), numberOf(pane.maxSize) ?? Infinity)
  if (!isObject(pane.state)) {
    if (pane.collapsible === true && folded !== undefined) element.attributes.set('data-wf-pane-collapsed', 'false')
    if (usual !== undefined) element.setStyle(axis, `${clamped(usual)}px`)
    return
  }
  const { scope, collapsedKey, sizeKey } = pane.state
  const isFolded = isOn(memory.read(scope, collapsedKey))
  element.attributes.set('data-wf-pane-collapsed', String(isFolded))
  if (isFolded && folded !== undefined) element.setStyle(axis, `${Math.max(0, Math.round(folded))}px`)
  else if (!isFolded && sizeKey) {
    const size = numberOf(memory.read(scope, sizeKey)) ?? usual
    if (size !== undefined) element.setStyle(axis, `${clamped(size)}px`)
  }
}

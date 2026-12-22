import { JSDOM } from 'jsdom'
import type { ProjectRecord } from '../../src/lib/api-client.js'

export const project: ProjectRecord = {
  avatarAttachmentId: null,
  avatarEmoji: null,
  createdAt: '2026-08-31T12:00:00.000Z',
  id: 'project-1',
  memberCount: 1,
  name: 'Payments',
  organizationId: 'org-1',
}

export const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost:5455/settings/keys',
})

export const installDom = () => {
  // React's IE value-change polyfill is keyed on `attachEvent` existing, and
  // then calls `detachEvent` when the watched input loses focus. Shimming only
  // the first half makes any unmount of a focused field throw from inside
  // react-dom — noise that looks like a product failure and is not one.
  const previousEventShims = (['attachEvent', 'detachEvent'] as const).map((name) => [
    name,
    Object.getOwnPropertyDescriptor(dom.window.HTMLElement.prototype, name),
  ] as const)
  for (const [name] of previousEventShims) {
    Object.defineProperty(dom.window.HTMLElement.prototype, name, {
      configurable: true,
      value: () => undefined,
    })
  }
  const values = {
    document: dom.window.document,
    Element: dom.window.Element,
    Event: dom.window.Event,
    EventTarget: dom.window.EventTarget,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    HTMLInputElement: dom.window.HTMLInputElement,
    HTMLSelectElement: dom.window.HTMLSelectElement,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    MouseEvent: dom.window.MouseEvent,
    navigator: dom.window.navigator,
    Node: dom.window.Node,
    window: dom.window,
  }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    for (const [name, descriptor] of previousEventShims) {
      if (descriptor) Object.defineProperty(dom.window.HTMLElement.prototype, name, descriptor)
      else Reflect.deleteProperty(dom.window.HTMLElement.prototype, name)
    }
  }
}

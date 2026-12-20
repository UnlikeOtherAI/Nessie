import assert from 'node:assert/strict'
import test, { after } from 'node:test'

import { JSDOM } from 'jsdom'
import * as ReactNamespace from 'react'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'

import { Popover } from '../src/components/overlays/Popover.js'
import { installTestGlobals } from './support/install-test-globals'
import { stubResizeObserver } from './support/resize-observer-stub'

;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost/projects/p1/board',
})
stubResizeObserver(dom.window)

for (const [name, value] of Object.entries({
  sm: '40rem',
  md: '48rem',
  lg: '64rem',
  xl: '80rem',
  '2xl': '96rem',
})) {
  dom.window.document.documentElement.style.setProperty(`--breakpoint-${name}`, value)
}

after(() => dom.window.close())

test('opening a sibling popover dismisses an open sibling on the same layer while nested submenus keep their parent', async () => {
  const restore = installTestGlobals({
    document: dom.window.document,
    Element: dom.window.Element,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    KeyboardEvent: dom.window.KeyboardEvent,
    MouseEvent: dom.window.MouseEvent,
    navigator: dom.window.navigator,
    Node: dom.window.Node,
    window: dom.window,
  })
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const typesTrigger = dom.window.document.createElement('button')
  const assigneesTrigger = dom.window.document.createElement('button')
  dom.window.document.body.append(typesTrigger, assigneesTrigger)
  const root = createRoot(container)
  let typesOpen = true
  let assigneesOpen = false
  let submenuOpen = false
  const submenuTriggerRef = { current: null as HTMLButtonElement | null }

  const draw = async () => {
    await act(async () => {
      root.render(
        h(
          ReactNamespace.Fragment,
          null,
          h(
            Popover,
            {
              anchorRef: { current: typesTrigger },
              label: 'All types',
              onClose: () => {
                typesOpen = false
              },
              open: typesOpen,
              role: 'menu',
            },
            h('button', {
              ref: (node: HTMLButtonElement | null) => { submenuTriggerRef.current = node },
              type: 'button',
            }, 'Nested'),
            h(
              Popover,
              {
                anchorRef: submenuTriggerRef,
                label: 'Nested submenu',
                onClose: () => {
                  submenuOpen = false
                },
                open: submenuOpen,
                role: 'menu',
              },
              h('button', { type: 'button' }, 'Child option'),
            ),
          ),
          h(
            Popover,
            {
              anchorRef: { current: assigneesTrigger },
              label: 'All assignees',
              onClose: () => {
                assigneesOpen = false
              },
              open: assigneesOpen,
              role: 'dialog',
            },
            h('button', { type: 'button' }, 'Unassigned'),
          ),
        ),
      )
    })
  }

  try {
    await draw()
    assert.equal(typesOpen, true)

    // Opening a nested child whose trigger sits inside the parent panel keeps the parent open.
    submenuOpen = true
    await draw()
    assert.equal(typesOpen, true, 'nested submenu must not dismiss its parent popover')
    assert.equal(submenuOpen, true)

    // Opening a sibling popover on the same layer dismisses unrelated open popovers.
    assigneesOpen = true
    await draw()
    assert.equal(typesOpen, false, 'opening All assignees must dismiss All types')
    assert.equal(submenuOpen, false, 'opening an unrelated sibling dismisses nested popovers on the same layer')
    assert.equal(assigneesOpen, true)
  } finally {
    await act(async () => {
      root.unmount()
    })
    container.remove()
    typesTrigger.remove()
    assigneesTrigger.remove()
    restore()
  }
})

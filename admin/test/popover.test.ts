import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { JSDOM } from 'jsdom'
import * as ReactNamespace from 'react'
import { createElement, createRef } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { Popover } from '../src/components/overlays/Popover.js'
import { Dialog } from '../src/components/shared/Dialog.js'
import { Sheet } from '../src/components/overlays/Sheet.js'
import { OVERLAY_BACK_PRIORITY, OVERLAY_LAYER } from '../src/navigation/overlay.js'
import { stubResizeObserver } from './support/resize-observer-stub'

/**
 * The anchored-overlay primitive (docs/navigation/overview.md §7). Every menu, picker and
 * suggestion list in the admin used to carry its own fixed panel, its own
 * `z-[6x]`, its own outside-press listener and (five times over) its own
 * flip/clamp routine. These pin what the primitive always emits, the close paths
 * it owns, and the Back rule that separates it from a modal.
 */

// The production Vite transform injects the JSX runtime; Node's tsx loader uses
// the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace

const sourceRoot = fileURLToPath(new URL('../src', import.meta.url))
const read = (relative: string): string => readFileSync(`${sourceRoot}/${relative}`, 'utf8')

const render = (props: Partial<Parameters<typeof Popover>[0]> = {}): string =>
  renderToStaticMarkup(
    createElement(Popover, {
      anchorRef: createRef<HTMLElement>(),
      children: createElement('p', null, 'body'),
      label: 'Account menu',
      onClose: () => undefined,
      open: true,
      ...props,
    }),
  )

test('a popover always announces its role and its accessible name', () => {
  const html = render()
  // Default role: a popover whose content is not a menu or a list is a dialog.
  assert.match(html, /role="dialog"/)
  assert.match(html, /aria-label="Account menu"/)
  assert.match(render({ role: 'menu' }), /role="menu"/)
  assert.match(render({ role: 'listbox' }), /role="listbox"/)
  // A popover never claims to be modal: it does not trap focus.
  assert.doesNotMatch(html, /aria-modal/)
})

test('a closed popover renders nothing at all', () => {
  assert.equal(render({ open: false }), '')
})

test('a sheet owns its menu above the drawer but below a dialog', () => {
  const html = renderToStaticMarkup(createElement(Sheet,
    { onClose: () => undefined, open: true, side: 'right', title: 'Designer' },
    createElement(Popover, { anchorRef: createRef<HTMLElement>(), label: 'Sections',
      onClose: () => undefined, open: true, children: 'Messages' })))
  assert.match(html, /z-index:var\(--layer-sheet-popover, 65\)/)
  assert.ok(OVERLAY_LAYER.sheet < OVERLAY_LAYER.sheetPopover)
  assert.ok(OVERLAY_LAYER.sheetPopover < OVERLAY_LAYER.modal)
  assert.ok(OVERLAY_BACK_PRIORITY.sheet < OVERLAY_BACK_PRIORITY.sheetPopover)
  assert.ok(OVERLAY_BACK_PRIORITY.sheetPopover < OVERLAY_BACK_PRIORITY.modal)
})

test('the panel sits in the popover layer of the one scale, and declares no other z-index', () => {
  const html = render()
  assert.match(html, /z-index:var\(--layer-popover, 50\)/)
  assert.equal(OVERLAY_LAYER.popover, 50)
  assert.doesNotMatch(html, /z-index:(?!var)/)
  assert.doesNotMatch(html, /9999|10000/)
})

test('a modal-owned popover sits above its owner, owns Back, and still yields to blocking', () => {
  assert.match(render({ layer: 'modal' }), /z-index:var\(--layer-modal-popover, 75\)/)
  assert.ok(OVERLAY_LAYER.modal < OVERLAY_LAYER.modalPopover)
  assert.ok(OVERLAY_LAYER.modalPopover < OVERLAY_LAYER.blocking)
  assert.ok(OVERLAY_BACK_PRIORITY.modal < OVERLAY_BACK_PRIORITY.modalPopover)
  assert.ok(OVERLAY_BACK_PRIORITY.modalPopover < OVERLAY_BACK_PRIORITY.blocking)
})

// The picker does not know where it was mounted, so the dialog says so. The
// status emoji grid used to open *under* "New status" and its blurred scrim —
// the emoji were visible only as smudges of colour through the blur — because
// the one component serves a settings page and a dialog, and only a call site
// could ask for the modal layer.
test('a popover inside a dialog takes the modal-owned layer without being asked', () => {
  const html = renderToStaticMarkup(
    createElement(
      Dialog,
      { onClose: () => undefined, open: true, title: 'New status' },
      createElement(Popover, {
        anchorRef: createRef<HTMLElement>(),
        children: createElement('p', null, 'body'),
        label: 'New status icon',
        onClose: () => undefined,
        open: true,
      }),
    ),
  )
  assert.match(html, /z-index:var\(--layer-modal-popover, 75\)/)
  assert.match(html, /z-index:var\(--layer-modal, 70\)/)
  // An explicit layer still wins, for the call site that knows better.
  assert.match(render({ layer: 'popover' }), /z-index:var\(--layer-popover, 50\)/)
})

// A blocking panel sits at 80, above every popover layer there is, so it must
// not claim an ownership that would promise a menu it cannot rise above.
test('a blocking dialog claims no ownership of the popovers inside it', () => {
  const html = renderToStaticMarkup(
    createElement(
      Dialog,
      { blocking: true, onClose: () => undefined, open: true, title: 'Discard draft?' },
      createElement(Popover, {
        anchorRef: createRef<HTMLElement>(),
        children: createElement('p', null, 'body'),
        label: 'Menu',
        onClose: () => undefined,
        open: true,
      }),
    ),
  )
  assert.match(html, /z-index:var\(--layer-popover, 50\)/)
  assert.doesNotMatch(html, /--layer-modal-popover/)
})

// Before the first measurement the panel is in the DOM at its natural size so
// it can be measured at all; it must not be painted at 0,0 while that happens.
test('an unmeasured panel is laid out but not painted', () => {
  const html = render()
  assert.match(html, /position:fixed/)
  assert.match(html, /visibility:hidden/)
})

test('the primitive composes useOverlay, and nothing else composes the internals', () => {
  const source = read('components/overlays/Popover.tsx')
  assert.match(source, /useOverlay\(\{/)
  assert.match(source, /kind: 'popover'/)
  // Every anchor is measured with the primitive's viewport placement helper;
  // a portalled panel must not inherit an overflow clip from its trigger.
  assert.match(source, /placePopover\(/)
  assert.match(source, /new ResizeObserver\(measure\)/)
  // Motion is the hook's; a popover never writes a CSS transition of its own.
  assert.doesNotMatch(source, /transition:/)
  assert.doesNotMatch(source, /useModalA11y|useOverlayDismiss/)
})

// The Back rule that separates a popover from a modal: Android's hardware key
// closes an open menu, and on a split layout it must not do so instead of
// navigating. The precedence itself is asserted in navigation-overlay.test.ts.
test('an ordinary popover owns Back only on a single-column layout, while its modal-owned child outranks the owner', () => {
  const hook = read('components/overlays/useOverlay.ts')
  assert.ok(hook.includes(
    "active: live && (kind !== 'popover' || Boolean(ownerKind) || nativeChrome || layout === 'single')",
  ))
  assert.ok(OVERLAY_BACK_PRIORITY.popover < OVERLAY_BACK_PRIORITY.sheet)
  assert.ok(OVERLAY_BACK_PRIORITY.modal < OVERLAY_BACK_PRIORITY.modalPopover)
  assert.ok(OVERLAY_BACK_PRIORITY.modalPopover < OVERLAY_BACK_PRIORITY.blocking)
})

// ---------------------------------------------------------------------------
// Adoption. Each converted file renders the primitive and owns no layer of its
// own — the whole point of the scale is that only the primitives declare one.
// ---------------------------------------------------------------------------

const CONVERTED = [
  'layouts/admin-shell/UserMenuPopover.tsx',
  'layouts/admin-shell/TeamMenu.tsx',
  'layouts/admin-shell/CreateMenuTrigger.tsx',
  'layouts/admin-shell/AlertsBell.tsx',
  'components/shared/PageHeaderActionMenu.tsx',
  'components/shared/AssigneePicker.tsx',
  'components/features/channels/ReactionPills.tsx',
  'components/features/channels/ComposerEmojiButton.tsx',
  'components/features/agents/designer/ModelCombobox.tsx',
  'components/features/knowledge/wikilink/WikilinkSuggestionMenu.tsx',
  'pages/settings/statuses/StatusEmojiPicker.tsx',
]

for (const relative of CONVERTED) {
  test(`${relative} renders the Popover primitive and declares no z-index of its own`, () => {
    const source = read(relative)
    assert.match(source, /<Popover\b/)
    assert.doesNotMatch(source, /\bz-\[/)
    assert.doesNotMatch(source, /\bz-\d/)
    assert.doesNotMatch(source, /zIndex/)
  })
}

test('the five hand-rolled flip/clamp routines are gone', () => {
  // Placement geometry now exists in exactly one module. `window.innerWidth`
  // was the tell: every private routine clamped against it.
  for (const relative of [
    'layouts/admin-shell/UserMenuPopover.tsx',
    'layouts/admin-shell/TeamMenu.tsx',
    'layouts/admin-shell/CreateMenuTrigger.tsx',
    'components/features/channels/ReactionPills.tsx',
    'components/features/knowledge/wikilink/WikilinkSuggestionMenu.tsx',
  ]) {
    assert.doesNotMatch(read(relative), /innerWidth|innerHeight/, relative)
  }
  // …and the module that held the team menu's copy no longer exists.
  const shellFiles = readdirSync(`${sourceRoot}/layouts/admin-shell`)
  assert.ok(!shellFiles.includes('team-menu-position.ts'))
})

// ---------------------------------------------------------------------------
// Close paths. These need real event dispatch, so they mount into jsdom the way
// the dialog-shell suite does.
// ---------------------------------------------------------------------------

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost/channels',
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

const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')

const domGlobals = {
  document: dom.window.document,
  Element: dom.window.Element,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  KeyboardEvent: dom.window.KeyboardEvent,
  MouseEvent: dom.window.MouseEvent,
  navigator: dom.window.navigator,
  // The outside-press guard narrows an event target with `instanceof Node`.
  Node: dom.window.Node,
  window: dom.window,
}

type Rect = { bottom: number; height: number; left: number; right: number; top: number; width: number }

const mount = async ({
  anchorRect,
  panelRect,
  placement = 'bottom-start',
}: {
  anchorRect?: Rect
  panelRect?: Rect
  placement?: 'bottom-start' | 'right'
} = {}) => {
  const previousGlobals = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(domGlobals)) {
    previousGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }

  let closes = 0
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const trigger = dom.window.document.createElement('button')
  dom.window.document.body.appendChild(trigger)
  if (anchorRect) {
    Object.defineProperty(trigger, 'getBoundingClientRect', {
      configurable: true,
      value: () => anchorRect,
    })
  }
  const outside = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(outside)

  const prototype = dom.window.HTMLElement.prototype
  const originalPanelRect = Object.getOwnPropertyDescriptor(prototype, 'getBoundingClientRect')
  if (panelRect) {
    Object.defineProperty(prototype, 'getBoundingClientRect', {
      configurable: true,
      value: function getBoundingClientRect(this: HTMLElement): Rect {
        return this.getAttribute('role') === 'menu'
          ? panelRect
          : originalPanelRect?.value?.call(this) as Rect
      },
    })
  }

  const root = createRoot(container)
  await act(async () => {
    root.render(
      h(
        Popover,
        {
          anchorRef: { current: trigger },
          label: 'Account menu',
          onClose: () => {
            closes += 1
          },
          open: true,
          placement,
          role: 'menu',
        },
        h('button', { type: 'button' }, 'Log out'),
      ),
    )
  })

  // Not `container`: the popover portals out of the tree it was rendered in.
  const panel = dom.window.document.querySelector('[role="menu"]') as HTMLElement
  const press = async (target: HTMLElement) => {
    await act(async () => {
      target.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
    })
  }

  return {
    closes: () => closes,
    panel,
    pressAnchor: () => press(trigger),
    pressInside: () => press(panel.querySelector('button') as HTMLElement),
    pressOtherOverlay: () => {
      // Another overlay's own slot on the shared host, not inside this one's.
      const otherOverlay = dom.window.document.createElement('div')
      otherOverlay.className = 'admin-overlay-slot'
      const surface = dom.window.document.createElement('div')
      surface.style.zIndex = '80'
      otherOverlay.appendChild(surface)
      panel.parentElement?.parentElement?.appendChild(otherOverlay)
      return press(surface)
    },
    touchOtherOverlay: async () => {
      // Another overlay's own slot on the shared host, not inside this one's.
      const otherOverlay = dom.window.document.createElement('div')
      otherOverlay.className = 'admin-overlay-slot'
      const surface = dom.window.document.createElement('div')
      surface.style.zIndex = '80'
      otherOverlay.appendChild(surface)
      panel.parentElement?.parentElement?.appendChild(otherOverlay)
      await act(async () => {
        surface.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true, cancelable: true }))
      })
    },
    pressOutside: () => press(outside),
    pressEscape: async () => {
      await act(async () => {
        dom.window.document.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' }),
        )
      })
    },
    unmount: async () => {
      await act(async () => {
        root.unmount()
      })
      container.remove()
      trigger.remove()
      outside.remove()
      if (originalPanelRect) Object.defineProperty(prototype, 'getBoundingClientRect', originalPanelRect)
      else Reflect.deleteProperty(prototype, 'getBoundingClientRect')
      for (const [key, descriptor] of previousGlobals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    },
  }
}

test('an outside press closes; a press on the panel or on its trigger does not', async () => {
  const view = await mount()
  try {
    await view.pressInside()
    assert.equal(view.closes(), 0, 'a press inside the panel is not an outside press')
    // The trigger owns the toggle: closing here would let it re-open at once.
    await view.pressAnchor()
    assert.equal(view.closes(), 0, 'a press on the trigger is not an outside press')
    await view.pressOutside()
    assert.equal(view.closes(), 1)
  } finally {
    await view.unmount()
  }
})

test('a press in a higher portalled overlay does not unmount its owner menu', async () => {
  const view = await mount()
  try {
    await view.pressOtherOverlay()
    assert.equal(view.closes(), 0)
    await view.touchOtherOverlay()
    assert.equal(view.closes(), 0)
  } finally {
    await view.unmount()
  }
})

test('a rail menu is positioned within the viewport on its first open', async () => {
  const viewportHeight = dom.window.innerHeight
  const view = await mount({
    anchorRect: {
      bottom: viewportHeight - 4,
      height: 32,
      left: 56,
      right: 88,
      top: viewportHeight - 36,
      width: 32,
    },
    panelRect: { bottom: 320, height: 320, left: 0, right: 252, top: 0, width: 252 },
    placement: 'right',
  })
  try {
    assert.equal(view.panel.style.left, '96px')
    assert.equal(view.panel.style.top, `${viewportHeight - 328}px`)
    assert.notEqual(view.panel.style.visibility, 'hidden')
  } finally {
    await view.unmount()
  }
})

test('Escape closes a popover even though it never took focus', async () => {
  const view = await mount()
  try {
    await view.pressEscape()
    assert.equal(view.closes(), 1)
  } finally {
    await view.unmount()
  }
})

test('the mounted panel is fixed, in the popover layer, and carries its name', async () => {
  const view = await mount()
  try {
    assert.equal(view.panel.style.position, 'fixed')
    assert.match(view.panel.getAttribute('style') ?? '', /--layer-popover/)
    assert.equal(view.panel.getAttribute('aria-label'), 'Account menu')
  } finally {
    await view.unmount()
  }
})

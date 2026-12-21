import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement as h, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { createMemoryRouter, Outlet, RouterProvider, type Blocker } from 'react-router-dom'
import { JSDOM } from 'jsdom'
import { useLeaveGuard } from '../src/providers/useLeaveGuard'
import { LeaveGuardProvider } from '../src/providers/LeaveGuardProvider'
import { installTestGlobals } from './support/install-test-globals.js'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface GuardHandle {
  setActive: (next: boolean) => void
  getBlocker: () => Blocker
}

const mountTwoGuards = async (initial: { first: boolean; second: boolean }) => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
  const restoreGlobals = installTestGlobals({ window: dom.window, document: dom.window.document })
  const warnings: string[] = []
  const errors: string[] = []
  const originalWarn = console.warn
  const originalError = console.error
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(' '))
  }
  console.error = (...args: unknown[]) => {
    errors.push(args.map(String).join(' '))
  }

  let firstState: GuardHandle | null = null
  let secondState: GuardHandle | null = null

  const GuardSlot = ({
    initialActive,
    onBind,
  }: {
    initialActive: boolean
    onBind: (handle: GuardHandle) => void
  }) => {
    const [active, setActive] = useState(initialActive)
    const blocker = useLeaveGuard(active)
    onBind({
      setActive,
      getBlocker: () => blocker,
    })
    return h('div', { 'data-blocker-state': blocker.state })
  }

  const Shell = () =>
    h(
      LeaveGuardProvider,
      null,
      h(GuardSlot, {
        initialActive: initial.first,
        onBind: (handle) => {
          firstState = handle
        },
      }),
      h(GuardSlot, {
        initialActive: initial.second,
        onBind: (handle) => {
          secondState = handle
        },
      }),
      h(Outlet),
    )

  const router = createMemoryRouter(
    [
      {
        element: h(Shell),
        children: [
          { path: '/channels', element: h('main', null, 'channels') },
          { path: '/docs', element: h('main', null, 'docs') },
          { path: '/finance', element: h('main', null, 'finance') },
        ],
      },
    ],
    { initialEntries: ['/channels'] },
  )

  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root: Root = createRoot(container)

  await act(async () => {
    root.render(h(RouterProvider, { router }))
  })

  const cleanup = async () => {
    await act(async () => {
      root.unmount()
    })
    console.warn = originalWarn
    console.error = originalError
    restoreGlobals()
    dom.window.close()
  }

  const assertNoCollisionWarning = () => {
    const collisions = warnings.filter((line) =>
      line.includes('A router only supports one blocker at a time'),
    )
    assert.deepEqual(collisions, [])
    assert.deepEqual(errors, [])
  }

  return {
    router,
    get first() {
      if (!firstState) throw new Error('first guard not bound')
      return firstState
    },
    get second() {
      if (!secondState) throw new Error('second guard not bound')
      return secondState
    },
    assertNoCollisionWarning,
    cleanup,
  }
}

test('two inactive useLeaveGuard consumers navigate without collision warnings', async () => {
  const harness = await mountTwoGuards({ first: false, second: false })
  try {
    await act(async () => {
      await harness.router.navigate('/docs')
    })
    assert.equal(harness.router.state.location.pathname, '/docs')
    assert.equal(harness.first.getBlocker().state, 'unblocked')
    assert.equal(harness.second.getBlocker().state, 'unblocked')
    harness.assertNoCollisionWarning()
  } finally {
    await harness.cleanup()
  }
})

test('one active and one inactive guard blocks, resets, and proceeds with zero warnings', async () => {
  const harness = await mountTwoGuards({ first: true, second: false })
  try {
    // Search-param-only changes do not block.
    await act(async () => {
      await harness.router.navigate('/channels?filter=unread')
    })
    assert.equal(harness.router.state.location.pathname, '/channels')
    assert.equal(harness.router.state.location.search, '?filter=unread')
    assert.equal(harness.first.getBlocker().state, 'unblocked')

    // Pathname change blocks ONLY the active guard.
    await act(async () => {
      await harness.router.navigate('/docs')
    })
    assert.equal(harness.router.state.location.pathname, '/channels')
    assert.equal(harness.first.getBlocker().state, 'blocked')
    assert.equal(harness.second.getBlocker().state, 'unblocked')

    // Resetting stays on /channels.
    await act(async () => {
      harness.first.getBlocker().reset?.()
    })
    assert.equal(harness.router.state.location.pathname, '/channels')
    assert.equal(harness.first.getBlocker().state, 'unblocked')

    // Trying again and proceeding navigates to /docs.
    await act(async () => {
      await harness.router.navigate('/docs')
    })
    assert.equal(harness.first.getBlocker().state, 'blocked')
    await act(async () => {
      harness.first.getBlocker().proceed?.()
    })
    assert.equal(harness.router.state.location.pathname, '/docs')
    assert.equal(harness.first.getBlocker().state, 'unblocked')
    harness.assertNoCollisionWarning()
  } finally {
    await harness.cleanup()
  }
})

test('flipping active to false while blocked auto-proceeds even with another mounted guard', async () => {
  const harness = await mountTwoGuards({ first: true, second: false })
  try {
    await act(async () => {
      await harness.router.navigate('/finance')
    })
    assert.equal(harness.first.getBlocker().state, 'blocked')
    assert.equal(harness.router.state.location.pathname, '/channels')

    await act(async () => {
      harness.first.setActive(false)
    })
    assert.equal(harness.router.state.location.pathname, '/finance')
    assert.equal(harness.first.getBlocker().state, 'unblocked')
    assert.equal(harness.second.getBlocker().state, 'unblocked')
    harness.assertNoCollisionWarning()
  } finally {
    await harness.cleanup()
  }
})

test('two simultaneously active guards arbitrate sequentially without dropping either', async () => {
  const harness = await mountTwoGuards({ first: true, second: true })
  try {
    await act(async () => {
      await harness.router.navigate('/docs')
    })
    assert.equal(harness.router.state.location.pathname, '/channels')
    assert.equal(harness.first.getBlocker().state, 'blocked')
    assert.equal(harness.second.getBlocker().state, 'unblocked')

    // Proceeding the first guard hands off to the second guard instead of navigating early.
    await act(async () => {
      harness.first.getBlocker().proceed?.()
    })
    assert.equal(harness.router.state.location.pathname, '/channels')
    assert.equal(harness.first.getBlocker().state, 'unblocked')
    assert.equal(harness.second.getBlocker().state, 'blocked')

    // Resetting the second guard cancels the navigation completely.
    await act(async () => {
      harness.second.getBlocker().reset?.()
    })
    assert.equal(harness.router.state.location.pathname, '/channels')
    assert.equal(harness.first.getBlocker().state, 'unblocked')
    assert.equal(harness.second.getBlocker().state, 'unblocked')

    // Navigating again asks the first guard, then the second, then proceeds.
    await act(async () => {
      await harness.router.navigate('/docs')
    })
    assert.equal(harness.first.getBlocker().state, 'blocked')
    await act(async () => {
      harness.first.getBlocker().proceed?.()
    })
    assert.equal(harness.second.getBlocker().state, 'blocked')
    await act(async () => {
      harness.second.getBlocker().proceed?.()
    })
    assert.equal(harness.router.state.location.pathname, '/docs')
    harness.assertNoCollisionWarning()
  } finally {
    await harness.cleanup()
  }
})

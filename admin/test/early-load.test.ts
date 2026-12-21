import assert from 'node:assert/strict'
import test from 'node:test'

import { createElement, Suspense, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createMemoryRouter } from 'react-router-dom'

import { earlyLoad } from '../src/hooks/early-load.js'
import { lazyModule } from '../src/hooks/lazy-doorway.js'
import {
  preloadMatchedScreens, preloadRouteScreenCode, registerScreenElement, registerScreenRoutes,
} from '../src/navigation/screen-code.js'

// docs/standards/admin/first-load.md: the conversation screen loads on demand,
// and its code is asked for before its route renders. The loader behind that
// downloads once, answers at once when the code is already here, and forgets
// a start that failed.

const Screen: ComponentType = () => createElement('p', null, 'screen')
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

test('nothing loads until the loader is started or called', () => {
  let loads = 0
  earlyLoad(async () => {
    loads += 1
    return { default: Screen }
  })
  assert.equal(loads, 0)
})

test('an early start costs one download, and the render that follows shares it', async () => {
  let loads = 0
  const screen = earlyLoad(async () => {
    loads += 1
    return { default: Screen }
  })
  screen.preload()
  screen.preload()
  const rendered = screen.load()
  assert.equal(loads, 1)
  assert.equal((await rendered).default, Screen)
})

test('code that has arrived answers at once, so the screen renders without suspending', async () => {
  const screen = earlyLoad(async () => ({ default: Screen }))
  // Still downloading: a promise, which answers a turn later.
  let early: ComponentType | null = null
  void screen.load().then((module) => { early = module.default })
  assert.equal(early, null)
  await tick()
  assert.equal(early, Screen)

  // Arrived: `then` calls back before it returns, which is what `lazy()` reads.
  let late: ComponentType | null = null
  void screen.load().then((module) => { late = module.default })
  assert.equal(late, Screen)
})

test('a failed early start is forgotten: the render asks again, and nothing goes unhandled', async () => {
  const unhandled: unknown[] = []
  const record = (reason: unknown) => { unhandled.push(reason) }
  process.on('unhandledRejection', record)
  try {
    let loads = 0
    const screen = earlyLoad(async () => {
      loads += 1
      if (loads === 1) throw new Error('offline')
      return { default: Screen }
    })
    screen.preload()
    await tick()
    assert.equal(loads, 1)
    assert.equal((await screen.load()).default, Screen)
    assert.equal(loads, 2)
    assert.deepEqual(unhandled, [])
  } finally {
    process.off('unhandledRejection', record)
  }
})

test('a load that fails while the screen is rendering is the screen’s to report', async () => {
  const screen = earlyLoad<Record<string, never>>(async () => { throw new Error('offline') })
  await assert.rejects(screen.load(), /offline/)
})

test('route intent and committed matches share one module and render it without the fallback', async () => {
  const loads: string[] = []
  const route = (name: string) => {
    const Page = lazyModule(async () => {
      loads.push(name)
      return { default: Screen }
    })
    return registerScreenElement(
      createElement(Suspense, { fallback: 'waiting' }, createElement(Page)), Page,
    )
  }
  const detail = route('detail')
  const router = createMemoryRouter([
    { path: '/', element: createElement('main'), children: [
      { index: true, element: route('home') },
      { path: 'boards', handle: { splitDestination: '/boards/123' }, element: null },
      { path: 'boards/:id', element: detail },
      { path: 'boards/new', element: route('new') },
    ] },
  ], { basename: '/team', initialEntries: ['/team/'] })
  try {
    registerScreenRoutes(router.routes)
    preloadRouteScreenCode('//external/boards/new')
    preloadRouteScreenCode('https://external/boards/new')
    preloadRouteScreenCode('/missing')
    preloadRouteScreenCode('/boards')
    assert.deepEqual(loads, [], 'registration and unrelated destinations download nothing')
    preloadRouteScreenCode('/boards', 'split')
    assert.deepEqual(loads, ['detail'], 'the wide rail follows the list redirect, a phone stays on the list')
    preloadRouteScreenCode('/boards/123?mode=edit')
    preloadRouteScreenCode('/boards/123#details')
    await router.navigate('/boards/123')
    preloadMatchedScreens(router.state.matches)
    await tick()
    assert.deepEqual(loads, ['detail'])
    assert.equal(renderToStaticMarkup(detail), '<p>screen</p>')
    preloadRouteScreenCode('/boards/new')
    assert.deepEqual(loads, ['detail', 'new'], 'rank static and dynamic siblings like the router')
    registerScreenRoutes([{ path: '/boards/new', element: route('replacement') }])
    preloadRouteScreenCode('/boards/new')
    assert.deepEqual(loads, ['detail', 'new', 'replacement'])
  } finally {
    router.dispose()
    registerScreenRoutes([])
  }
})

import assert from 'node:assert/strict'
import test from 'node:test'

import { Suspense, createElement, lazy, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'

import { earlyLoad } from '../src/hooks/early-load.js'

// The reason `earlyLoad` exists (docs/standards/admin/first-load.md): `lazy()`
// suspends on its first render even over a promise that has already settled,
// and a fallback that is committed stays up for 300 ms. A loader that answers
// at once is what lets a screen whose code is here render with no skeleton.

const Screen: ComponentType = () => createElement('p', null, 'the screen')
const render = (Component: ComponentType): string =>
  renderToString(createElement(Suspense, { fallback: createElement('p', null, 'the skeleton') },
    createElement(Component)))
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

test('a screen whose code was started early and has arrived renders with no skeleton', async () => {
  const screen = earlyLoad(async () => ({ default: Screen }))
  screen.preload()
  await tick()
  const html = render(lazy(screen.load))
  assert.match(html, /the screen/)
  assert.doesNotMatch(html, /the skeleton/)
})

test('a screen whose code is still on its way shows the skeleton, as every lazy screen does', () => {
  const screen = earlyLoad(async () => ({ default: Screen }))
  const html = render(lazy(screen.load))
  assert.match(html, /the skeleton/)
  assert.doesNotMatch(html, /the screen/)
})

test('a settled promise is not enough: plain lazy() still suspends on it', async () => {
  const settled = Promise.resolve({ default: Screen })
  await settled
  const html = render(lazy(() => settled))
  assert.match(html, /the skeleton/)
})

import assert from 'node:assert/strict'
import test from 'node:test'

import { createElement, Suspense, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { lazyDoorway } from '../src/hooks/lazy-doorway.js'

// docs/standards/admin/first-load.md, "A press always answers": a doorway
// whose code has arrived renders at once. React.lazy alone would suspend over
// the settled promise and show the fallback first, which React then holds for
// about 300 ms.

const Panel: ComponentType<{ label: string }> = ({ label }) => createElement('p', null, label)
const render = (Doorway: ComponentType<{ label: string }>) => renderToStaticMarkup(
  createElement(Suspense, { fallback: createElement('i', null, 'waiting') }, createElement(Doorway, { label: 'ready' })),
)

test('a preloaded doorway renders its content on the first pass, with no fallback', async () => {
  const Doorway = lazyDoorway(async () => Panel)
  Doorway.preload()
  await new Promise((resolve) => setTimeout(resolve, 0))
  const markup = render(Doorway)
  assert.match(markup, /<p>ready<\/p>/)
  assert.doesNotMatch(markup, /waiting/)
})

test('a doorway whose code has not arrived shows the fallback', () => {
  const Doorway = lazyDoorway(() => new Promise<ComponentType<{ label: string }>>(() => undefined))
  assert.match(render(Doorway), /waiting/)
})

test('a failed preload is forgotten, so the render that needs the code asks again', async () => {
  let attempts = 0
  const Doorway = lazyDoorway(async () => {
    attempts += 1
    if (attempts === 1) throw new Error('offline')
    return Panel
  })
  Doorway.preload()
  await new Promise((resolve) => setTimeout(resolve, 0))
  Doorway.preload()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(attempts, 2)
  assert.match(render(Doorway), /<p>ready<\/p>/)
})

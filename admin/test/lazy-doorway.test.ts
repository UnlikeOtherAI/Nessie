import assert from 'node:assert/strict'
import test from 'node:test'

import { createElement, type ComponentType } from 'react'

import { lazyDoorway } from '../src/hooks/lazy-doorway.js'

// docs/standards/admin/first-load.md: a doorway loads once, however many
// triggers preload it, and a preload that fails stays out of the way of the
// render that reports it.

const Panel: ComponentType<{ label: string }> = ({ label }) => createElement('p', null, label)

test('nothing loads until a doorway is preloaded or rendered', () => {
  let loads = 0
  lazyDoorway(async () => {
    loads += 1
    return Panel
  })
  assert.equal(loads, 0)
})

test('preloading starts one load, however often it is called', async () => {
  let loads = 0
  const Doorway = lazyDoorway(async () => {
    loads += 1
    return Panel
  })
  Doorway.preload()
  Doorway.preload()
  await Promise.resolve()
  assert.equal(loads, 1)
})

test('a failed preload raises no unhandled rejection', async () => {
  const unhandled: unknown[] = []
  const record = (reason: unknown) => { unhandled.push(reason) }
  process.on('unhandledRejection', record)
  try {
    const Doorway = lazyDoorway<{ label: string }>(async () => { throw new Error('offline') })
    Doorway.preload()
    await new Promise((resolve) => setTimeout(resolve, 10))
    assert.deepEqual(unhandled, [])
  } finally {
    process.off('unhandledRejection', record)
  }
})

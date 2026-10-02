import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { DEFAULT_BROWSER_HOMEPAGE } from '@nessie/schemas'

import {
  browserRestingSurface,
  START_PAGE_GOOGLE_IMAGE,
} from '../src/components/features/browser-cloud/browser-resting-surface.js'

const picture = 'data:image/jpeg;base64,AAAA'

test('a browser that has run shows the viewer’s own last screenshot under play', () => {
  assert.deepEqual(
    browserRestingSurface({
      hasTabs: true, selected: { screenshotDataUrl: picture }, startPage: DEFAULT_BROWSER_HOMEPAGE,
    }),
    { kind: 'screenshot', src: picture },
  )
  // Its own picture wins whatever the start page is.
  assert.deepEqual(
    browserRestingSurface({ hasTabs: true, selected: { screenshotDataUrl: picture }, startPage: 'https://intranet.example' }),
    { kind: 'screenshot', src: picture },
  )
})

test('a browser that has never run shows the committed start page only while it is Google', () => {
  assert.deepEqual(
    browserRestingSurface({ hasTabs: false, selected: null, startPage: DEFAULT_BROWSER_HOMEPAGE }),
    { kind: 'start-page', src: START_PAGE_GOOGLE_IMAGE },
  )
  assert.deepEqual(
    browserRestingSurface({ hasTabs: false, selected: null, startPage: 'https://intranet.example' }),
    { kind: 'plain' },
  )
  // Before the start page is known the picture would be a guess.
  assert.deepEqual(browserRestingSurface({ hasTabs: false, selected: null, startPage: null }), { kind: 'plain' })
})

test('a tab whose capture produced no picture stands on a plain surface, never the start page', () => {
  assert.deepEqual(
    browserRestingSurface({
      hasTabs: true, selected: { screenshotDataUrl: null }, startPage: DEFAULT_BROWSER_HOMEPAGE,
    }),
    { kind: 'plain' },
  )
})

test('the start-page picture is committed beside the face, at the surface’s 16:10 proportions', () => {
  const path = fileURLToPath(START_PAGE_GOOGLE_IMAGE)
  assert.ok(existsSync(path), `missing ${path}`)
  const png = readFileSync(path)
  // PNG signature, then the IHDR width and height.
  assert.equal(png.subarray(1, 4).toString('latin1'), 'PNG')
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  assert.equal(width * 10, height * 16)
})

test('the idle face draws the surface with a play button rather than an empty window', () => {
  const face = readFileSync(
    fileURLToPath(new URL('../src/components/features/browser-cloud/BrowserLastState.tsx', import.meta.url)),
    'utf8',
  )
  assert.match(face, /browserRestingSurface\(/)
  assert.match(face, /<Icon filled name="play"/)
  assert.doesNotMatch(face, /lastState\.(noPicture|nothingOpen)/)
})

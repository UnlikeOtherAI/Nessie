import assert from 'node:assert/strict'
import test from 'node:test'

import * as ReactNamespace from 'react'
import { createElement } from 'react'

import { DesktopWindowFrame } from '../src/layouts/DesktopWindowFrame.js'
import type { DesktopWindowFrameAdapter } from '../src/layouts/desktop-window-adapter.js'
import { renderMarkupWhenReady } from './support/render-markup-when-ready.js'

;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace

const adapter: DesktopWindowFrameAdapter = {
  isFullscreen: async () => false,
  isMaximized: async () => false,
  onResized: async () => () => undefined,
  startResizeDragging: async () => undefined,
  toggleMaximize: async () => undefined,
}

const renderFrame = (platform: 'linux' | 'macos' | 'windows' | null): Promise<string> =>
  renderMarkupWhenReady(
    createElement(
      DesktopWindowFrame,
      { adapter, platform },
      createElement('main', { id: 'workspace' }, 'Nessie'),
    ),
  )

test('Linux and Windows render the same shared controls with platform-owned silhouettes', async () => {
  const windows = await renderFrame('windows')
  const linux = await renderFrame('linux')
  assert.match(windows, /data-platform="windows"/)
  assert.match(linux, /data-platform="linux"/)
  assert.match(windows, /aria-label="Window controls"/)
  assert.match(linux, /aria-label="Window controls"/)
  assert.match(windows, /data-tauri-drag-region/)
  assert.match(linux, /data-tauri-drag-region/)
  assert.equal((windows.match(/class="desktop-window-frame-resize /g) ?? []).length, 8)
  assert.equal((linux.match(/class="desktop-window-frame-resize /g) ?? []).length, 8)
})

test('the web and macOS keep their existing native frame', async () => {
  const content = '<main id="workspace">Nessie</main>'
  assert.equal(await renderFrame(null), content)
  assert.equal(await renderFrame('macos'), content)
})

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../../desktop/src-tauri/src/desktop_notifications_init.js', import.meta.url), 'utf8')

test('desktop notification cannot finish showing after permission wait crosses team retirement', async () => {
  let permit!: (value: boolean) => void
  const sent: unknown[] = []
  const window = {
    __nessieContentGeneration: 'document:1',
    __nessieDesktopNotify: undefined as undefined | ((input: unknown) => Promise<boolean>),
    __nessieDesktopRetireContent: undefined as undefined | (() => void),
    __TAURI__: { notification: {
      isPermissionGranted: () => new Promise<boolean>((resolve) => { permit = resolve }),
      sendNotification: (input: unknown) => { sent.push(input) },
    } },
  }
  runInNewContext(source, { window, Map, Math, Promise, Number })
  const pending = window.__nessieDesktopNotify!({
    body: 'New message', title: 'Nessie', path: '/channels/A', contentGeneration: 'document:1',
  })
  window.__nessieContentGeneration = 'document:2'
  window.__nessieDesktopRetireContent!()
  permit(true)
  assert.equal(await pending, false)
  assert.deepEqual(sent, [])
})

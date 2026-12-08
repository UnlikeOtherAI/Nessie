import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { subscribeDesktopMailCommand, type DesktopMailCommand } from '../src/lib/desktop-chrome'

const event = 'nessie:mail-menu-command'

test('Mail menu subscriptions are safe without Tauri', (t) => {
  const handler = t.mock.fn()
  subscribeDesktopMailCommand(handler)()
  assert.equal(handler.mock.callCount(), 0)
})

test('the main window receives typed Mail commands and cleans up a pending subscription', async (t) => {
  const host = { crypto: globalThis.crypto }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: host })
  t.after(() => Reflect.deleteProperty(globalThis, 'window'))

  const registered = Promise.withResolvers<number>()
  const registration = Promise.withResolvers<number>()
  const removed = Promise.withResolvers<unknown>()
  mockWindows('main')
  mockIPC((command, args) => {
    if (command === 'plugin:event|listen') {
      assert.ok(args && 'handler' in args && typeof args.handler === 'number')
      assert.equal(args.event, event)
      assert.deepEqual(args.target, { kind: 'WebviewWindow', label: 'main' })
      registered.resolve(args.handler)
      return registration.promise
    }
    if (command === 'plugin:event|unlisten') removed.resolve(args)
  })

  const received: DesktopMailCommand[] = []
  const unsubscribe = subscribeDesktopMailCommand((command) => received.push(command))
  const id = await registered.promise
  const { runCallback } = (host as typeof host & {
    __TAURI_INTERNALS__: { runCallback: (id: number, data: unknown) => void }
  }).__TAURI_INTERNALS__
  const deliver = (payload: unknown) => runCallback(id, { event, id, payload })
  const commands = ['new_email', 'reply', 'reply_all', 'forward', 'archive', 'mark_unread', 'flag']
  for (const command of commands) deliver({ command })
  deliver({ command: 'unknown' })
  deliver(null)
  unsubscribe()
  deliver({ command: 'reply' })
  registration.resolve(id)
  assert.deepEqual(await removed.promise, { event, eventId: id })
  assert.deepEqual(received, commands)
})

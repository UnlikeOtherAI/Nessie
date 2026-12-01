import assert from 'node:assert/strict'
import test from 'node:test'
import { supportsNativeChat, supportsNativeClients } from '../src/lib/native-shell.js'

test('native chat requires the signed-in API audience of the installed build', () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { origin: 'https://admin.test' } } })
  try {
    assert.equal(supportsNativeChat({ chatPreview: 2, chatApiOrigin: 'https://admin.test' }), true)
    assert.equal(supportsNativeChat({ chatPreview: 2, chatApiOrigin: 'https://other.test' }), false)
    assert.equal(supportsNativeChat({ chatPreview: 2 }), false)
    const clients = { platform: 'ios', app: 'nessie', clientsPages: 1, chatApiOrigin: 'https://admin.test' } as const
    assert.equal(supportsNativeClients(clients), true)
    assert.equal(supportsNativeChat(clients), false)
    assert.equal(supportsNativeClients({ ...clients, chatApiOrigin: 'https://other.test' }), false)
    assert.equal(supportsNativeClients({ ...clients, platform: 'android' }), false)
    assert.equal(supportsNativeClients({ ...clients, app: 'family' }), false)
    assert.equal(supportsNativeClients({ ...clients, clientsPages: undefined, chatPreview: 2 }), false)
  } finally {
    if (before) Object.defineProperty(globalThis, 'window', before)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})

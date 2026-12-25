import type { TestContext } from 'node:test'

/** Restore the original descriptor, including a read-only window left by a DOM fixture. */
export const installDeviceWindow = (t: TestContext, value: object) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  })
}

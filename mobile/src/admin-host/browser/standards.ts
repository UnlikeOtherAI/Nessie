import { uuid } from 'expo-modules-core'
import { sha1 } from '@noble/hashes/legacy.js'
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js'
import { randomBytes } from '../../lib/random-bytes'
import { installIntl } from './intl'

/**
 * JavaScript standards Hermes and React Native lack. Libraries look for these on the global object, so they
 * are added there, and only where the engine has none. Nothing here says "this is a browser".
 */
const define = (owner: object, name: string, value: unknown): void => {
  if (name in owner) return
  Object.defineProperty(owner, name, { configurable: true, writable: true, value })
}

const getRandomValues = <View extends ArrayBufferView>(view: View): View => {
  if (view.byteLength > 65_536) throw new RangeError('getRandomValues fills at most 65536 bytes')
  new Uint8Array(view.buffer, view.byteOffset, view.byteLength).set(randomBytes(view.byteLength))
  return view
}

const HASHES: Record<string, (data: Uint8Array) => Uint8Array> = {
  'SHA-1': sha1, 'SHA-256': sha256, 'SHA-384': sha384, 'SHA-512': sha512,
}

const digest = async (algorithm: string | { name: string }, data: BufferSource): Promise<ArrayBuffer> => {
  const name = (typeof algorithm === 'string' ? algorithm : algorithm.name).toUpperCase()
  const hash = HASHES[name]
  if (!hash) throw new Error(`crypto.subtle.digest does not know ${name}`)
  const bytes = ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data)
  const hashed = hash(bytes)
  const result = new ArrayBuffer(hashed.byteLength)
  new Uint8Array(result).set(hashed)
  return result
}

class HostDOMException extends Error {
  constructor(message = '', name = 'Error') {
    super(message)
    Object.defineProperty(this, 'name', { configurable: true, value: name })
  }
}

const installCrypto = (): void => {
  define(globalThis, 'crypto', {})
  define(crypto, 'randomUUID', () => uuid.v4())
  define(crypto, 'getRandomValues', getRandomValues)
  define(crypto, 'subtle', { digest })
}

/** React Native's AbortController forgets the reason and has none of the newer helpers. */
const installAbort = (): void => {
  const signals = Object.getPrototypeOf(new AbortController().signal) as AbortSignal
  if (!('reason' in signals)) {
    const reasons = new WeakMap<AbortSignal, unknown>()
    const abort = AbortController.prototype.abort
    AbortController.prototype.abort = function abortWithReason(this: AbortController, reason?: unknown): void {
      if (!this.signal.aborted) {
        reasons.set(this.signal, reason ?? new DOMException('This operation was aborted', 'AbortError'))
      }
      abort.call(this)
    }
    Object.defineProperty(signals, 'reason', {
      configurable: true,
      get(this: AbortSignal) { return reasons.get(this) },
    })
  }
  define(signals, 'throwIfAborted', function throwIfAborted(this: AbortSignal) {
    if (this.aborted) throw this.reason
  })
  define(AbortSignal, 'any', (all: Iterable<AbortSignal>): AbortSignal => {
    const controller = new AbortController()
    const sources = [...all]
    const follow = (source: AbortSignal) => controller.abort(source.reason)
    const aborted = sources.find(source => source.aborted)
    if (aborted) follow(aborted)
    // One listener set per combined signal, dropped as soon as any source ends it.
    else for (const source of sources) {
      const listen = () => follow(source)
      source.addEventListener('abort', listen, { once: true })
      controller.signal.addEventListener('abort', () => source.removeEventListener('abort', listen), { once: true })
    }
    return controller.signal
  })
  define(AbortSignal, 'timeout', (delay: number): AbortSignal => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(new DOMException('The operation timed out', 'TimeoutError')), delay)
    return controller.signal
  })
}

define(globalThis, 'DOMException', HostDOMException)
installCrypto()
installAbort()
installIntl()

import { reportMobileFault } from './error-reporting'

const AUTH_CALLBACK_URL = 'nessie://auth/callback'
const CANCEL_CALLBACK_URL = `${AUTH_CALLBACK_URL}?error=access_denied`
const ERROR_CALLBACK_URL = `${AUTH_CALLBACK_URL}?error=native_auth_error`
const ACK_TIMEOUT_MS = 30_000

export type ExternalAuthTerminalResult =
  | { callbackUrl: string; kind: 'callback' }
  | { callbackUrl: string; kind: 'cancelled' }
  | { callbackUrl: string; kind: 'error' }

const externalAuthCallback = (value: string, state?: string): string | null => {
  try {
    const url = new URL(value)
    if (url.protocol !== 'nessie:' || url.host !== 'auth' || url.pathname !== '/callback'
      || url.username || url.password) return null
    if (state && !url.searchParams.has('state')) url.searchParams.set('state', state)
    return url.toString()
  } catch {
    return null
  }
}

export const mapExternalAuthSessionResult = (
  result: { type: string; url?: string },
  state?: string,
): ExternalAuthTerminalResult => {
  if (result.type === 'success' && result.url) {
    const callbackUrl = externalAuthCallback(result.url, state)
    if (callbackUrl) return { callbackUrl, kind: 'callback' }
  }
  if (result.type === 'cancel' || result.type === 'dismiss') {
    const suffix = state ? `&state=${encodeURIComponent(state)}` : ''
    return { callbackUrl: `${CANCEL_CALLBACK_URL}${suffix}`, kind: 'cancelled' }
  }
  const suffix = state ? `&state=${encodeURIComponent(state)}` : ''
  return { callbackUrl: `${ERROR_CALLBACK_URL}${suffix}`, kind: 'error' }
}

export type NativeExternalAuthDelivery = { id: number; url: string }

export type NativeExternalAuthDeliveryQueue = {
  acknowledge: (id: number) => void
  enqueue: (url: string) => NativeExternalAuthDelivery
  head: () => NativeExternalAuthDelivery | null
  expectAcknowledgement: (id: number) => void
  subscribe: (listener: () => void) => () => void
}

/** Process-lifetime native queue: WebView reloads cannot erase terminal results. */
export const createNativeExternalAuthDeliveryQueue = (
  limit = 4,
  ackTimeoutMs = ACK_TIMEOUT_MS,
): NativeExternalAuthDeliveryQueue => {
  const queued: NativeExternalAuthDelivery[] = []
  let nextId = 1
  let deadline: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<() => void>()
  const notify = (): void => listeners.forEach((listener) => listener())
  const removeHead = (): void => {
    clearTimeout(deadline)
    deadline = undefined
    queued.shift()
  }
  return {
    acknowledge: (id) => {
      if (queued[0]?.id === id) removeHead()
      else if (!Number.isSafeInteger(id) || id < 1 || id >= nextId
        || queued.some((entry) => entry.id === id)) reportMobileFault('auth_ack_failed')
    },
    enqueue: (url) => {
      const entry = { id: nextId, url }
      nextId += 1
      if (queued.length >= limit) {
        removeHead()
        reportMobileFault('auth_queue_evicted')
      }
      queued.push(entry)
      notify()
      return entry
    },
    head: () => queued[0] ?? null,
    expectAcknowledgement: (id) => {
      if (queued[0]?.id !== id) return
      if (deadline !== undefined) return
      deadline = setTimeout(() => {
        if (queued[0]?.id !== id) return
        removeHead()
        reportMobileFault('auth_ack_failed')
        notify()
      }, ackTimeoutMs)
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

/** Acknowledge only after SPA completion; reloads retain and redeliver the result. */
export const nativeExternalAuthDeliveryScript = (
  delivery: NativeExternalAuthDelivery,
): string => {
  const id = JSON.stringify(delivery.id)
  const url = JSON.stringify(delivery.url)
  return `(function(){var w=window;if(typeof w.__nessieExternalAuthCallback!=='function')return;`
    + `function post(type){w.ReactNativeWebView.postMessage(JSON.stringify({type:type,id:${id}}));}`
    + `function fail(type){try{post(type);}catch(e){}}`
    + `var p;try{p=w.__nessieExternalAuthCallback(${url});}`
    + `catch(e){fail('nessie:external-auth-callback-failed');return;}`
    + `Promise.resolve(p).then(function(){try{post('nessie:external-auth-delivered');}`
    + `catch(e){fail('nessie:external-auth-ack-failed');}},`
    + `function(){fail('nessie:external-auth-callback-failed');});})();`
}

/**
 * Deliver the queue head without consuming it. Native lifecycle signals may
 * call this repeatedly; only the SPA's acknowledgement advances the queue.
 */
export const flushNativeExternalAuthDelivery = (
  queue: NativeExternalAuthDeliveryQueue,
  inject: (script: string) => void,
): boolean => {
  const delivery = queue.head()
  if (!delivery) return false
  queue.expectAcknowledgement(delivery.id)
  try {
    inject(nativeExternalAuthDeliveryScript(delivery))
    return true
  } catch (error) {
    reportMobileFault('auth_callback_failed', error)
    return false
  }
}

export const externalAuthErrorResult = (state?: string): ExternalAuthTerminalResult =>
  mapExternalAuthSessionResult({ type: 'error' }, state)

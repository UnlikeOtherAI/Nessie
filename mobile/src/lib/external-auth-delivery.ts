// The callbacks are passed in so this module stays pure: the running app's own
// is `AUTH_CALLBACK_URL` (app-variant.ts).

/** What every page older than per-app sign-in asks the provider to return to. */
export const OLDER_PAGE_AUTH_CALLBACK_URL = 'nessie://auth/callback'

/**
 * The return a sign-in the page started waits for: the one the page asked the
 * provider for, so the system browser hands back what the provider sends.
 * A page that names none predates per-app sign-in and asked for Nessie's. A
 * page may name only this app's own; anything else is refused (null).
 */
export const externalAuthSessionCallbackUrl = (requested: unknown, own: string): string | null => {
  if (requested === undefined) return OLDER_PAGE_AUTH_CALLBACK_URL
  return requested === own ? own : null
}

export type ExternalAuthTerminalResult =
  | { callbackUrl: string; kind: 'callback' }
  | { callbackUrl: string; kind: 'cancelled' }
  | { callbackUrl: string; kind: 'error' }

const withLaunchState = (value: string, state?: string): string => {
  if (!state) return value
  try {
    const url = new URL(value)
    if (!url.searchParams.has('state')) url.searchParams.set('state', state)
    return url.toString()
  } catch {
    return value
  }
}

export const mapExternalAuthSessionResult = (
  result: { type: string; url?: string },
  callbackUrl: string,
  state?: string,
  requireCallbackState = false,
): ExternalAuthTerminalResult => {
  if (result.type === 'success' && result.url) {
    if (!requireCallbackState) return { callbackUrl: withLaunchState(result.url, state), kind: 'callback' }
    if (state && isNativeAuthCallbackUrl(result.url, callbackUrl)
      && new URL(result.url).searchParams.get('state') === state) {
      return { callbackUrl: result.url, kind: 'callback' }
    }
  }
  const suffix = state ? `&state=${encodeURIComponent(state)}` : ''
  if (result.type === 'cancel' || result.type === 'dismiss') {
    return { callbackUrl: `${callbackUrl}?error=access_denied${suffix}`, kind: 'cancelled' }
  }
  return { callbackUrl: `${callbackUrl}?error=native_auth_error${suffix}`, kind: 'error' }
}

/**
 * Whether an address the operating system opened this app with is this app's
 * own sign-in return: exactly `<scheme>://auth/callback`, with a query and
 * nothing else. Android delivers it this way when the system browser finishes
 * after the app was restarted behind it.
 */
export const isNativeAuthCallbackUrl = (value: string, callbackUrl: string): boolean => {
  if (value !== callbackUrl && !value.startsWith(`${callbackUrl}?`)) return false
  try {
    const url = new URL(value)
    const expected = new URL(callbackUrl)
    return url.protocol === expected.protocol && url.host === expected.host
      && url.pathname === expected.pathname && url.hash === ''
  } catch {
    return false
  }
}

export type NativeExternalAuthDelivery = { id: number; url: string }

export type NativeExternalAuthDeliveryQueue = {
  acknowledge: (id: number) => void
  enqueue: (url: string) => NativeExternalAuthDelivery
  head: () => NativeExternalAuthDelivery | null
}

/** Process-lifetime native queue: WebView reloads cannot erase terminal results. */
export const createNativeExternalAuthDeliveryQueue = (
  limit = 4,
): NativeExternalAuthDeliveryQueue => {
  const queued: NativeExternalAuthDelivery[] = []
  let nextId = 1
  return {
    acknowledge: (id) => {
      const index = queued.findIndex((entry) => entry.id === id)
      if (index >= 0) queued.splice(index, 1)
    },
    enqueue: (url) => {
      const entry = { id: nextId, url }
      nextId += 1
      if (queued.length >= limit) queued.shift()
      queued.push(entry)
      return entry
    },
    head: () => queued[0] ?? null,
  }
}

/** Acknowledge only after SPA completion; reloads retain and redeliver the result. */
export const nativeExternalAuthDeliveryScript = (
  delivery: NativeExternalAuthDelivery,
): string => {
  const id = JSON.stringify(delivery.id)
  const url = JSON.stringify(delivery.url)
  return `(function(){var w=window;if(typeof w.__nessieExternalAuthCallback!=='function')return;`
    + `var p;try{p=w.__nessieExternalAuthCallback(${url});}catch(e){return;}`
    + `Promise.resolve(p).then(function(){try{w.ReactNativeWebView.postMessage(JSON.stringify(`
    + `{type:'nessie:external-auth-delivered',id:${id}}));}catch(e){}}).catch(function(){});})();`
}

/**
 * Deliver the queue head without consuming it. Native lifecycle signals may
 * call this repeatedly; only the SPA's acknowledgement advances the queue.
 */
export const flushNativeExternalAuthDelivery = (
  queue: Pick<NativeExternalAuthDeliveryQueue, 'head'>,
  inject: (script: string) => void,
): boolean => {
  const delivery = queue.head()
  if (!delivery) return false
  inject(nativeExternalAuthDeliveryScript(delivery))
  return true
}

export const externalAuthErrorResult = (callbackUrl: string, state?: string): ExternalAuthTerminalResult =>
  mapExternalAuthSessionResult({ type: 'error' }, callbackUrl, state)

// The callbacks are passed in so this module stays pure: the running app's own
// is `AUTH_CALLBACK_URL` (app-variant.ts).

export type ExternalAuthTerminalResult =
  | { callbackUrl: string; kind: 'callback' }
  | { callbackUrl: string; kind: 'cancelled' }
  | { callbackUrl: string; kind: 'error' }

const withLaunchState = (value: string, state?: string): string => {
  if (!state) return value
  const url = new URL(value)
  if (!url.searchParams.has('state')) url.searchParams.set('state', state)
  return url.toString()
}

export const mapExternalAuthSessionResult = (
  result: { type: string; url?: string },
  callbackUrl: string,
  state?: string,
  requireCallbackState = false,
): ExternalAuthTerminalResult => {
  if (result.type === 'success' && result.url) {
    if (!requireCallbackState && isNativeAuthCallbackUrl(result.url, callbackUrl)) {
      return { callbackUrl: withLaunchState(result.url, state), kind: 'callback' }
    }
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

export const externalAuthErrorResult = (callbackUrl: string, state?: string): ExternalAuthTerminalResult =>
  mapExternalAuthSessionResult({ type: 'error' }, callbackUrl, state)

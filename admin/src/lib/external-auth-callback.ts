import { readNativeShellInfo } from './native-shell'
import { currentAppFolder } from './team-path'

/**
 * Nessie's own native return: the desktop app's, and the mobile app's when an
 * older installed shell names none.
 */
export const DESKTOP_REDIRECT_URI = 'nessie://auth/callback'

const NATIVE_CALLBACK_URI = /^[a-z][a-z0-9+.-]*:\/\/auth\/callback$/

/**
 * The installed mobile app's own sign-in return, which its shell publishes as
 * `authCallbackUrl`: `nessie://auth/callback` for Nessie and
 * `nessie-family://auth/callback` for Nessie Family. Each app owns only its
 * own scheme, so a return addressed to the other app's would open that app.
 * The API refuses any value it has not registered.
 */
export const nativeAuthRedirectUri = (): string => {
  const advertised = readNativeShellInfo()?.authCallbackUrl
  return typeof advertised === 'string' && NATIVE_CALLBACK_URI.test(advertised) ? advertised : DESKTOP_REDIRECT_URI
}

export type ExternalAuthCallback =
  | { code: string; kind: 'code'; state: string | null }
  | { kind: 'cancelled'; state: string | null }
  | { error: string; kind: 'provider-error'; state: string | null }

export type ExternalAuthCallbackEnvelope = {
  callback: ExternalAuthCallback
  redirectUri: string
}

/**
 * The web redirect URI the provider binds into its code, and the one screen
 * the callback completes on: `LoginRoute` shows the waiting card instead of
 * the form while a callback is in the address.
 */
export const WEB_EXTERNAL_AUTH_LANDING_PATH = '/login'

const TEAM_ARRIVAL_PARAM = 'arrive'
const TEAM_ARRIVAL_VALUE = 'team'

/**
 * The registered redirect a browser asks for when its sign-in may finish on
 * the team's own address (docs/standards/team-hosts.md). The API advertises
 * the same URL (`teamSignIn.redirectUri`) and registers it with the provider.
 */
export const teamArrivalRedirectUri = (origin: string): string =>
  `${origin}${WEB_EXTERNAL_AUTH_LANDING_PATH}?${TEAM_ARRIVAL_PARAM}=${TEAM_ARRIVAL_VALUE}`

const isTeamArrivalRedirect = (url: URL): boolean =>
  url.searchParams.get(TEAM_ARRIVAL_PARAM) === TEAM_ARRIVAL_VALUE

export const hasWebExternalAuthCallback = (search: string): boolean => {
  const params = new URLSearchParams(search)
  return params.has('code') || params.has('error')
}

const MAX_CALLBACK_PARAM_LENGTH = 512
const MAX_PENDING_CALLBACKS = 4
const MAX_HANDLED_CALLBACKS = 16

const bounded = (value: string | null): value is string => Boolean(
  value
  && value.length <= MAX_CALLBACK_PARAM_LENGTH
  && !/[\u0000-\u001f\u007f]/.test(value),
)

const parseCallbackParams = (url: URL): ExternalAuthCallback | null => {
  const codes = url.searchParams.getAll('code')
  const errors = url.searchParams.getAll('error')
  const states = url.searchParams.getAll('state')
  const state = states[0] ?? null
  if (states.length > 1 || (state !== null && !bounded(state))) return null

  if (codes.length === 1 && errors.length === 0 && bounded(codes[0] ?? null)) {
    return { code: codes[0] as string, kind: 'code', state }
  }
  if (errors.length === 1 && codes.length === 0 && bounded(errors[0] ?? null)) {
    const error = errors[0] as string
    return error === 'access_denied'
      ? { kind: 'cancelled', state }
      : { error, kind: 'provider-error', state }
  }
  return null
}

/** A callback on the native return this app asked for, and on no other app's. */
export const parseNativeAuthCallbackUrl = (
  value: string,
  redirectUri: string = DESKTOP_REDIRECT_URI,
): ExternalAuthCallback | null => {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (
    url.protocol !== new URL(redirectUri).protocol
    || url.hostname !== 'auth'
    || url.pathname !== '/callback'
    || url.username !== ''
    || url.password !== ''
    || url.port !== ''
    || url.hash !== ''
  ) {
    return null
  }
  return parseCallbackParams(url)
}

export const parseWebAuthCallbackUrl = (
  value: string,
  expectedOrigin: string,
): ExternalAuthCallbackEnvelope | null => {
  let url: URL
  try {
    url = new URL(value, expectedOrigin)
  } catch {
    return null
  }
  // The family address's sign-in is under the app's folder (`/app/login`).
  const landingPath = `${currentAppFolder()}${WEB_EXTERNAL_AUTH_LANDING_PATH}`
  if (
    url.origin !== expectedOrigin
    || url.pathname !== landingPath
    || url.hash !== ''
  ) return null
  const callback = parseCallbackParams(url)
  if (!callback) return null
  // A code is exchanged with the registered URL it arrived on. A sign-in that
  // asked to finish on a team's address and resolved no team comes back on
  // that request's own URL, which is this page with its marker.
  const landing = `${expectedOrigin}${landingPath}`
  return { callback, redirectUri: isTeamArrivalRedirect(url) ? teamArrivalRedirectUri(expectedOrigin) : landing }
}

// The shape UOA holds its team labels to; a team's label is its path segment.
const TEAM_PATH_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

export type TeamArrivalCallback = {
  code: string
  state: string
  /** The address the code arrived on, which is what it is exchanged with. */
  redirectUri: string
  /** The team's path prefix on this organisation's address, e.g. `/design`. */
  teamPath: string
}

/**
 * A code the provider delivered to a team's own address:
 * `<team>/login?code=…&state=…` on an organisation's address. Only a
 * completed sign-in arrives there; a cancelled or failed one returns to the
 * registered URL on the shared entry.
 */
export const parseTeamArrivalCallbackUrl = (value: string): TeamArrivalCallback | null => {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  const [, team, route, ...rest] = url.pathname.split('/')
  if (url.protocol !== 'https:' || url.hash !== '' || rest.length > 0 || !team
    || !TEAM_PATH_LABEL.test(team) || `/${route}` !== WEB_EXTERNAL_AUTH_LANDING_PATH) return null
  const callback = parseCallbackParams(url)
  if (callback?.kind !== 'code' || callback.state === null) return null
  return {
    code: callback.code, state: callback.state,
    redirectUri: `${url.origin}/${team}${WEB_EXTERNAL_AUTH_LANDING_PATH}`, teamPath: `/${team}`,
  }
}

const semanticKey = (envelope: ExternalAuthCallbackEnvelope): string => {
  const { callback } = envelope
  const values = callback.kind === 'code'
    ? [callback.kind, callback.code, callback.state ?? '']
    : callback.kind === 'provider-error'
      ? [callback.kind, callback.error, callback.state ?? '']
      : [callback.kind, callback.state ?? '']
  return values.map((value) => `${value.length}:${value}`).join('|')
}

export type ExternalAuthCallbackHub = {
  handleNativeUrl: (url: string) => Promise<void>
  handleWebUrl: (url: string, origin: string) => Promise<void>
  setReady: (ready: boolean) => void
  submit: (envelope: ExternalAuthCallbackEnvelope) => Promise<void>
}

export type ExternalAuthCallbackReplayCache = {
  has: (semanticKey: string) => boolean
  remember: (semanticKey: string) => void
}

type QueuedCallback = {
  envelope: ExternalAuthCallbackEnvelope
  reject: (error: unknown) => void
  resolve: () => void
}

/** Process-local serialization; durable intent stays pending until completion. */
export const createExternalAuthCallbackHub = (
  onCallback: (envelope: ExternalAuthCallbackEnvelope) => Promise<boolean>,
  replayCache?: ExternalAuthCallbackReplayCache,
  onInvalidNativeCallback?: () => Promise<void>,
): ExternalAuthCallbackHub => {
  const queued: QueuedCallback[] = []
  const handled = new Map<string, true>()
  let ready = false
  let chain = Promise.resolve()

  const remember = (key: string): void => {
    handled.set(key, true)
    replayCache?.remember(key)
    if (handled.size > MAX_HANDLED_CALLBACKS) {
      const oldest = handled.keys().next().value
      if (oldest) handled.delete(oldest)
    }
  }
  const flush = (): void => {
    if (!ready) return
    while (queued.length > 0) {
      const delivery = queued.shift()
      if (!delivery) continue
      chain = chain.then(async () => {
        const key = semanticKey(delivery.envelope)
        if (
          !handled.has(key)
          && !replayCache?.has(key)
          && await onCallback(delivery.envelope)
        ) remember(key)
        delivery.resolve()
      }, () => undefined).catch((error: unknown) => {
        delivery.reject(error)
      })
    }
  }
  const submit = (envelope: ExternalAuthCallbackEnvelope): Promise<void> => {
    return new Promise<void>((resolve, reject) => {
      if (queued.length >= MAX_PENDING_CALLBACKS) {
        reject(new Error('The external-auth callback queue is full.'))
        return
      }
      queued.push({ envelope, reject, resolve })
      flush()
    })
  }
  const handleNativeUrl = (url: string): Promise<void> => {
    const redirectUri = nativeAuthRedirectUri()
    const callback = parseNativeAuthCallbackUrl(url, redirectUri)
    return callback
      ? submit({ callback, redirectUri })
      : onInvalidNativeCallback?.() ?? Promise.resolve()
  }

  return {
    handleNativeUrl,
    handleWebUrl: (url, origin) => {
      const envelope = parseWebAuthCallbackUrl(url, origin)
      return envelope ? submit(envelope) : Promise.resolve()
    },
    setReady: (nextReady) => {
      ready = nextReady
      flush()
    },
    submit,
  }
}

import type { ExpectedTeamTarget } from './auth-session.js'
import { SsoIntentSchema } from '@nessie/schemas'

const PENDING_EXTERNAL_AUTH_KEY = 'nessie.pendingExternalAuth'
const COMPLETED_EXTERNAL_AUTH_CALLBACKS_KEY = 'nessie.completedExternalAuthCallbacks'
const MAX_COMPLETED_EXTERNAL_AUTH_CALLBACKS = 16
const MAX_CALLBACK_SEMANTIC_KEY_LENGTH = 2_048

// Bounds for every caller-influenced string persisted in the pending record.
// UOA org/team ids, provider ids, team hints, and return paths are all
// short identifiers or in-app routes; anything longer is refused up front.
const MAX_EXTERNAL_ID_LENGTH = 256
const MAX_RETURN_PATH_LENGTH = 512
// Code verifiers are 43-128 chars per RFC 7636; states are short opaque
// randoms. Both are refused outright when unbounded rather than persisted.
const MAX_SECRET_LENGTH = 256
const MAX_STATE_LENGTH = 512

// Reject backslashes and ASCII controls outright: a browser URL parser treats
// them as alternate separators or strips them, which is exactly how a stored
// intent escapes its intended target.
const isCleanText = (value: string): boolean =>
  !/[\\\u0000-\u001f\u007f]/.test(value)

const isBoundedId = (value: unknown): value is string =>
  typeof value === 'string'
  && value.trim().length > 0
  && value.length <= MAX_EXTERNAL_ID_LENGTH
  && isCleanText(value)

const isBoundedSecret = (value: unknown): value is string =>
  typeof value === 'string'
  && value.trim().length > 0
  && value.length <= MAX_SECRET_LENGTH
  && isCleanText(value)

const isBoundedState = (value: unknown): value is string =>
  typeof value === 'string'
  && value.trim().length > 0
  && value.length <= MAX_STATE_LENGTH
  && isCleanText(value)

// Only in-app absolute paths may be restored after an exchange. A leading `//`
// is protocol-relative, a backslash is an alternate separator in URL parsers,
// and an ASCII control never reaches a router.
const sanitizeReturnPath = (value: string | undefined): string | undefined =>
  value
  && value.startsWith('/')
  && !value.startsWith('//')
  && isCleanText(value)
  && value.length <= MAX_RETURN_PATH_LENGTH
    ? value
    : undefined

// Minimal, framework-neutral key/value store. On web this is backed by
// `window.sessionStorage`; on React Native the host injects an equivalent.
export type PkceStorage = {
  getItem: (key: string) => string | null
  removeItem: (key: string) => void
  setItem: (key: string, value: string) => void
}

export type CompletedExternalAuthCallbackCache = {
  has: (semanticKey: string) => boolean
  remember: (semanticKey: string) => void
}

// Exact external (UOA) team a reauthorization flow must land on. Stored
// with the PKCE entry so an authenticated recovery can verify the exchanged
// session before applying it, and a plain login can refuse a mismatched one.
export type PendingExternalAuthTarget = ExpectedTeamTarget

export type PendingExternalAuth = {
  /**
   * This sign-in adds another account beside the one already signed in: the
   * provider was asked for its account chooser, and the callback signs the
   * new account in beside the current one instead of replacing it.
   */
  addAccount?: true
  codeVerifier: string
  providerId: string
  // App route to land on after the exchange completes (defaults to /channels).
  returnPath?: string
  state: string
  ssoIntent?: string
  /**
   * Where a *completed* flow lands, overriding the default arrival. Held to
   * the same in-app-path rules as `returnPath`, and carried for the one caller
   * that needs it: founding an organisation sends the person to the
   * billing-region prompt rather than to the home every team has.
   */
  successPath?: string
  targetTeam?: PendingExternalAuthTarget
  /** Existing account reference at launch; never a credential or profile copy. */
  sourceUserId?: string
  organizationId?: string
  teamHint?: string
  theme?: string
}

export type BeginExternalAuthResult = {
  authorizeUrl: string
  state: string
}

export type PendingExternalAuthClaim =
  | { kind: 'absent' }
  | { kind: 'claimed'; pending: PendingExternalAuth }
  | { kind: 'state-mismatch'; pending: PendingExternalAuth }

export type BeginExternalAuthInput = {
  /**
   * Add another account: the provider must show its account chooser
   * (`prompt=select_account`) rather than reuse the account it is signed into.
   * Never combined with `targetTeam`, which reauthorizes the current account.
   */
  addAccount?: boolean
  /** Ask for account selection without turning exact-team recovery into a new login. */
  selectAccount?: boolean
  // Absolute API base URL (already resolved by the host app).
  baseUrl: string
  // Optional base used to resolve a relative `baseUrl` (web passes
  // `window.location.origin`); unused when `baseUrl` is absolute.
  origin?: string
  providerId: string
  redirectUri: string
  // App route to land on after the exchange completes (defaults to /channels).
  returnPath?: string
  /**
   * The exact pending state this user deliberately chose to replace. A boolean
   * "replace" would let concurrent launchers tear down each other's PKCE
   * exchange; matching the state keeps replacement a compare-and-reserve
   * transition in this synchronous section.
   */
  replacePendingState?: string
  storage: PkceStorage
  ssoIntent?: string
  // Where a completed flow lands, when the default arrival is not the right one.
  successPath?: string
  targetTeam?: PendingExternalAuthTarget
  sourceUserId?: string
  organizationId?: string
  teamHint?: string
  theme?: string
}

const randomString = (): string => {
  const bytes = new Uint8Array(32)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

const toBase64Url = (value: ArrayBuffer): string =>
  btoa(String.fromCharCode(...new Uint8Array(value)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')

const createCodeChallenge = async (codeVerifier: string): Promise<string> => {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(codeVerifier),
  )
  return toBase64Url(digest)
}

export const beginExternalAuth = async ({
  addAccount,
  selectAccount,
  baseUrl,
  origin,
  providerId,
  redirectUri,
  returnPath,
  replacePendingState,
  storage,
  ssoIntent,
  successPath,
  targetTeam,
  sourceUserId,
  organizationId,
  teamHint,
  theme,
}: BeginExternalAuthInput): Promise<BeginExternalAuthResult> => {
  // providerId names the authorize endpoint; it must be bounded before it is
  // persisted with the exchange entry or allowed to retire a previous entry.
  if (!isBoundedId(providerId)) {
    throw new Error('The external auth provider id must be a bounded identifier.')
  }
  if (ssoIntent !== undefined && !SsoIntentSchema.safeParse(ssoIntent).success) {
    throw new Error('The organisation sign-in intent must be a bounded opaque value.')
  }
  const sanitizedTheme = !ssoIntent && theme !== undefined && isBoundedId(theme) ? theme : undefined
  const sanitizedReturnPath = sanitizeReturnPath(returnPath)
  const sanitizedSuccessPath = sanitizeReturnPath(successPath)
  if (organizationId !== undefined && !/^[A-Za-z0-9_-]{1,256}$/.test(organizationId)) {
    throw new Error('The sign-in organization must be a bounded identifier.')
  }
  const sanitizedTeamHint = isBoundedId(teamHint) ? teamHint : undefined
  if (
    targetTeam
    && (
      !isBoundedId(targetTeam.organizationId)
      || !isBoundedId(targetTeam.teamId)
    )
  ) {
    throw new Error('The team-switch target must carry bounded organization and team ids.')
  }
  if (addAccount && targetTeam) {
    throw new Error('Adding an account cannot also reauthorize a team switch.')
  }
  if (sourceUserId !== undefined && (!targetTeam || !isBoundedId(sourceUserId))) {
    throw new Error('The team-switch source must be a bounded account reference.')
  }

  const existing = readPendingExternalAuth(storage)
  if (existing) {
    if (replacePendingState !== existing.state) {
      throw new Error('An external sign-in is already in progress.')
    }
    // No await separates the equality check, removal, and new reservation.
    // A second restart holding the old state therefore cannot erase the new
    // flow that the first restart has already created.
    clearPendingExternalAuth(storage)
  }

  const codeVerifier = randomString()
  const state = randomString()

  storage.setItem(
    PENDING_EXTERNAL_AUTH_KEY,
    JSON.stringify({
      ...(addAccount ? { addAccount: true as const } : {}),
      codeVerifier,
      providerId,
      ...(sanitizedReturnPath ? { returnPath: sanitizedReturnPath } : {}),
      state,
      ...(ssoIntent ? { ssoIntent } : {}),
      ...(sanitizedSuccessPath ? { successPath: sanitizedSuccessPath } : {}),
      ...(targetTeam ? { targetTeam } : {}),
      ...(sourceUserId ? { sourceUserId } : {}),
      ...(organizationId ? { organizationId } : {}),
      ...(sanitizedTeamHint ? { teamHint: sanitizedTeamHint } : {}),
      ...(sanitizedTheme ? { theme } : {}),
    } satisfies PendingExternalAuth),
  )

  try {
    // The pending record is reserved before the first await. Two callers in
    // the same turn therefore cannot both create usable state-less UOA flows.
    const codeChallenge = await createCodeChallenge(codeVerifier)
    const authorizeUrl = new URL(
      `${baseUrl}/api/auth/providers/${encodeURIComponent(providerId)}/authorize`,
      origin,
    )
    authorizeUrl.searchParams.set('codeChallenge', codeChallenge)
    authorizeUrl.searchParams.set('redirectUri', redirectUri)
    authorizeUrl.searchParams.set('state', state)
    if (ssoIntent) authorizeUrl.searchParams.set('ssoIntent', ssoIntent)
    if (sanitizedTheme) authorizeUrl.searchParams.set('theme', sanitizedTheme)
    if (sanitizedTeamHint) authorizeUrl.searchParams.set('teamHint', sanitizedTeamHint)
    if (organizationId) authorizeUrl.searchParams.set('organizationId', organizationId)
    if (addAccount || selectAccount) authorizeUrl.searchParams.set('prompt', 'select_account')

    const response = await fetch(authorizeUrl.toString())
    if (!response.ok) {
      throw new Error(await response.text())
    }

    const payload = (await response.json()) as { data: { authorizeUrl: string } }
    return { authorizeUrl: payload.data.authorizeUrl, state }
  } catch (error) {
    // A second deliberate launch may replace this intent while the authorize
    // request is in flight. Retire only the record this request created.
    clearPendingExternalAuthMatching(storage, state)
    throw error
  }
}

export const clearPendingExternalAuth = (storage: PkceStorage): void => {
  storage.removeItem(PENDING_EXTERNAL_AUTH_KEY)
}

export const clearPendingExternalAuthMatching = (
  storage: PkceStorage,
  state: string,
): boolean => {
  const pending = readPendingExternalAuth(storage)
  if (!pending || pending.state !== state) return false
  clearPendingExternalAuth(storage)
  return true
}

// In-memory storage for hosts without Web Storage (React Native shells,
// tests). The pending record is process-lifetime there, which still binds
// one authorize flow to one callback.
export const createMemoryPkceStorage = (): PkceStorage => {
  const entries = new Map<string, string>()
  return {
    getItem: (key) => entries.get(key) ?? null,
    removeItem: (key) => {
      entries.delete(key)
    },
    setItem: (key, value) => {
      entries.set(key, value)
    },
  }
}

const isUsableCallbackSemanticKey = (value: unknown): value is string =>
  typeof value === 'string'
  && value.length > 0
  && value.length <= MAX_CALLBACK_SEMANTIC_KEY_LENGTH
  && isCleanText(value)

/**
 * Session-scoped replay suppression for terminal external-auth callbacks.
 * The short FIFO survives an SPA/WebView remount without becoming a durable
 * identity store or a permanent claimed-intent tombstone.
 */
export const createCompletedExternalAuthCallbackCache = (
  storage: PkceStorage,
): CompletedExternalAuthCallbackCache => {
  const read = (): string[] => {
    let value: string | null
    try {
      value = storage.getItem(COMPLETED_EXTERNAL_AUTH_CALLBACKS_KEY)
    } catch {
      return []
    }
    if (!value) return []
    try {
      const parsed: unknown = JSON.parse(value)
      if (
        !Array.isArray(parsed)
        || parsed.length > MAX_COMPLETED_EXTERNAL_AUTH_CALLBACKS
        || !parsed.every(isUsableCallbackSemanticKey)
      ) {
        try {
          storage.removeItem(COMPLETED_EXTERNAL_AUTH_CALLBACKS_KEY)
        } catch {
          // A disabled Web Storage implementation remains a safe cache miss.
        }
        return []
      }
      return parsed
    } catch {
      try {
        storage.removeItem(COMPLETED_EXTERNAL_AUTH_CALLBACKS_KEY)
      } catch {
        // A disabled Web Storage implementation remains a safe cache miss.
      }
      return []
    }
  }

  return {
    has: (semanticKey) => isUsableCallbackSemanticKey(semanticKey)
      && read().includes(semanticKey),
    remember: (semanticKey) => {
      if (!isUsableCallbackSemanticKey(semanticKey)) return
      const callbacks = read().filter((entry) => entry !== semanticKey)
      callbacks.push(semanticKey)
      try {
        storage.setItem(
          COMPLETED_EXTERNAL_AUTH_CALLBACKS_KEY,
          JSON.stringify(callbacks.slice(-MAX_COMPLETED_EXTERNAL_AUTH_CALLBACKS)),
        )
      } catch {
        // Replay suppression degrades to the hub's process-local cache.
      }
    },
  }
}

// A stored entry is usable only when every field is present and bounded; a
// malformed record is discarded and reported as absent so a callback never
// exchanges against a tampered intent.
const isUsablePending = (value: unknown): value is PendingExternalAuth => {
  if (typeof value !== 'object' || value === null) return false
  const pending = value as Partial<PendingExternalAuth>
  if (
    !isBoundedSecret(pending.codeVerifier)
    || !isBoundedId(pending.providerId)
    || !isBoundedState(pending.state)
  ) {
    return false
  }
  if (pending.returnPath !== undefined && sanitizeReturnPath(pending.returnPath) === undefined) {
    return false
  }
  if (pending.successPath !== undefined && sanitizeReturnPath(pending.successPath) === undefined) {
    return false
  }
  if (pending.organizationId !== undefined
    && (typeof pending.organizationId !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(pending.organizationId))) {
    return false
  }
  if (pending.teamHint !== undefined && !isBoundedId(pending.teamHint)) {
    return false
  }
  if (pending.ssoIntent !== undefined && !SsoIntentSchema.safeParse(pending.ssoIntent).success) {
    return false
  }
  if (pending.theme !== undefined && !isBoundedId(pending.theme)) {
    return false
  }
  if (
    pending.addAccount !== undefined
    && (pending.addAccount !== true || pending.targetTeam !== undefined)
  ) {
    return false
  }
  if (pending.targetTeam !== undefined) {
    const target = pending.targetTeam
    if (
      typeof target !== 'object'
      || target === null
      || !isBoundedId(target.organizationId)
      || !isBoundedId(target.teamId)
    ) {
      return false
    }
  }
  if (pending.sourceUserId !== undefined && (!pending.targetTeam || !isBoundedId(pending.sourceUserId))) {
    return false
  }
  return true
}

export const readPendingExternalAuth = (storage: PkceStorage): PendingExternalAuth | null => {
  const value = storage.getItem(PENDING_EXTERNAL_AUTH_KEY)
  if (!value) {
    return null
  }

  try {
    const parsed: unknown = JSON.parse(value)
    if (!isUsablePending(parsed)) {
      clearPendingExternalAuth(storage)
      return null
    }
    return parsed
  } catch {
    clearPendingExternalAuth(storage)
    return null
  }
}

/**
 * Keep a pending intent that began on another address of the same deployment
 * (a sign-in that finishes on a team's own address). It is held to the same
 * rules as one read back from this storage, and never replaces an intent this
 * storage already holds: the address that launched a sign-in owns it.
 */
export const adoptPendingExternalAuth = (storage: PkceStorage, pending: unknown): boolean => {
  if (!isUsablePending(pending) || readPendingExternalAuth(storage)) return false
  storage.setItem(PENDING_EXTERNAL_AUTH_KEY, JSON.stringify(pending))
  return true
}

/**
 * Atomically claims the one pending intent before an async exchange starts.
 * A supplied stale state never destroys a newer launch. Missing state fails
 * closed by default (`state-mismatch`) so code callbacks cannot bypass CSRF
 * binding; callers handling non-code error/cancellation callbacks may opt in
 * via `allowMissingState: true`.
 */
export const claimPendingExternalAuth = (
  storage: PkceStorage,
  state: string | null,
  options?: { allowMissingState?: boolean },
): PendingExternalAuthClaim => {
  const pending = readPendingExternalAuth(storage)
  if (!pending) return { kind: 'absent' }
  if (state === null) {
    return options?.allowMissingState ? { kind: 'claimed', pending } : { kind: 'state-mismatch', pending }
  }
  if (state !== pending.state) {
    return { kind: 'state-mismatch', pending }
  }
  return { kind: 'claimed', pending }
}

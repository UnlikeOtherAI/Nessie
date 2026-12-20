import { isSiteAgentFrame } from './site-agent-frame-session'
import { AccountSlotSchema } from '@nessie/schemas'

const TOKEN_KEY = 'nessie.admin.token'
const TOKEN_MODE_KEY = 'nessie.admin.token-mode'
const ACCOUNT_SLOT_KEY = 'nessie.admin.account-slot'
/** The last admitted `/me` beside the bearer it was read with (lib/session-snapshot-storage.ts). */
export const SESSION_SNAPSHOT_KEY = 'nessie.admin.session-snapshot'
/** Which team each tenant address opened for each person (lib/tenant-team-storage.ts). */
export const TENANT_TEAM_ANSWERS_KEY = 'nessie.admin.tenant-teams'
const COOKIE_PREFIX = 'nessie.admin.'
const framePreferences = new Map<string, unknown>()
const tokenMemory = new Map<string, string | null>()
const readTokenHint = (key: string): string | null => {
  if (isSiteAgentFrame()) return tokenMemory.get(key) ?? null
  if (tokenMemory.has(key)) return tokenMemory.get(key) ?? null
  try { return localStorage.getItem(key) } catch { return tokenMemory.get(key) ?? null }
}
const writeTokenHint = (key: string, value: string): void => {
  if (isSiteAgentFrame() || tokenMemory.has(key)) { tokenMemory.set(key, value); return }
  try {
    localStorage.setItem(key, value)
    if (localStorage.getItem(key) !== value) tokenMemory.set(key, value)
  } catch {
    // A blocked iframe keeps its current sign-in only in this document's memory.
    tokenMemory.set(key, value)
  }
}

export type StoredTokenMode = 'imported' | 'renewable'

export const loadStoredToken = (): string | null => readTokenHint(TOKEN_KEY)

export const loadStoredTokenMode = (): StoredTokenMode => {
  const token = loadStoredToken()
  const storedMode = readTokenHint(TOKEN_MODE_KEY)
  if (!storedMode) return 'renewable'

  try {
    const parsed = JSON.parse(storedMode) as { mode?: unknown; token?: unknown }
    if (
      parsed.token === token
      && (parsed.mode === 'imported' || parsed.mode === 'renewable')
    ) {
      return parsed.mode
    }
  } catch {
    // A partial or unknown marker must never upgrade a bearer to renewable.
  }
  return 'imported'
}

export const storeToken = (
  token: string,
  mode: StoredTokenMode = 'renewable',
  accountSlot?: string | null,
): void => {
  // Write token-bound markers before TOKEN_KEY. TOKEN_KEY is the cross-tab
  // storage-event signal, so peer tabs reading localStorage on that event must
  // already see the matching mode and account slot. If the final write is
  // interrupted, the old bearer no longer matches and therefore reloads in
  // fail-closed imported mode; a legacy token with no marker remains renewable
  // for upgrades.
  writeTokenHint(TOKEN_MODE_KEY, JSON.stringify({ mode, token }))
  if (accountSlot !== undefined) storeAccountSlot(token, accountSlot)
  writeTokenHint(TOKEN_KEY, token)
}

export const clearStoredToken = (accountSlot?: string | null): void => {
  // Persist the ended sign-in's slot before removing TOKEN_KEY so peer tabs
  // notified via `storage` already see the slot bound to "no token".
  if (accountSlot !== undefined) storeAccountSlot(null, accountSlot)
  for (const key of [TOKEN_KEY, TOKEN_MODE_KEY]) {
    // A denied or silently ignored removal must not revive a stale stored bearer.
    tokenMemory.set(key, null)
    if (isSiteAgentFrame()) continue
    try {
      localStorage.removeItem(key)
      if (localStorage.getItem(key) === null) tokenMemory.delete(key)
    } catch { /* The document's in-memory sign-in has already ended. */ }
  }
  // What was read with that bearer goes with it: a later startup must never
  // paint a session, or open an address, from a sign-in that has ended.
  removeStoredJson(SESSION_SNAPSHOT_KEY)
  removeStoredJson(TENANT_TEAM_ANSWERS_KEY)
}

/**
 * One JSON value under one localStorage key. Every read and write is wrapped:
 * localStorage throws (or silently stores nothing) in a private window, and a
 * page that cannot persist a preference must still render.
 */
export const getStoredJson = (key: string): unknown => {
  if (isSiteAgentFrame()) return framePreferences.get(key) ?? null
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as unknown) : null
  } catch {
    return null
  }
}

export const setStoredJson = (key: string, value: unknown): void => {
  if (isSiteAgentFrame()) { framePreferences.set(key, value); return }
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // A full or blocked store loses the preference, never the page.
  }
}

export const removeStoredJson = (key: string): void => {
  if (isSiteAgentFrame()) { framePreferences.delete(key); return }
  try {
    localStorage.removeItem(key)
  } catch {
    // Blocked storage held nothing this document could read back either.
  }
}

/**
 * Which refresh-cookie slot the stored bearer's sign-in lives in
 * (lib/account-slots.ts). Bound to the token it was written beside, like the
 * mode marker, so another tab's later token never reloads against this tab's
 * slot. A signed-out tab keeps its slot bound to "no token": a reload then
 * retries that same sign-in — and fails — rather than quietly waking another
 * account through the original cookie. `null` is the original cookie.
 */
/**
 * Like `loadStoredAccountSlot`, but distinguishes an explicit slot record
 * bound to the current token (including `null` for the original cookie) from a
 * missing or stale record whose token does not match the current bearer.
 */
export const readStoredAccountSlot = (): { matched: boolean; slot: string | null } => {
  const stored = getStoredJson(ACCOUNT_SLOT_KEY)
  if (!stored || typeof stored !== 'object') return { matched: false, slot: null }
  const { slot, token } = stored as { slot?: unknown; token?: unknown }
  let current: string | null
  try {
    current = loadStoredToken()
  } catch {
    return { matched: false, slot: null }
  }
  if ((token ?? null) !== current) return { matched: false, slot: null }
  return {
    matched: true,
    slot: AccountSlotSchema.safeParse(slot).success ? slot as string : null,
  }
}

export const loadStoredAccountSlot = (): string | null => readStoredAccountSlot().slot

export const storeAccountSlot = (token: string | null, slot: string | null): void => {
  setStoredJson(ACCOUNT_SLOT_KEY, { slot, token })
}

export const getCookie = (name: string): string | null => {
  const match = document.cookie.match(
    new RegExp(`(?:^|; )${COOKIE_PREFIX}${name}=([^;]*)`)
  )
  const value = match?.[1]
  return value ? decodeURIComponent(value) : null
}

export const setCookie = (name: string, value: string, days = 365): void => {
  const expires = new Date(Date.now() + days * 864e5).toUTCString()
  document.cookie = `${COOKIE_PREFIX}${name}=${encodeURIComponent(value)}; expires=${expires}; path=/`
}

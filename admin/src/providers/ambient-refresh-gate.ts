import { isSiteAgentFrame } from '../lib/site-agent-frame-session'
// The terminal ambient-refresh fence persisted beside the browser token
// store (`../lib/storage`). A logout or foreign-session terminal event clears
// local state, but when its server-side DELETE fails or is swallowed the
// refresh cookie family stays live. An in-memory ref would die with the
// provider: remounting the web page, Tauri shell, or mobile WebView creates a
// fresh provider whose startup restore could then consume that cookie and
// resurrect a terminated session. Persisting the marker in localStorage makes
// the fence survive the remount, so every ambient startup/proactive/public
// refresh and reconcile path stays blocked until an explicit session
// creation succeeds. A mount that finds the marker therefore starts signed
// out rather than waiting on a restore that will not run (session-startup.ts).

const AMBIENT_REFRESH_BLOCKED_KEY = 'nessie.admin.ambient-refresh-blocked'
const BLOCKED_VALUE = '1'
let frameBlocked = true

const readLocalStorage = (): Storage | null => {
  if (isSiteAgentFrame()) return null
  try {
    return globalThis.localStorage ?? null
  } catch {
    // SecurityError when storage is denied (e.g. a disabled-storage webview):
    // fall back to the in-memory-only gate rather than crashing the provider.
    return null
  }
}

export const isAmbientRefreshBlocked = (): boolean => {
  if (isSiteAgentFrame()) return frameBlocked
  try {
    return readLocalStorage()?.getItem(AMBIENT_REFRESH_BLOCKED_KEY) === BLOCKED_VALUE
  } catch {
    return false
  }
}

// Synchronous by design: the coordinator's onTerminalStart hook calls this
// at the exact moment a logout or foreign fence begins — before any awaited
// DELETE/revocation — so a remount mid-finalization already reads the fence.
export const blockAmbientRefresh = (): void => {
  if (isSiteAgentFrame()) { frameBlocked = true; return }
  try {
    readLocalStorage()?.setItem(AMBIENT_REFRESH_BLOCKED_KEY, BLOCKED_VALUE)
  } catch {
    // The in-memory host gate remains authoritative for this mount.
  }
}

// Called only after a successfully APPLIED explicit sign-in — login, added
// account, bootstrap, dev login, one-off login code, switch to another
// signed-in account, all through `applyExplicitSignIn` — or a validated
// explicit team recovery. clearSession and an ordinary unauthenticated
// refresh deliberately never call it: they are terminal aftermath, not proof
// of a new explicit session.
export const unblockAmbientRefresh = (): void => {
  if (isSiteAgentFrame()) { frameBlocked = false; return }
  try {
    readLocalStorage()?.removeItem(AMBIENT_REFRESH_BLOCKED_KEY)
  } catch {
    // Explicit login still reopens the in-memory host gate.
  }
}

import {
  beginExternalAuth as coreBeginExternalAuth,
  claimPendingExternalAuth as coreClaimPendingExternalAuth,
  clearPendingExternalAuth as coreClearPendingExternalAuth,
  clearPendingExternalAuthMatching as coreClearPendingExternalAuthMatching,
  createCompletedExternalAuthCallbackCache,
  createMemoryPkceStorage,
  readPendingExternalAuth as coreReadPendingExternalAuth,
  type PendingExternalAuth,
  type BeginExternalAuthResult,
  type PendingExternalAuthClaim,
  type PendingExternalAuthTarget,
  type PkceStorage,
} from '@nessie/client-core'
import type { SignInTheme } from './theme-storage'
import { getBaseUrl } from './api-client'

// Web binds the framework-neutral PKCE helpers to browser sessionStorage and
// the Vite-resolved API base URL. React Native would inject its own storage.
// `typeof window` keeps the module importable from Node tests, which fall
// back to a process-lifetime store.
const storage: PkceStorage = (() => {
  try {
    if (typeof window === 'undefined') return createMemoryPkceStorage()
    const browser = window.sessionStorage
    return { getItem: (key) => browser.getItem(key), removeItem: (key) => browser.removeItem(key),
      setItem: (key, value) => {
        browser.setItem(key, value)
        // A top-level OAuth redirect must not begin with a silently lost verifier.
        if (browser.getItem(key) !== value) throw new Error('Sign-in state could not be stored.')
      } }
  }
  catch { return createMemoryPkceStorage() }
})()

export const completedExternalAuthCallbackCache =
  createCompletedExternalAuthCallbackCache(storage)

export const beginExternalAuth = (input: {
  addAccount?: boolean
  origin?: string
  providerId: string
  replacePendingState?: string
  redirectUri: string
  returnPath?: string
  targetTeam?: PendingExternalAuthTarget
  organizationId?: string
  teamHint?: string
  ssoIntent?: string
  theme: SignInTheme
}): Promise<BeginExternalAuthResult> => {
  const origin = input.origin
    ?? (typeof window === 'undefined' ? undefined : window.location.origin)
  return coreBeginExternalAuth({
    ...(input.addAccount ? { addAccount: true } : {}),
    baseUrl: getBaseUrl(),
    origin,
    providerId: input.providerId,
    ...(input.replacePendingState ? { replacePendingState: input.replacePendingState } : {}),
    redirectUri: input.redirectUri,
    ...(input.returnPath ? { returnPath: input.returnPath } : {}),
    storage,
    ...(input.targetTeam ? { targetTeam: input.targetTeam } : {}),
    ...(input.teamHint ? { teamHint: input.teamHint } : {}),
    ...(input.organizationId ? { organizationId: input.organizationId } : {}),
    ...(input.ssoIntent ? { ssoIntent: input.ssoIntent } : {}),
    theme: input.theme,
  })
}

export const clearPendingExternalAuth = (): void => coreClearPendingExternalAuth(storage)

export const clearPendingExternalAuthMatching = (state: string): boolean =>
  coreClearPendingExternalAuthMatching(storage, state)

export const claimPendingExternalAuth = (state: string | null): PendingExternalAuthClaim =>
  coreClaimPendingExternalAuth(storage, state)

export const readPendingExternalAuth = (): PendingExternalAuth | null =>
  coreReadPendingExternalAuth(storage)

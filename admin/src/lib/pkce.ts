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

type TeamAuthorizationIntent = { providerId: string; targetTeam?: PendingExternalAuthTarget }
type TeamAuthorizationRetry = { providerId: string; targetTeam: PendingExternalAuthTarget }
const TEAM_RETRY_KEY = 'nessie.team-authorization-retry'
let retryMemory: TeamAuthorizationRetry | null | undefined

const readTeamAuthorizationRetry = (): TeamAuthorizationRetry | null => {
  if (retryMemory !== undefined) return retryMemory
  try {
    const raw = storage.getItem(TEAM_RETRY_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<TeamAuthorizationRetry> | null
    return value && typeof value.providerId === 'string' && typeof value.targetTeam?.organizationId === 'string'
      && typeof value.targetTeam.teamId === 'string' ? value as TeamAuthorizationRetry : null
  } catch { return null }
}

export const matchesRetry = (intent: TeamAuthorizationIntent): boolean => {
  const retry = readTeamAuthorizationRetry()
  return Boolean(retry && intent.targetTeam && retry.providerId === intent.providerId
    && retry.targetTeam.organizationId === intent.targetTeam.organizationId
    && retry.targetTeam.teamId === intent.targetTeam.teamId)
}

/** A refused/cancelled target must not silently reopen the same provider account. */
export const rememberTeamAuthorizationRetry = (intent: TeamAuthorizationIntent): void => {
  if (!intent.targetTeam) return
  retryMemory = { providerId: intent.providerId, targetTeam: { ...intent.targetTeam } }
  try { storage.setItem(TEAM_RETRY_KEY, JSON.stringify(retryMemory)) } catch { /* Keep this document's choice. */ }
}

export const clearTeamAuthorizationRetry = (intent: TeamAuthorizationIntent): void => {
  if (!matchesRetry(intent)) return
  retryMemory = null
  try { storage.removeItem(TEAM_RETRY_KEY) } catch { /* Selection remains safe if a stale marker survives. */ }
}

export const beginExternalAuth = (input: {
  addAccount?: boolean
  origin?: string
  providerId: string
  replacePendingState?: string
  redirectUri: string
  returnPath?: string
  successPath?: string
  targetTeam?: PendingExternalAuthTarget
  sourceUserId?: string
  organizationId?: string
  teamHint?: string
  ssoIntent?: string
  theme: SignInTheme
}): Promise<BeginExternalAuthResult> => {
  if (input.targetTeam && (!input.sourceUserId || input.providerId !== 'uoa')) {
    throw new Error('A targeted reauthorization requires its source UOA account reference.')
  }
  const origin = input.origin
    ?? (typeof window === 'undefined' ? undefined : window.location.origin)
  return coreBeginExternalAuth({
    ...(input.addAccount ? { addAccount: true } : {}),
    ...(matchesRetry(input) ? { selectAccount: true } : {}),
    baseUrl: getBaseUrl(),
    origin,
    providerId: input.providerId,
    ...(input.replacePendingState ? { replacePendingState: input.replacePendingState } : {}),
    redirectUri: input.redirectUri,
    ...(input.returnPath ? { returnPath: input.returnPath } : {}),
    storage,
    ...(input.successPath ? { successPath: input.successPath } : {}),
    ...(input.targetTeam ? { targetTeam: input.targetTeam } : {}),
    ...(input.sourceUserId !== undefined ? { sourceUserId: input.sourceUserId } : {}),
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

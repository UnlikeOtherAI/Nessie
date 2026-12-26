import {
  adoptPendingExternalAuth,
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
import { clearPortableSignIn, readPortableSignIn, writePortableSignIn, type PortableSignIn } from './portable-sign-in'
import { isLanguage } from '../i18n/languages'
import { clearPendingLanguage, readPendingLanguage, writePendingLanguage } from '../i18n/locale-cookie'
import { forgetTenantReturn, parseTenantReturn, readTenantReturn, rememberTenantReturn } from './tenant-return'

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

/**
 * A sign-in that may finish on another address of this deployment keeps a
 * copy of its pending record where that address can read it
 * (lib/portable-sign-in.ts). Without the copy the launch is refused before
 * the browser leaves, rather than ending on an address that cannot finish it.
 */
export type PortableSignInRequest = Pick<PortableSignIn, 'cookieDomain' | 'locale' | 'returnUrl'>

export const beginExternalAuth = async (input: {
  addAccount?: boolean
  origin?: string
  portable?: PortableSignInRequest
  providerId: string
  replacePendingState?: string
  redirectUri: string
  returnPath?: string
  /** Ask the provider for its account chooser without adding beside a current account. */
  selectAccount?: boolean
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
  const launched = await coreBeginExternalAuth({
    ...(input.addAccount ? { addAccount: true } : {}),
    ...(input.selectAccount || matchesRetry(input) ? { selectAccount: true } : {}),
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
  if (input.portable) {
    const pending = coreReadPendingExternalAuth(storage)
    const kept = pending?.state === launched.state && writePortableSignIn({
      codeVerifier: pending.codeVerifier, providerId: pending.providerId, state: pending.state,
      ...(pending.organizationId ? { organizationId: pending.organizationId } : {}),
      ...(pending.theme ? { theme: pending.theme } : {}),
      ...input.portable,
    })
    if (!kept) {
      coreClearPendingExternalAuthMatching(storage, launched.state)
      throw new Error('Sign-in state could not be stored.')
    }
    // The copy now carries what this address had staged for the sign-in. The
    // address the code arrives on takes it; left here it would be applied
    // again by a later, unrelated sign-in.
    if (input.portable.locale) clearPendingLanguage()
    if (input.portable.returnUrl) forgetTenantReturn()
  }
  return launched
}

/**
 * Take back the portable copy a `state` names, for this address: the copy is
 * removed, and the language and return address its launch handed to it are
 * staged here again. Used when the code came back to this address, and when a
 * launch is abandoned before the browser leaves.
 */
const reclaimPortableSignIn = (state: string | null): PortableSignIn | null => {
  const record = readPortableSignIn(state)
  if (!record) return null
  clearPortableSignIn(record)
  if (isLanguage(record.locale) && !readPendingLanguage()) writePendingLanguage(record.locale)
  // A sign-in begun on a tenant's own address asked to come back to it. Taken
  // back there, that is where the person already is, and nothing to return to.
  if (record.returnUrl && !readTenantReturn() && parseTenantReturn(record.returnUrl, window.location.origin)) {
    rememberTenantReturn(record.returnUrl)
  }
  return record
}

/**
 * A sign-in that asked to finish on a team's address and came back to the
 * shared entry instead (it resolved no team, or was cancelled) completes here
 * as any other does. A launch made in another tab left no pending record in
 * this one, so the copy becomes it. Called before the callback is completed,
 * so that completion reads the return and language this restores.
 */
export const settlePortableSignIn = (state: string | null): void => {
  const record = reclaimPortableSignIn(state)
  if (!record) return
  adoptPendingExternalAuth(storage, {
    codeVerifier: record.codeVerifier, providerId: record.providerId, state: record.state,
    ...(record.organizationId ? { organizationId: record.organizationId } : {}),
    ...(record.theme ? { theme: record.theme } : {}),
  })
}

export const clearPendingExternalAuth = (): void => {
  const state = coreReadPendingExternalAuth(storage)?.state
  if (state) reclaimPortableSignIn(state)
  coreClearPendingExternalAuth(storage)
}

export const clearPendingExternalAuthMatching = (state: string): boolean => {
  reclaimPortableSignIn(state)
  return coreClearPendingExternalAuthMatching(storage, state)
}

export const claimPendingExternalAuth = (
  state: string | null,
  options?: { allowMissingState?: boolean },
): PendingExternalAuthClaim =>
  coreClaimPendingExternalAuth(storage, state, options)

export const readPendingExternalAuth = (): PendingExternalAuth | null =>
  coreReadPendingExternalAuth(storage)

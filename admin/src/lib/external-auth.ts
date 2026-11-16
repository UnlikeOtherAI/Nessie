import { createExternalAuthAttempt, ExternalAuthLaunchError, type ExternalAuthAttempt } from './external-auth-diagnostics'
import { resolveTenantSignInOrganization } from './tenant-sign-in-organization'
import { appDocumentPath, appRoutePath, sharedBrowserOrigin, teamAddressPath } from './team-path'
import { createApiClient } from './api-client'
import { loadStoredToken } from './storage'
import { prepareTenantDocumentNavigation } from './tenant-session-handoff'
import { TEAM_REAUTHORIZATION_INTENT } from './tenant-return'
import type { PendingExternalAuthTarget } from '@nessie/client-core'
import type { SignInTheme } from './theme-storage'
import { isDesktopApp } from './desktop'
import { isReactNativeWebView } from './native-shell'
import {
  beginExternalAuth,
  clearPendingExternalAuthMatching,
  readPendingExternalAuth,
} from './pkce'

// Embedded webviews (Tauri desktop + React Native mobile) cannot run Google
// OAuth inline — Google blocks embedded user-agents. They round-trip through the
// OS browser and return via this deep link; the web SPA returns to /login.
export const DESKTOP_REDIRECT_URI = 'nessie://auth/callback'

type RnWebViewWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void }
}

export const externalAuthRedirectUri = (): string =>
  isDesktopApp() || isReactNativeWebView()
    ? DESKTOP_REDIRECT_URI
    : `${window.location.origin}/login`

export type ExternalSignInOptions = {
  attempt?: ExternalAuthAttempt
  // An invitation's organisation scopes the chooser; it grants no membership.
  organizationId?: string
  // Sign another account in beside the current one; the provider shows its
  // account chooser instead of reusing the account it is signed into.
  addAccount?: boolean
  // App route to land on after the exchange completes (defaults to /channels).
  returnPath?: string
  /**
   * Where a *completed* flow lands, when the ordinary destination is not the
   * right one. A team switch normally arrives at the home every team has;
   * provisioning passes the billing-region prompt instead, because the
   * organisation it just founded has no region yet.
   */
  successPath?: string
  // Exact external team a reauthorization flow must land on.
  targetTeam?: PendingExternalAuthTarget
  sourceUserId?: string
  // Async navigation must still belong to the account and destination that launched it.
  isCurrent?: () => boolean
  teamHint?: string
  ssoIntent?: string
}

const openAuthorizeUrl = async (authorizeUrl: string, state: string | undefined): Promise<void> => {
  if (isDesktopApp()) {
    const { openUrl } = await import('@tauri-apps/plugin-opener')
    await openUrl(authorizeUrl)
    return
  }

  const mobileWebView = (window as RnWebViewWindow).ReactNativeWebView
  if (mobileWebView) {
    // Hand the authorize URL to the native shell; it opens the OS browser
    // (ASWebAuthenticationSession) and posts the callback URL back to the SPA.
    mobileWebView.postMessage(JSON.stringify({
      type: 'nessie:external-auth',
      url: authorizeUrl,
      ...(state ? { state } : {}),
    }))
    return
  }

  window.location.assign(authorizeUrl)
}

/**
 * Kick off an SSO authorize flow for a provider from whichever surface we are on
 * (OS browser on desktop/mobile, full-page redirect on web). Shared by the login
 * screen, the in-app "add a team" action, and team-switch
 * reauthorization so every entry point starts SSO identically.
 */
export const startExternalSignIn = async (
  providerId: string,
  theme: SignInTheme,
  options: ExternalSignInOptions = {},
): Promise<void> => {
  const attempt = options.attempt ?? createExternalAuthAttempt()
  try {
    if (options.targetTeam && !options.sourceUserId) {
      throw new ExternalAuthLaunchError('provider-launch', 'session-required')
    }
    const isCurrent = options.isCurrent ?? (() => true)
    if (!isCurrent()) return
    const shared = sharedBrowserOrigin()
    if (!isDesktopApp() && !isReactNativeWebView() && shared && shared !== window.location.origin) {
      const route = options.returnPath ?? appRoutePath(`${window.location.pathname}${window.location.search}`)
      let returnUrl = new URL(appDocumentPath(route.startsWith('/login') ? '/channels' : route), window.location.origin)
      if (options.targetTeam) {
        if (!loadStoredToken()) throw new ExternalAuthLaunchError('handoff', 'session-required')
        attempt.stage('address')
        const { url } = await createApiClient(loadStoredToken()).get<{ url: string | null }>(
          `/api/hosts/address?teamId=${encodeURIComponent(options.targetTeam.teamId)}&shape=path`,
        )
        if (!url) throw new ExternalAuthLaunchError('address', 'target-unavailable')
        if (!isCurrent()) return
        const team = new URL(url)
        returnUrl = new URL(teamAddressPath(team, '/channels'), team.origin)
      }
      const entry = new URL('/login', shared)
      // A newly added account chooses its own team; it must not be sent back
      // into the previous account's team after authorization.
      if (!options.addAccount) entry.searchParams.set('return', returnUrl.href)
      if (options.addAccount) entry.searchParams.set('intent', 'add-account')
      else if (options.targetTeam) entry.searchParams.set('intent', TEAM_REAUTHORIZATION_INTENT)
      if (options.ssoIntent) entry.searchParams.set('sso_intent', options.ssoIntent)
      attempt.stage('handoff')
      const sourceToken = loadStoredToken()
      // The source can disappear while the address lookup is in flight.
      // A targeted recovery must never become an unbound canonical sign-in.
      if (options.targetTeam && !sourceToken) throw new ExternalAuthLaunchError('handoff', 'session-required')
      const destination = sourceToken
        ? await prepareTenantDocumentNavigation(entry.href, sourceToken) : entry.href
      attempt.stage('provider-launch')
      if (isCurrent()) window.location.assign(destination)
      return
    }
    if (options.ssoIntent && (isDesktopApp() || isReactNativeWebView())) {
      throw new Error('Organisation sign-in links currently require a web browser.')
    }
    attempt.stage('provider-launch')
    const redirectUri = externalAuthRedirectUri()
    const organizationId = providerId === 'uoa' && !options.ssoIntent
      ? options.targetTeam?.organizationId
        ?? options.organizationId
        ?? (!isDesktopApp() && !isReactNativeWebView() ? await resolveTenantSignInOrganization() : undefined)
      : undefined
    // A fresh press is an explicit request to restart. Retire only the state we
    // just observed, so an unrelated concurrent launcher cannot be erased. This
    // makes a browser or desktop app that lost its callback recoverable without
    // weakening the PKCE single-flight rule.
    const replacePendingState = readPendingExternalAuth()?.state
    if (!isCurrent()) return
    const { authorizeUrl, state: launchedState } = await beginExternalAuth({
      ...(options.addAccount ? { addAccount: true } : {}),
      providerId,
      ...(organizationId ? { organizationId } : {}),
      ...(replacePendingState ? { replacePendingState } : {}),
      redirectUri,
      ...(options.returnPath ? { returnPath: options.returnPath } : {}),
      ...(options.successPath ? { successPath: options.successPath } : {}),
      ...(options.targetTeam ? { targetTeam: options.targetTeam } : {}),
      ...(options.sourceUserId ? { sourceUserId: options.sourceUserId } : {}),
      ...(options.teamHint ? { teamHint: options.teamHint } : {}),
      ...(options.ssoIntent ? { ssoIntent: options.ssoIntent } : {}),
      theme,
    })
    try {
      if (!isCurrent()) {
        if (launchedState) clearPendingExternalAuthMatching(launchedState)
        return
      }
      await openAuthorizeUrl(authorizeUrl, launchedState)
    } catch (error) {
      if (launchedState) clearPendingExternalAuthMatching(launchedState)
      throw error
    }
  } catch (error) {
    const failure = attempt.fail(error)
    throw options.targetTeam ? failure : error
  }
}

/**
 * Team-switch reauthorization: SSO pre-hinted at the exact team the
 * switch targeted. The captured route is kept for the *unhappy* path only — a
 * cancelled or failed flow keeps the current screen; server authority may
 * already have ended the source session. The person stays where they
 * were. A completed switch lands on `/channels`, because the old team's
 * routes do not resolve in the new one.
 */
export const startAddAccount = async (input: {
  providerId: string
  theme: SignInTheme
}): Promise<void> =>
  // As with a team switch, the captured route is for the unhappy path only: a
  // cancelled or failed sign-in changed nothing, so the person stays where they
  // were, while an added account opens at its own home (`/channels`).
  startExternalSignIn(input.providerId, input.theme, {
    addAccount: true,
    returnPath: appRoutePath(window.location.pathname + window.location.search),
  })

export const startTeamSwitchReauthorization = async (input: {
  attempt?: ExternalAuthAttempt
  providerId: string
  sourceUserId: string
  isCurrent?: () => boolean
  /** Where a completed switch lands, when `/channels` is not the right arrival. */
  successPath?: string
  targetTeam: PendingExternalAuthTarget
  theme: SignInTheme
}): Promise<void> =>
  startExternalSignIn(input.providerId, input.theme, {
    returnPath: appRoutePath(window.location.pathname + window.location.search),
    ...(input.successPath ? { successPath: input.successPath } : {}),
    attempt: input.attempt,
    targetTeam: input.targetTeam,
    sourceUserId: input.sourceUserId,
    isCurrent: input.isCurrent,
    teamHint: input.targetTeam.teamId,
  })

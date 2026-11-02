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
  teamHint?: string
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
  const redirectUri = externalAuthRedirectUri()
  // A fresh press is an explicit request to restart. Retire only the state we
  // just observed, so an unrelated concurrent launcher cannot be erased. This
  // makes a browser or desktop app that lost its callback recoverable without
  // weakening the PKCE single-flight rule.
  const replacePendingState = readPendingExternalAuth()?.state
  const { authorizeUrl, state: launchedState } = await beginExternalAuth({
    ...(options.addAccount ? { addAccount: true } : {}),
    providerId,
    ...(replacePendingState ? { replacePendingState } : {}),
    redirectUri,
    ...(options.returnPath ? { returnPath: options.returnPath } : {}),
    ...(options.successPath ? { successPath: options.successPath } : {}),
    ...(options.targetTeam ? { targetTeam: options.targetTeam } : {}),
    ...(options.teamHint ? { teamHint: options.teamHint } : {}),
    theme,
  })
  try {
    await openAuthorizeUrl(authorizeUrl, launchedState)
  } catch (error) {
    if (launchedState) clearPendingExternalAuthMatching(launchedState)
    throw error
  }
}

/**
 * Team-switch reauthorization: SSO pre-hinted at the exact team the
 * switch targeted. The captured route is kept for the *unhappy* path only — a
 * cancelled or failed flow changed nothing, so the person stays where they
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
    returnPath: window.location.pathname + window.location.search,
  })

export const startTeamSwitchReauthorization = async (input: {
  providerId: string
  /** Where a completed switch lands, when `/channels` is not the right arrival. */
  successPath?: string
  targetTeam: PendingExternalAuthTarget
  theme: SignInTheme
}): Promise<void> =>
  startExternalSignIn(input.providerId, input.theme, {
    returnPath: window.location.pathname + window.location.search,
    ...(input.successPath ? { successPath: input.successPath } : {}),
    targetTeam: input.targetTeam,
    teamHint: input.targetTeam.teamId,
  })

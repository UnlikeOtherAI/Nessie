import { createExternalAuthAttempt, ExternalAuthLaunchError, type ExternalAuthAttempt } from './external-auth-diagnostics'
import { resolveTenantSignInOrganization } from './tenant-sign-in-organization'
import { appDocumentPath, appRoutePath, currentAppFolder, sharedBrowserOrigin, teamAddressPath } from './team-path'
import { createApiClient } from './api-client'
import { loadStoredToken } from './storage'
import { prepareTenantDocumentNavigation } from './tenant-session-handoff'
import { parseAbsoluteUrl } from './tenant-navigation'
import { TEAM_REAUTHORIZATION_INTENT } from './tenant-return'
import type { PendingExternalAuthTarget } from '@nessie/client-core'
import type { SignInTheme } from './theme-storage'
import { isDesktopApp } from './desktop'
import { nativeAuthRedirectUri } from './external-auth-callback'
import { isReactNativeWebView } from './native-shell'
import {
  beginExternalAuth,
  clearPendingExternalAuthMatching,
  readPendingExternalAuth,
  type PortableSignInRequest,
} from './pkce'
import { browserHandoffTarget } from './browser-handoff'
import { fitsPortableSignIn } from './portable-sign-in'
import { readPendingLanguage } from '../i18n/locale-cookie'

// Embedded webviews (Tauri desktop + React Native mobile) cannot run Google
// OAuth inline — Google blocks embedded user-agents. They round-trip through the
// OS browser and return via the app's own deep link (`nativeAuthRedirectUri`);
// the web SPA returns to /login.

type RnWebViewWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void }
}

// Under the app's folder when it has one: the family address's sign-in is
// `/app/login`, a registered redirect of its own.
export const externalAuthRedirectUri = (): string =>
  isDesktopApp() || isReactNativeWebView()
    ? nativeAuthRedirectUri()
    : `${window.location.origin}${currentAppFolder()}/login`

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
  /**
   * The provider's offer to finish this sign-in on the team's own address
   * (`AuthProviderDescriptor.teamSignIn`). Taken only by an ordinary browser
   * sign-in; see `teamArrivalOf`.
   */
  teamSignIn?: { redirectUri: string; cookieDomain: string }
  /**
   * A signed-out person pressing Sign in on an organisation's or a team's own
   * address: the organisation that address belongs to, and the team its path
   * names when it names one. With the provider's `teamSignIn` offer the
   * sign-in leaves for the provider from that address and comes back to it,
   * with no stop on the shared entry in between. `chooseAccount` asks the
   * provider for its account chooser: the browser already holds an account,
   * and this press is for another.
   */
  tenantEntry?: { organizationId: string; teamHint?: string; chooseAccount?: boolean }
}

/**
 * Whether this sign-in may finish on the team's own address
 * (docs/standards/team-hosts.md, "Sign-in finishes on the team's address").
 * Only an ordinary browser sign-in: one that adds no account, reauthorizes no
 * team, carries no invitation or organisation link and names no screen of
 * this origin to come back to. Each of those completes on the address that
 * began it, as before. It begins on the shared entry, or on a tenant's own
 * address (`tenantEntry`) whose shared entry is the one the offer registered.
 */
const teamArrivalOf = (options: ExternalSignInOptions): ExternalSignInOptions['teamSignIn'] | null => {
  const offer = options.teamSignIn
  if (!offer || isDesktopApp() || isReactNativeWebView() || options.addAccount || options.targetTeam
    || options.ssoIntent || options.returnPath || options.teamHint || options.organizationId) return null
  const redirect = parseAbsoluteUrl(offer.redirectUri)
  if (!redirect) return null
  const entry = redirect.origin
  return entry === window.location.origin || (options.tenantEntry && entry === sharedBrowserOrigin()) ? offer : null
}

/**
 * What the address a code arrives on needs, beside the pending record itself.
 * `asked` is the address a tenant's own Sign in was pressed on; it is carried
 * only when the copy can hold it, and the team's landing opens otherwise.
 */
const portableSignInOf = (cookieDomain: string, asked?: string): PortableSignInRequest => {
  const locale = readPendingLanguage()
  const returnUrl = asked === undefined ? browserHandoffTarget() : fitsPortableSignIn(asked) ? asked : null
  return { cookieDomain, ...(locale ? { locale } : {}), ...(returnUrl ? { returnUrl } : {}) }
}

const openAuthorizeUrl = async (
  authorizeUrl: string,
  state: string | undefined,
  redirectUri: string,
): Promise<void> => {
  if (isDesktopApp()) {
    const { openUrl } = await import('@tauri-apps/plugin-opener')
    await openUrl(authorizeUrl)
    return
  }

  const mobileWebView = (window as RnWebViewWindow).ReactNativeWebView
  if (mobileWebView) {
    // Hand the authorize URL to the native shell; it opens the OS browser
    // (ASWebAuthenticationSession) and posts the callback URL back to the SPA.
    // `callbackUrl` is the return this sign-in asked for, which the system
    // browser must wait for; a shell older than per-app sign-in ignores it.
    mobileWebView.postMessage(JSON.stringify({
      type: 'nessie:external-auth',
      url: authorizeUrl,
      callbackUrl: redirectUri,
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
    const teamArrival = teamArrivalOf(options)
    // A tenant's own Sign in with the provider's offer leaves from here.
    const tenantEntry = teamArrival ? options.tenantEntry : undefined
    if (!tenantEntry && !isDesktopApp() && !isReactNativeWebView() && shared && shared !== window.location.origin) {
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
    const redirectUri = teamArrival?.redirectUri ?? externalAuthRedirectUri()
    const organizationId = providerId === 'uoa' && !options.ssoIntent
      ? options.targetTeam?.organizationId
        ?? options.organizationId
        ?? tenantEntry?.organizationId
        ?? (!isDesktopApp() && !isReactNativeWebView() ? await resolveTenantSignInOrganization() : undefined)
      : undefined
    const teamHint = options.teamHint ?? tenantEntry?.teamHint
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
      ...(tenantEntry?.chooseAccount ? { selectAccount: true } : {}),
      ...(teamArrival ? { portable: portableSignInOf(teamArrival.cookieDomain,
        tenantEntry ? window.location.href : undefined) } : {}),
      ...(options.returnPath ? { returnPath: options.returnPath } : {}),
      ...(options.successPath ? { successPath: options.successPath } : {}),
      ...(options.targetTeam ? { targetTeam: options.targetTeam } : {}),
      ...(options.sourceUserId ? { sourceUserId: options.sourceUserId } : {}),
      ...(teamHint ? { teamHint } : {}),
      ...(options.ssoIntent ? { ssoIntent: options.ssoIntent } : {}),
      theme,
    })
    try {
      if (!isCurrent()) {
        if (launchedState) clearPendingExternalAuthMatching(launchedState)
        return
      }
      await openAuthorizeUrl(authorizeUrl, launchedState, redirectUri)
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

import { AuthExchangeRejectedError } from './auth-exchange-error.js'
import crypto from 'node:crypto'

import {
  NESSIE_UOA_ORG_CAPABILITIES,
  NESSIE_UOA_ROLE_GRANTS,
} from './uoa-organization-administration.js'

import { loadUoaSettings, type UoaSettings } from '@nessie/team-admin'

import { UOA_GUEST_ROLE, type TeamInterface } from '@nessie/schemas'

import type { SsoTheme } from '../contracts/auth.js'
import { readTeamHostBaseDomain } from '../lib/team-host-base-domain.js'
import { familyNativeSignInRedirectUrl, familySignInRedirectUrl } from '../lib/family-origin.js'
import { SIGN_IN_INTERFACE_PARAM, signInInterfaceOf, uoaUiTheme } from './uoa-sign-in-theme.js'

/** UOA's default roles plus its fixed `guest` role, which a domain opts into by naming it. */
const UOA_ROLE_VOCABULARY = ['owner', 'admin', 'member', UOA_GUEST_ROLE]

export { UOA_SIGN_IN_THEMES, signInInterfaceOf } from './uoa-sign-in-theme.js'

/**
 * UnlikeOtherAuthenticator (UOA) integration — the config-JWT auto-onboarding
 * flow documented at https://authentication.unlikeotherai.com/llm and `/api`.
 *
 * UOA is not standard OIDC (no `/.well-known/openid-configuration`). A relying
 * party authenticates by:
 *   1. Publishing a JWKS at `https://<domain>/.well-known/jwks.json`.
 *   2. Serving a `config_url` that returns an RS256-signed config JWT describing
 *      the integration (domain, redirect_urls, auth methods, theme).
 *   3. Sending the browser to `GET <base>/auth?config_url=…&redirect_url=…&
 *      code_challenge=…&code_challenge_method=S256`. UOA renders the login UI;
 *      on first contact with a new domain it raises an integration request that
 *      a UOA superuser approves, after which a one-time `client_secret` is
 *      claimed.
 *   4. Exchanging the returned `code` server-to-server at `POST <base>/auth/token`
 *      authenticated with `Bearer <client_hash>` where
 *      `client_hash = SHA256(domain + client_secret)`. The response carries an
 *      HS256 access token whose claims (`sub`, `email`, optional `org`, and
 *      optional `active`) identify the user and selected UOA team; per UOA's
 *      contract the RP does not verify it cryptographically (trust derives from
 *      the authenticated backend channel).
 */

// Settings resolution and the domain-hash bearer moved to
// `@nessie/team-admin` (`uoa-settings.ts`) so the worker's roster reads
// resolve the same environment; everything else about the login flow stays here.
export {
  clientHash,
  isUoaConfigured,
  loadUoaSettings,
  type UoaSettings,
} from '@nessie/team-admin'

export const DESKTOP_REDIRECT_URL = 'nessie://auth/callback'
export const TEAM_ENTRY_INTERFACE_PARAM = 'teamInterface'

/**
 * The config URL a sign-in hands UOA. A family sign-in (`signInInterfaceOf`
 * its redirect) asks for the family's look and no palette; any other carries
 * the person's palette. The authorize call and the code exchange both derive
 * it from the same redirect, so they name the same config.
 */
export const themedConfigUrl = (
  settings: UoaSettings,
  theme?: SsoTheme,
  organizationId?: string,
  signInInterface: TeamInterface = 'work',
  teamEntryInterface?: TeamInterface,
): string => {
  const configUrl = new URL(settings.configUrl)
  if (signInInterface === 'family') configUrl.searchParams.set(SIGN_IN_INTERFACE_PARAM, 'family')
  else if (theme) configUrl.searchParams.set('theme', theme)
  if (organizationId) configUrl.searchParams.set('organizationId', organizationId)
  if (teamEntryInterface) configUrl.searchParams.set(TEAM_ENTRY_INTERFACE_PARAM, teamEntryInterface)
  return configUrl.toString()
}

const base64UrlJson = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url')

/** The callback route every web sign-in lands on, under a team's path or the shared entry. */
const SIGN_IN_PATH = '/login'
// The same shape UOA holds its organisation and team labels to (`@unlikeotherai/slug`).
const ADDRESS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

export type UoaTeamSignIn = {
  /** The registered URL a browser asks for when it wants its code at the team's address. */
  redirectUrl: string
  /** UOA fills `{org}` and `{team}` with the labels of the team the sign-in resolved. */
  template: string
  baseDomain: string
}

/**
 * Sign-in that finishes on the team's own address (docs/standards/team-hosts.md,
 * "Sign-in finishes on the team's address"). Available when teams have
 * addresses and the registered web redirect sits on their base domain, because
 * UOA accepts a template only for a direct subdomain of a registered host.
 *
 * The browser asks for `redirectUrl`, a registered URL of its own so that a
 * client which cannot finish on a team address never receives a code there.
 * A sign-in that resolves no team, or an older UOA, answers on that URL
 * itself, which is the shared entry.
 */
export const uoaTeamSignIn = (
  settings: UoaSettings,
  baseDomain = readTeamHostBaseDomain(),
): UoaTeamSignIn | null => {
  if (!baseDomain || !URL.canParse(settings.redirectUrl)) return null
  const registered = new URL(settings.redirectUrl)
  if (registered.protocol !== 'https:' || registered.host !== baseDomain
    || registered.pathname !== SIGN_IN_PATH || registered.search || registered.hash) return null
  return {
    redirectUrl: `${registered.origin}${SIGN_IN_PATH}?arrive=team`,
    template: `https://{org}.${baseDomain}/{team}${SIGN_IN_PATH}`,
    baseDomain,
  }
}

/**
 * Whether an address is one UOA's template can produce: the sign-in route of
 * a team path on an organisation's address, in the exact form a browser
 * reports it. UOA binds the code to the address it delivered it to and
 * refuses any other at the exchange; this only keeps malformed input from
 * reaching it.
 */
export const isTeamSignInAddress = (settings: UoaSettings, redirectUri: string): boolean => {
  const teamSignIn = uoaTeamSignIn(settings)
  if (!teamSignIn || !URL.canParse(redirectUri)) return false
  const url = new URL(redirectUri)
  if (url.href !== redirectUri || url.protocol !== 'https:' || url.port || url.username || url.password
    || url.search || url.hash) return false
  const suffix = `.${teamSignIn.baseDomain}`
  const [, team, route, ...rest] = url.pathname.split('/')
  return url.hostname.endsWith(suffix) && ADDRESS_LABEL.test(url.hostname.slice(0, -suffix.length))
    && ADDRESS_LABEL.test(team ?? '') && `/${route}` === SIGN_IN_PATH && rest.length === 0
}

/**
 * The registered redirects. The family address (`NESSIE_FAMILY_ORIGIN`) has
 * a sign-in of its own at `/app/login`, because the answers the family
 * website collected wait in that origin's own storage until the person is
 * back (docs/standards/team-hosts.md, "A family has no address of its own").
 * The Nessie Family app returns to its own scheme, which only it owns.
 */
const allowedRedirectUrls = (settings: UoaSettings): string[] => {
  const teamSignIn = uoaTeamSignIn(settings)
  const familySignIn = familySignInRedirectUrl()
  const familyNative = familyNativeSignInRedirectUrl()
  return [settings.redirectUrl, DESKTOP_REDIRECT_URL, ...(teamSignIn ? [teamSignIn.redirectUrl] : []),
    ...(familySignIn ? [familySignIn] : []), ...(familyNative ? [familyNative] : [])]
}

/** A redirect that returns to an installed app instead of a browser page. */
const isNativeAppRedirectUrl = (redirectUri: string): boolean =>
  redirectUri === DESKTOP_REDIRECT_URL || redirectUri === familyNativeSignInRedirectUrl()

/** A sign-in may only ask for a registered redirect URL. */
export const nativeTeamEntryInterface = (redirectUri: string): TeamInterface | undefined =>
  isNativeAppRedirectUrl(redirectUri) ? signInInterfaceOf(redirectUri) : undefined

export const ensureAllowedRedirectUrl = (settings: UoaSettings, redirectUri: string): void => {
  if (!new Set(allowedRedirectUrls(settings)).has(redirectUri)) {
    throw new AuthExchangeRejectedError(`[uoa] redirect_url is not allowed: ${redirectUri}`)
  }
}

/** A code is exchanged with the address it arrived on: a registered URL or a team's own. */
export const ensureExchangeRedirectUrl = (settings: UoaSettings, redirectUri: string): void => {
  if (!isTeamSignInAddress(settings, redirectUri)) ensureAllowedRedirectUrl(settings, redirectUri)
}

/**
 * Build and sign the config JWT served at the `config_url`. `jwks_url` and
 * `contact_email` are always included so the first call against a new domain
 * triggers UOA auto-discovery / onboarding.
 */
export const buildConfigJwt = (
  settings: UoaSettings,
  theme?: SsoTheme,
  organizationId?: string,
  signInInterface: TeamInterface = 'work',
  teamEntryInterface?: TeamInterface,
): string => {
  const entryRedirect = teamEntryInterface === 'family' ? familyNativeSignInRedirectUrl()
    : teamEntryInterface === 'work' ? DESKTOP_REDIRECT_URL : null
  if (teamEntryInterface && !entryRedirect) throw new Error('[uoa] app sign-in is not configured')
  const header = base64UrlJson({ alg: 'RS256', kid: settings.kid, typ: 'JWT' })
  const teamSignIn = uoaTeamSignIn(settings)
  const payload = base64UrlJson({
    domain: settings.domain,
    redirect_urls: entryRedirect ? [entryRedirect] : allowedRedirectUrls(settings),
    enabled_auth_methods: ['email_password', 'google', 'apple', 'github', 'linkedin', 'facebook', 'x'],
    language_config: 'en',
    session: {
      remember_me_enabled: true,
      remember_me_default: true,
      short_refresh_token_ttl_hours: 7 * 24,
      long_refresh_token_ttl_days: 30,
    },
    ui_theme: uoaUiTheme(settings, theme, teamEntryInterface ?? signInInterface),
    org_features: {
      enabled: true,
      // First organisation for a user with none.
      allow_user_create_org: true,
      // Further teams inside an organisation the user already runs, offered
      // in the SSO team chooser to ACTIVE org owners/admins. Without this,
      // anyone who already belongs to a team sees no create option.
      allow_user_create_team: !teamEntryInterface,
      // Enable Nessie's `/org/*` roster and invitation surface. Interactive
      // membership writes still carry a short-lived signed subject assertion,
      // so UOA authorizes the actor's current capability for the exact target.
      // Nessie never supplies a spendable UOA access token.
      backend_org_management: true,
      // Nessie declares the one product-specific organisation capability in
      // the signed UOA config. UOA keeps role authority; Nessie resolves this
      // capability against its live role response (never a local role mirror).
      capabilities: NESSIE_UOA_ORG_CAPABILITIES,
      role_grants: NESSIE_UOA_ROLE_GRANTS,
      // Project guests (docs/plans/2026-12-17-project-guests): naming the
      // fixed `guest` role in both vocabularies lets an invitation admit an
      // outside person to one team, which Nessie narrows to chosen projects.
      org_roles: UOA_ROLE_VOCABULARY,
      team_roles: UOA_ROLE_VOCABULARY,
    },
    // Slack-style team login: ask UOA to show the team chooser (and to
    // offer email sign-in codes) so a user picks the team they're entering.
    // UOA then issues the `active { orgId, teamId }` claim Nessie routes on
    // (services/team-context.ts). "auto" shows the chooser only when the
    // user has 2+ active teams or a pending invite — single-team users are
    // unaffected. See docs/plans/2026-07-10-slack-workspace-login-nessie.md.
    login_flow: {
      email_code_enabled: true,
      team_selection: 'auto',
      invitation_return_target: !teamEntryInterface,
      ...(teamEntryInterface ? { team_interface: teamEntryInterface } : {}),
      ...(organizationId ? { organization_id: organizationId } : {}),
      // Deliver a team's code to the team's own address. A UOA that does not
      // know the claim ignores it and answers on the registered URL.
      ...(!teamEntryInterface && teamSignIn
        ? { team_redirect: { redirect_url: teamSignIn.redirectUrl, template: teamSignIn.template } }
        : {}),
    },
    jwks_url: settings.jwksUrl,
    contact_email: settings.contactEmail,
  })
  const signingInput = `${header}.${payload}`
  const signature = crypto
    .sign('RSA-SHA256', Buffer.from(signingInput), settings.privateKeyPem)
    .toString('base64url')
  return `${signingInput}.${signature}`
}

/** Public JWK derived from the configured private key, for the JWKS endpoint. */
export const buildPublicJwks = (settings: UoaSettings): { keys: Record<string, unknown>[] } => {
  const jwk = crypto
    .createPublicKey(settings.privateKeyPem)
    .export({ format: 'jwk' }) as Record<string, unknown>
  return {
    keys: [{ ...jwk, kid: settings.kid, alg: 'RS256', use: 'sig' }],
  }
}

/**
 * Build the UOA authorization URL. The config-JWT flow identifies the client via
 * `config_url` (not a client_id). The RP keeps its state and PKCE verifier in
 * sessionStorage; enterprise continuations also bind that state at UOA.
 */
export const buildUoaAuthorizeUrl = (input: {
  ssoIntent?: string
  state?: string
  codeChallenge: string
  // `select_account` when a person is adding another account: UOA's social
  // buttons forward it so Google shows its account chooser.
  prompt?: 'select_account'
  redirectUri: string
  organizationId?: string
  teamHint?: string
  theme?: SsoTheme
}): string => {
  const settings = loadUoaSettings()
  ensureAllowedRedirectUrl(settings, input.redirectUri)
  if (input.ssoIntent && isNativeAppRedirectUrl(input.redirectUri)) {
    throw new Error('Open enterprise sign-in in your browser.')
  }
  if (input.ssoIntent && !input.state) throw new Error('Enterprise sign-in requires browser state.')

  const url = new URL(`${settings.baseUrl}/auth`)
  // Enterprise intents pin the registered config exactly; presentation options cannot change it.
  url.searchParams.set('config_url', input.ssoIntent ? settings.configUrl
    : themedConfigUrl(settings, input.theme, input.organizationId, signInInterfaceOf(input.redirectUri),
      nativeTeamEntryInterface(input.redirectUri)))
  url.searchParams.set('redirect_url', input.redirectUri)
  url.searchParams.set('code_challenge', input.codeChallenge)
  url.searchParams.set('code_challenge_method', 'S256')
  if (input.ssoIntent) url.searchParams.set('sso_intent', input.ssoIntent)
  if (input.state) url.searchParams.set('state', input.state)
  if (input.teamHint) {
    url.searchParams.set('team_hint', input.teamHint)
  }
  if (input.prompt) {
    url.searchParams.set('prompt', input.prompt)
  }
  return url.toString()
}

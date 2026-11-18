import crypto from 'node:crypto'

import {
  NESSIE_UOA_ORG_CAPABILITIES,
  NESSIE_UOA_ROLE_GRANTS,
} from './uoa-organization-administration.js'

import { loadUoaSettings, type UoaSettings } from '@nessie/team-admin'

import type { SsoTheme } from '../contracts/auth.js'
import { readTeamHostBaseDomain } from '../lib/team-host-base-domain.js'
import { familyNativeSignInRedirectUrl, familySignInRedirectUrl } from '../lib/family-origin.js'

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

type UoaSignInThemeColors = {
  bg: string
  border: string
  danger: string
  danger_text: string
  muted: string
  primary: string
  primary_text: string
  surface: string
  text: string
}

const DEFAULT_SSO_THEME = 'nessie' satisfies SsoTheme

// Mirrors the admin theme tokens for the hosted-login surface. UOA cannot read
// Nessie's CSS variables, so the selected palette is passed through the config
// JWT as concrete color values.
export const UOA_SIGN_IN_THEMES = {
  nessie: {
    colors: {
      primary: '#1f6feb',
      bg: '#eef2f8',
      surface: '#ffffff',
      text: '#0b172a',
      primary_text: '#ffffff',
      muted: '#5b6b82',
      border: '#dde3ec',
      danger: '#dc2626',
      danger_text: '#b91c1c',
    },
  },
  nebula: {
    colors: {
      primary: '#853a8c',
      bg: '#fdfdfd',
      surface: '#fdfdfd',
      text: '#1f1e1f',
      primary_text: '#ffffff',
      muted: '#605f62',
      border: '#dedcde',
      danger: '#dc2626',
      danger_text: '#b91c1c',
    },
  },
  midnight: {
    colors: {
      primary: '#2563eb',
      bg: '#0b1120',
      surface: '#111827',
      text: '#e5e7eb',
      primary_text: '#ffffff',
      muted: '#94a3b8',
      border: '#1f2937',
      danger: '#ef4444',
      danger_text: '#fca5a5',
    },
  },
  daylight: {
    colors: {
      primary: '#2563eb',
      bg: '#f8fafc',
      surface: '#ffffff',
      text: '#111827',
      primary_text: '#ffffff',
      muted: '#64748b',
      border: '#d8dee8',
      danger: '#dc2626',
      danger_text: '#b91c1c',
    },
  },
  blckwhte: {
    colors: {
      primary: '#050505',
      bg: '#f8f8f9',
      surface: '#ffffff',
      text: '#101010',
      primary_text: '#ffffff',
      muted: '#929292',
      border: '#e5e6e9',
      danger: '#252525',
      danger_text: '#292929',
    },
  },
  forest: {
    colors: {
      primary: '#047857',
      bg: '#0c1a14',
      surface: '#12241c',
      text: '#e5eee8',
      primary_text: '#ffffff',
      muted: '#8aa894',
      border: '#1d3529',
      danger: '#ef4444',
      danger_text: '#fca5a5',
    },
  },
  ocean: {
    colors: {
      primary: '#0e7490',
      bg: '#0b1a22',
      surface: '#102733',
      text: '#e4eef3',
      primary_text: '#ffffff',
      muted: '#8cafbd',
      border: '#1b3644',
      danger: '#ef4444',
      danger_text: '#fca5a5',
    },
  },
  sunset: {
    colors: {
      primary: '#c2410c',
      bg: '#1c130f',
      surface: '#271812',
      text: '#f2e7df',
      primary_text: '#ffffff',
      muted: '#ad8b78',
      border: '#3a2419',
      danger: '#f43f5e',
      danger_text: '#fda4af',
    },
  },
  rose: {
    colors: {
      primary: '#e11d48',
      bg: '#1a1016',
      surface: '#241019',
      text: '#f2e4ea',
      primary_text: '#ffffff',
      muted: '#b08396',
      border: '#341827',
      danger: '#ef4444',
      danger_text: '#fca5a5',
    },
  },
  graphite: {
    colors: {
      primary: '#64748b',
      bg: '#17181a',
      surface: '#1f2123',
      text: '#e5e7eb',
      primary_text: '#ffffff',
      muted: '#9ca3af',
      border: '#2a2c2f',
      danger: '#ef4444',
      danger_text: '#fca5a5',
    },
  },
  sandstone: {
    colors: {
      primary: '#b45309',
      bg: '#faf6ef',
      surface: '#fffdf8',
      text: '#2b2018',
      primary_text: '#ffffff',
      muted: '#806b58',
      border: '#ded0bd',
      danger: '#dc2626',
      danger_text: '#b91c1c',
    },
  },
  contrast: {
    colors: {
      primary: '#4da3ff',
      bg: '#000000',
      surface: '#050505',
      text: '#ffffff',
      primary_text: '#000000',
      muted: '#d0d0d0',
      border: '#f0f0f0',
      danger: '#ff5c7a',
      danger_text: '#ffc4cf',
    },
  },
} satisfies Record<SsoTheme, { colors: UoaSignInThemeColors }>

const resolveUoaSignInTheme = (theme?: SsoTheme): { colors: UoaSignInThemeColors } =>
  UOA_SIGN_IN_THEMES[theme ?? DEFAULT_SSO_THEME]

export const themedConfigUrl = (settings: UoaSettings, theme?: SsoTheme, organizationId?: string): string => {
  const configUrl = new URL(settings.configUrl)
  if (theme) {
    configUrl.searchParams.set('theme', theme)
  }
  if (organizationId) configUrl.searchParams.set('organizationId', organizationId)
  return configUrl.toString()
}

const base64UrlJson = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url')

/**
 * Minimal but schema-complete UI theme. UOA requires the `colors`, `radii`,
 * `density`, `typography`, `button`, `card`, and `logo` sections to be present.
 */
const defaultUiTheme = (settings: UoaSettings, theme?: SsoTheme): Record<string, unknown> => ({
  colors: resolveUoaSignInTheme(theme).colors,
  radii: { card: '16px', button: '10px', input: '8px' },
  density: 'comfortable',
  typography: { font_family: 'Inter, system-ui, sans-serif', base_text_size: 'md' },
  button: { style: 'solid' },
  card: { style: 'shadow' },
  logo: { url: `https://${settings.domain}/icon.png`, alt: 'Nessie' },
})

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
export const ensureAllowedRedirectUrl = (settings: UoaSettings, redirectUri: string): void => {
  if (!new Set(allowedRedirectUrls(settings)).has(redirectUri)) {
    throw new Error(`[uoa] redirect_url is not allowed: ${redirectUri}`)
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
export const buildConfigJwt = (settings: UoaSettings, theme?: SsoTheme, organizationId?: string): string => {
  const header = base64UrlJson({ alg: 'RS256', kid: settings.kid, typ: 'JWT' })
  const teamSignIn = uoaTeamSignIn(settings)
  const payload = base64UrlJson({
    domain: settings.domain,
    redirect_urls: allowedRedirectUrls(settings),
    enabled_auth_methods: ['email_password', 'google', 'apple', 'github', 'linkedin', 'facebook', 'x'],
    language_config: 'en',
    session: {
      remember_me_enabled: true,
      remember_me_default: true,
      short_refresh_token_ttl_hours: 7 * 24,
      long_refresh_token_ttl_days: 30,
    },
    ui_theme: defaultUiTheme(settings, theme),
    org_features: {
      enabled: true,
      // First organisation for a user with none.
      allow_user_create_org: true,
      // Further teams inside an organisation the user already runs, offered
      // in the SSO team chooser to ACTIVE org owners/admins. Without this,
      // anyone who already belongs to a team sees no create option.
      allow_user_create_team: true,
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
      invitation_return_target: true,
      ...(organizationId ? { organization_id: organizationId } : {}),
      // Deliver a team's code to the team's own address. A UOA that does not
      // know the claim ignores it and answers on the registered URL.
      ...(teamSignIn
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
  url.searchParams.set('config_url', input.ssoIntent ? settings.configUrl : themedConfigUrl(settings, input.theme, input.organizationId))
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

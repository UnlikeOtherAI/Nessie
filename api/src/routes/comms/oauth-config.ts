import { createHash, randomBytes } from 'node:crypto'

import type { FastifyRequest } from 'fastify'
import {
  DEFAULT_GOOGLE_CAPABILITIES,
  DEFAULT_MICROSOFT_CAPABILITIES,
  GoogleCapabilityListSchema,
  MicrosoftCapabilityListSchema,
  type CommsProvider,
  type GoogleCapabilityId,
} from '@nessie/schemas'
import { scopesForCapabilities } from '@nessie/schemas/google-capabilities'
import { microsoftScopesForCapabilities } from '@nessie/schemas/microsoft-capabilities'
import { hasConnector } from '@nessie/comms-connect'
import { approvedGoogleCapabilities } from '@nessie/team-admin'

import { localAdminOrigin } from '../../lib/local-admin.js'
import { resolvePublicOrigin } from '../../lib/public-origin.js'

/**
 * Server-side OAuth *start* configuration for the Individual Communications
 * Connector. This owns only what is needed to build the provider authorization
 * (redirect) URL — endpoint, requested scopes, and the client id resolved from
 * deployment env. The code→token exchange (and any client secret) lives in the
 * provider adapter's `connect()` inside `@nessie/comms-connect`; this module
 * never sees a secret.
 *
 */
export type CommsOAuthProviderConfig = {
  authorizeEndpoint: string
  /** Slack puts *user* token scopes in `user_scope`; OAuth2 core uses `scope`. */
  scopeParam: 'scope' | 'user_scope'
  scopes: string[]
  usePkce: boolean
  /** Bind an OIDC id_token to this server-authored authorization transaction. */
  useNonce?: boolean
  /** Static extra query params (e.g. Google offline access + consent prompt). */
  extraParams: Record<string, string>
  /** Env var holding the public OAuth client id for this provider. */
  clientIdEnv: string
}

const COMMS_OAUTH_CONFIG: Partial<Record<CommsProvider, CommsOAuthProviderConfig>> = {
  slack: {
    authorizeEndpoint: 'https://slack.com/oauth/v2/authorize',
    scopeParam: 'user_scope',
    scopes: [
      'channels:history',
      'channels:read',
      'groups:history',
      'groups:read',
      'im:history',
      'im:read',
      'mpim:history',
      'mpim:read',
      'users:read',
      'search:read',
    ],
    usePkce: false,
    extraParams: {},
    clientIdEnv: 'NESSIE_COMMS_SLACK_CLIENT_ID',
  },
  google: {
    authorizeEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    scopeParam: 'scope',
    scopes: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/meetings.space.created',
      'openid',
      'email',
      'profile',
    ],
    usePkce: true,
    // `prompt` is deliberately absent: it is decided per request by
    // `forceConsent`, because forcing a re-prompt on every incremental scope
    // add is a visible cost and is not what re-issues a refresh token.
    extraParams: {
      response_type: 'code',
      access_type: 'offline',
      include_granted_scopes: 'true',
    },
    clientIdEnv: 'NESSIE_COMMS_GOOGLE_CLIENT_ID',
  },
  microsoft: {
    // `/common` supports both Microsoft consumer and organisational accounts.
    // The connector validates the Graph-proven account plus its v2 tenant
    // claims before any connection is persisted.
    authorizeEndpoint: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    scopeParam: 'scope',
    // The catalog's default, mail import only (`microsoft-capabilities.ts`):
    // Mail.Read supplies message bodies for the CommsEvent store, and User.Read
    // lets Graph `/me` prove the account after code exchange. Mail.Send and
    // Mail.ReadWrite are intentionally absent: this connector imports mail.
    // Calendar is asked for by naming its capability on `/start`.
    scopes: microsoftScopesForCapabilities(DEFAULT_MICROSOFT_CAPABILITIES),
    usePkce: true,
    useNonce: true,
    extraParams: { response_type: 'code' },
    clientIdEnv: 'NESSIE_COMMS_MICROSOFT_CLIENT_ID',
  },
}

/** The Slack user scope that lets agents post as the person (`slack_message_post`). */
export const SLACK_POSTING_SCOPE = 'chat:write'

/**
 * Operator settings that change what a sign-in asks for. Required, so no start
 * can forget one: Slack refuses a sign-in that asks for a scope its app
 * registration does not list, so `chat:write` is asked for only once the
 * operator has said the registration lists it
 * (docs/standards/comms-connector.md → "Posting to Slack").
 */
export type CommsOAuthGates = { slackPostingEnabled: boolean }

export const getCommsOAuthConfig = (
  provider: CommsProvider,
  gates: CommsOAuthGates,
): CommsOAuthProviderConfig | undefined => {
  const config = COMMS_OAUTH_CONFIG[provider]
  if (!config || provider !== 'slack' || !gates.slackPostingEnabled) return config
  return { ...config, scopes: [...config.scopes, SLACK_POSTING_SCOPE] }
}

/**
 * Whether this deployment can carry a connect for `provider` all the way
 * through, asked as one question so no surface answers half of it.
 *
 * Both halves are required and neither implies the other: `hasConnector`
 * proves startup registered the adapter that performs the code→token exchange
 * (which is where a client *secret* is needed), and the client id proves the
 * authorization URL this module builds can be built at all. A UI that offers a
 * provider button must ask this first — otherwise the person clicks, `/start`
 * refuses on deployment config, and the refusal reads as a fault.
 */
export const isCommsProviderConnectable = (provider: CommsProvider): boolean => {
  const config = COMMS_OAUTH_CONFIG[provider]
  if (!config) return false
  return hasConnector(provider) && Boolean(process.env[config.clientIdEnv])
}

/**
 * What a `/start` asks for, from the provider's own capability catalog.
 * Google always asks from its catalog (its default set when none is named).
 * Microsoft asks from its catalog only when capabilities are named, so an
 * unchanged client keeps the config's default mail scopes. A provider naming
 * another's capabilities, or any for a provider without a catalog, is refused.
 * `scopes` is what the named capabilities need, before the union with what an
 * existing connection already holds. A Google capability the installation's
 * Google sign-in is not approved for is refused too (`notApproved`): asking
 * Google for a scope its consent screen does not list shows the person the
 * unverified-app warning.
 */
export const resolveStartCapabilities = (
  provider: CommsProvider,
  named: readonly string[] | undefined,
  approvedGoogle: ReadonlySet<GoogleCapabilityId> = approvedGoogleCapabilities(),
): { ok: false; notApproved?: true } | { ok: true; capabilities?: string[]; scopes?: string[] } => {
  if (provider === 'google') {
    const parsed = named ? GoogleCapabilityListSchema.safeParse(named) : null
    if (parsed && !parsed.success) return { ok: false }
    const capabilities = parsed?.success ? parsed.data : [...DEFAULT_GOOGLE_CAPABILITIES]
    if (!capabilities.every((id) => approvedGoogle.has(id))) return { ok: false, notApproved: true }
    return { ok: true, capabilities, scopes: scopesForCapabilities(capabilities) }
  }
  if (!named) return { ok: true }
  if (provider !== 'microsoft') return { ok: false }
  const parsed = MicrosoftCapabilityListSchema.safeParse(named)
  if (!parsed.success) return { ok: false }
  return { ok: true, capabilities: parsed.data, scopes: microsoftScopesForCapabilities(parsed.data) }
}

/** A generated PKCE pair; the verifier is persisted in the OAuth state row. */
export type PkcePair = { codeVerifier: string; codeChallenge: string }

export const generatePkcePair = (): PkcePair => {
  const codeVerifier = randomBytes(48).toString('base64url')
  const codeChallenge = createHash('sha256')
    .update(codeVerifier)
    .digest('base64url')
  return { codeVerifier, codeChallenge }
}

/** A cryptographically-random, single-use OAuth `state` token. */
export const generateOAuthStateToken = (): string =>
  randomBytes(32).toString('base64url')

/**
 * Where a Clients OAuth flow sends the person back to: the admin's configured
 * public address, never the request's host — a tenant hostname is never an
 * OAuth target. Local development falls back to this worktree's admin.
 */
export const commsAdminBaseUrl = (config: { mode: string }): string => {
  const configured =
    process.env.NESSIE_ADMIN_PUBLIC_URL ?? process.env.NESSIE_ADMIN_ORIGIN
  if (configured) return configured.replace(/\/$/, '')
  return config.mode === 'local' ? localAdminOrigin() : ''
}

/** A server-held OIDC nonce, distinct from OAuth state and the PKCE verifier. */
export const generateOAuthNonce = (): string => randomBytes(32).toString('base64url')

export const commsCallbackAtOrigin = (origin: string, provider: CommsProvider): string =>
  `${origin}/api/comms/connections/${provider}/callback`

/**
 * Build the callback URL the provider redirects back to. The origin comes
 * from `resolvePublicOrigin`: the configured `api.publicUrl`, or — local
 * mode only — Fastify's trust-proxy-scoped protocol/hostname. Raw
 * X-Forwarded-* / Host headers are never consulted, and a hosted/selfHosted
 * deployment without `api.publicUrl` fails loudly instead of trusting the
 * request.
 */
export const buildCommsCallbackUrl = (
  request: FastifyRequest,
  provider: CommsProvider,
  config: Parameters<typeof resolvePublicOrigin>[1],
): string =>
  commsCallbackAtOrigin(resolvePublicOrigin(request, config), provider)

export type BuildAuthorizeUrlInput = {
  config: CommsOAuthProviderConfig
  clientId: string
  redirectUri: string
  state: string
  codeChallenge?: string
  nonce?: string
  /**
   * The exact scopes to request. Overrides the provider's static list, which
   * remains the default when a request names no capabilities. Google and
   * Microsoft are driven from their `@nessie/schemas` capability catalogs.
   */
  scopes?: readonly string[]
  /**
   * Ask Google to re-prompt. Required when a refresh token must be re-issued
   * (a first connect); NOT required merely because an incremental scope is
   * new, and a re-prompt is a visible cost to the person, so callers opt in.
   */
  forceConsent?: boolean
  separateGrant?: boolean
  /**
   * Pre-select the account being re-authorized, so adding a scope to one of
   * two linked accounts does not silently land on the other. Advisory only:
   * the callback still verifies which account came back.
   */
  loginHint?: string
}

export const buildAuthorizeUrl = (input: BuildAuthorizeUrlInput): string => {
  const { config, clientId, redirectUri, state, codeChallenge } = input
  const url = new URL(config.authorizeEndpoint)
  const params = url.searchParams
  params.set('client_id', clientId)
  params.set('redirect_uri', redirectUri)
  params.set('state', state)
  const scopes = input.scopes && input.scopes.length > 0
    ? input.scopes
    : config.scopes
  params.set(config.scopeParam, scopes.join(' '))
  for (const [key, value] of Object.entries(config.extraParams)) {
    params.set(key, value)
  }
  if (input.separateGrant) params.delete('include_granted_scopes')
  if (input.forceConsent) {
    params.set('prompt', 'consent')
  }
  if (input.loginHint) {
    params.set('login_hint', input.loginHint)
  }
  if (config.usePkce && codeChallenge) {
    params.set('code_challenge', codeChallenge)
    params.set('code_challenge_method', 'S256')
  }
  if (config.useNonce && input.nonce) {
    params.set('nonce', input.nonce)
  }
  return url.toString()
}

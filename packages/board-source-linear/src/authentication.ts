import { type ConnectResult, type CredentialBundle, type OAuthExchangeInput, type OAuthMethod, type CredentialForm, SourceCredentialRejectedError, sourceFetchJson } from '@nessie/board-sources'
import { LINEAR_ALLOWED_HOSTS, LINEAR_API_HOST, LINEAR_AUTH_HOST, linearGraphQl } from './graphql.js'
import type { LinearGraphQl } from './lanes.js'
import { VIEWER_QUERY } from './queries.js'

export type LinearAdapterConfig = {
  /**
   * The deployment's OAuth app, when one is registered. Absent on an install
   * that never registered one — Linear is still fully reachable there with a
   * personal API key, which is why these are optional and `auth.oauth` is
   * declared only when both are present.
   */
  clientId?: string
  clientSecret?: string
  /** The app-level webhook signing secret, when webhooks are configured. */
  webhookSecret?: string
  /**
   * The GraphQL call, replaceable so the lane machine and the mutations can be
   * tested against recorded answers. Production never sets it: the default is
   * the one envelope every Linear call goes through.
   */
  graphQl?: LinearGraphQl
}



/**
 * The OAuth half, present only when this deployment registered a Linear app.
 * Spread into `auth`, so an install with no app simply has no `auth.oauth` and
 * the picker offers the API key alone rather than a sign-in that cannot finish.
 */
export const buildOAuthMethod = (config: LinearAdapterConfig): { oauth?: OAuthMethod } => {
  const { clientId, clientSecret } = config
  if (!clientId || !clientSecret) return {}
  return {
    oauth: {
    buildAuthorizeUrl: ({ state, redirectUri }) => {
      const url = new URL(`https://${LINEAR_AUTH_HOST}/oauth/authorize`)
      url.searchParams.set('client_id', clientId)
      url.searchParams.set('redirect_uri', redirectUri)
      url.searchParams.set('response_type', 'code')
      url.searchParams.set('scope', 'read,write')
      // The token acts as the person who authorised it, so what the sync can
      // see is exactly what they can see.
      url.searchParams.set('actor', 'user')
      url.searchParams.set('state', state)
      return url.toString()
    },

    exchange: async ({ code, redirectUri }: OAuthExchangeInput): Promise<ConnectResult> => {
      const token = await sourceFetchJson<{
        access_token: string
        refresh_token?: string
        expires_in?: number
        scope?: string | string[]
      }>({
        url: `https://${LINEAR_API_HOST}/oauth/token`,
        method: 'POST',
        allowedHosts: LINEAR_ALLOWED_HOSTS,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
        }).toString(),
      })
      const scopes = Array.isArray(token.scope)
        ? token.scope
        : (token.scope ?? '').split(/[,\s]+/).filter(Boolean)

      const viewer = await linearGraphQl<{
        viewer: { id: string; name: string; email: string }
        organization: { id: string; name: string; urlKey: string }
      }>(token.access_token, VIEWER_QUERY)

      return {
        externalAccountId: viewer.viewer.id,
        externalTenantId: viewer.organization.id,
        credential: {
          accessToken: token.access_token,
          ...(token.refresh_token ? { refreshToken: token.refresh_token } : {}),
          ...(token.expires_in
            ? { expiresAt: new Date(Date.now() + token.expires_in * 1000).toISOString() }
            : {}),
          scopes,
        },
        grantedScopes: scopes,
      }
    },

    refresh: async (credential: CredentialBundle): Promise<CredentialBundle> => {
      // Linear tokens are long-lived unless the app opts into expiry. Without a
      // refresh token there is nothing to exchange, and pretending otherwise
      // would turn a healthy connection into a failing one.
      if (!credential.refreshToken) return credential
      const token = await sourceFetchJson<{
        access_token: string
        refresh_token?: string
        expires_in?: number
      }>({
        url: `https://${LINEAR_API_HOST}/oauth/token`,
        method: 'POST',
        allowedHosts: LINEAR_ALLOWED_HOSTS,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: 'refresh_token',
          refresh_token: credential.refreshToken,
        }).toString(),
      })
      return {
        accessToken: token.access_token,
        refreshToken: token.refresh_token ?? credential.refreshToken,
        ...(token.expires_in
          ? { expiresAt: new Date(Date.now() + token.expires_in * 1000).toISOString() }
          : {}),
        scopes: credential.scopes,
      }
    },
    },
  }
}

/**
 * A Linear personal API key: one field, pasted.
 *
 * Linear needs no site URL and no tenant discovery — the key identifies its own
 * workspace — so this is the whole form. The key's own scopes are chosen in
 * Linear when it is created, which is why the help text names them: a key made
 * without Write syncs happily and refuses the first drag, and no API reports
 * that up front.
 */
export const LINEAR_API_KEY_FORM: CredentialForm = {
  createUrl: 'https://linear.app/settings/account/security',
  createLabel: 'Linear → Settings → Security & access',
  fields: [
    {
      key: 'apiKey',
      label: 'Personal API key',
      kind: 'secret',
      placeholder: 'lin_api_…',
      help:
        'Create one under Personal API keys. Give it Read to mirror a team onto a ' +
        'board, or Read and Write if you also want dragging a card here to move the ' +
        'issue in Linear.',
    },
  ],
}

/**
 * Prove the key works and say whose workspace it opens.
 *
 * `VIEWER_QUERY` is the cheapest call that answers both, and it is the same one
 * the OAuth exchange makes — so a connection made either way carries the same
 * `externalAccountId` and `externalTenantId`, and the identity links keyed on
 * them keep working when a workspace moves from one method to the other.
 *
 * `scopes` stays empty deliberately: Linear does not report a key's scopes, and
 * inventing `['read', 'write']` here would be a claim nothing checked. The
 * first refused write is what discovers it, through `SourceRejectedError`.
 */
export const verifyLinearApiKey = async (values: Record<string, string>): Promise<ConnectResult> => {
  const apiKey = (values.apiKey ?? '').trim()
  if (!apiKey) {
    throw new SourceCredentialRejectedError('LINEAR_KEY_MISSING', 'Paste your Linear API key')
  }

  let viewer: {
    viewer: { id: string; name: string; email: string }
    organization: { id: string; name: string; urlKey: string }
  }
  try {
    viewer = await linearGraphQl(apiKey, VIEWER_QUERY)
  } catch {
    // Linear answers a bad key with an authentication error inside a 200, which
    // `linearGraphQl` turns into a throw. Either way the person's remedy is the
    // same one sentence, and the vendor's own wording ("Authentication failed")
    // tells them nothing they can act on.
    throw new SourceCredentialRejectedError(
      'LINEAR_KEY_REJECTED',
      'Linear did not accept that key. Check you copied all of it, and that it has not been revoked.',
    )
  }

  return {
    externalAccountId: viewer.viewer.id,
    externalTenantId: viewer.organization.id,
    credential: { accessToken: apiKey, scopes: [] },
    grantedScopes: [],
  }
}


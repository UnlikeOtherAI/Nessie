import { connectorAccountSlug } from '@nessie/schemas'
import { analyticsFullScopes } from './providers/google-analytics-consent.js'
import { captureOAuthAuthority } from './mcp-oauth-authority.js'
import { readOwnOAuthClient, resolveFixedOAuthClient } from './fixed-oauth-client.js'
import {
  dynamicOAuthConnectionFields, fillSignInScopes, ownClientForSignIn, resolveStaticOAuthDestination,
} from './oauth-connection-destination.js'
import { connectionFieldSetOfTransport } from './connection-fields.js'
import { clientForStrategy } from './mcp-oauth-dynamic-client.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import type {
  AuthorizedActionContext,
  McpOAuth2AuthConfig,
} from '@nessie/schemas'

import { getCatalogEntry, ensureAuthConfigMatchesMethod } from './mcp-catalog.js'
import { getInstance, type McpInstanceRow } from './mcp-instances.js'
import { isManagedIntegrationCatalogEntry } from './managed-products.js'
import { resolveInstanceTransport } from './mcp-instance-probe.js'
import {
  assertMcpAuthUrlsSafe,
  assertMcpUrlSafe,
  type McpUrlSafetyOptions,
} from './mcp-security.js'
import {
  canonicalResource,
  discoverOAuthServerConfig,
  generatePkcePair,
  type OAuthDiscoveryOptions,
} from './oauth-discovery.js'
import {
  resolveOAuthClientStrategy,
  type OAuthClientResolutionConfig,
} from './oauth-client-resolution.js'
import {
  MCP_OAUTH_ERROR_CODES,
  McpOAuthError,
  mapOAuthSecurityError,
} from './mcp-oauth-errors.js'
import {
  STATE_TTL_MS,
  defaultOAuthStateStore,
  generateState,
  type OAuthStateRecord,
  type OAuthStateStore,
} from './mcp-oauth-state.js'

/**
 * Client selection and state persistence are halves of starting a flow, so the
 * package barrel reaches both through this module — one export path each, no
 * second star export to keep in step.
 */
export * from './mcp-oauth-errors.js'
export * from './oauth-client-resolution.js'
export * from './mcp-oauth-state.js'
export * from './mcp-oauth-request-binding.js'
export { ensureDynamicClient } from './mcp-oauth-dynamic-client.js'

/**
 * OAuth handshake for MCP server instances. Two modes share one entry point:
 *
 * - **Static** — the catalog entry's `oauth2` config carries a full
 *   pre-registered client (authorizationUrl/tokenUrl/clientId[/clientSecret]).
 *   The original flow, kept for vendors without dynamic registration.
 * - **Dynamic** (MCP authorization spec 2025-06-18) — the config carries only
 *   `{ method: "oauth2" }`. We discover the protected-resource + authorization
 *   -server metadata from the instance's endpoint (RFC 9728 / RFC 8414), then
 *   pick a client through the one preference order in
 *   `oauth-client-resolution.ts` (pre-registered → client-ID metadata document
 *   → RFC 7591 registration → operator-supplied).
 *
 * State is one-shot and Postgres-backed (`mcp_oauth_states`) so a flow minted
 * by one process (e.g. the worker's personal assistant) can be completed by
 * another (the API callback). Tokens are stored refreshable: the secret
 * bundle carries the token endpoint + client so the resolver can refresh
 * expired access tokens transparently at dispatch time.
 *
 * The service NEVER returns or logs raw access/refresh tokens.
 */

/**
 * Contract for persisting raw token material behind an opaque ref. The
 * refresh-related fields (tokenEndpoint/clientId/…) ride inside the encrypted
 * bundle so the resolver can renew expired access tokens without any extra
 * lookups. Production deployments MUST inject the encrypted Postgres store.
 */
export type OAuthSecretInput = {
  accessToken: string; refreshToken?: string; expiresIn?: number; tokenType?: string
  tokenEndpoint?: string; clientId?: string; clientSecret?: string; resource?: string
  /** The connection fields the token was issued for, sealed with it (`connection-fields.ts`). */
  connectionFields?: Record<string, string>
  /** A service account's token: renewed by the client-credentials grant, with `scope`, not a refresh token. */
  grant?: 'client_credentials'
  scope?: string
  analyticsScopes?: string[]
}
export type SecretStore = {
  put: (input: OAuthSecretInput) => Promise<string>
  /** Explicit adapter capability: the new secret and its placement join this exact transaction. */
  putInTransaction?: (tx: Prisma.TransactionClient, input: OAuthSecretInput) => Promise<string>
}

/** Test-only stub: mints refs, drops the material. */
export const inMemorySecretStoreStub = (): SecretStore => {
  let counter = 0
  return {
    put: async () => {
      counter += 1
      // Convention matches the dispatcher's `secret_*` ref shape so the
      // resolver can pick it up the same way as manually-configured refs.
      return `secret_oauth_${Date.now()}_${counter}`
    },
  }
}

/**
 * RFC 8707 resource indicator for the static path, taken from the instance's
 * own transport. Omitted rather than fatal when that transport is not an
 * HTTP/SSE remote or does not parse: a malformed transport is the probe's
 * error to report, and an authorize URL is not where a person should meet it.
 */
const staticResourceIndicator = (
  instance: McpInstanceRow,
  catalogEntry: { defaultTransportConfig: unknown },
): string | undefined => {
  try {
    const transport = resolveInstanceTransport(instance, catalogEntry)
    if (transport.transport !== 'http' && transport.transport !== 'sse') {
      return undefined
    }
    return canonicalResource(transport.url)
  } catch {
    return undefined
  }
}

// ─── start ──────────────────────────────────────────────────────────────────

export type StartOAuthInput = {
  prisma: PrismaClient
  store?: OAuthStateStore
  instanceId: string
  actorContext: AuthorizedActionContext
  /**
   * Absolute callback URL the provider should redirect back to. Required so
   * tests and prod can both construct the URL deterministically without
   * coupling the service to the HTTP layer.
   */
  callbackUrl: string
  /** Needed in dynamic mode when a registration returns a client secret. */
  secretStore?: SecretStore
  discovery?: OAuthDiscoveryOptions
  resolveHost?: McpUrlSafetyOptions['resolveHost']
  /**
   * Deployment client configuration (published CIMD document, operator-named
   * clients). Omitted, resolution falls through to dynamic registration —
   * exactly what every existing caller already gets.
   */
  clientResolution?: OAuthClientResolutionConfig
  secretResolver?: import('./secret-resolver.js').SecretResolver
  requestBinding?: OAuthStateRecord['requestBinding']
  /** Values for an app's declared connection fields: where a templated sign-in happens. */
  connectionFields?: unknown
}

export type StartOAuthResult = {
  authorizationUrl: string
  state: string
  mode: 'static' | 'dynamic'
}

export const hasStaticOAuthConfig = (
  config: McpOAuth2AuthConfig,
): config is McpOAuth2AuthConfig & {
  authorizationUrl: string
  tokenUrl: string
  clientId: string
} =>
  typeof config.authorizationUrl === 'string'
  && config.authorizationUrl.length > 0
  && typeof config.tokenUrl === 'string'
  && config.tokenUrl.length > 0
  && typeof config.clientId === 'string'
  && config.clientId.length > 0

/**
 * Build the provider authorization URL and persist the state token so the
 * callback handler can correlate the response back to this instance + actor.
 */
export const startOAuth = async (
  input: StartOAuthInput,
): Promise<StartOAuthResult> => {
  const store = input.store ?? defaultOAuthStateStore
  const { prisma, instanceId, actorContext, callbackUrl } = input
  const organizationId = actorContext.tenant.organizationId

  const instance = await getInstance(prisma, organizationId, instanceId)
  if (!instance) {
    throw new McpOAuthError(
      MCP_OAUTH_ERROR_CODES.INSTANCE_NOT_FOUND,
      `MCP server instance ${instanceId} not found`,
    )
  }
  const catalogEntry = await getCatalogEntry(
    prisma,
    organizationId,
    instance.catalogEntryId,
  )
  if (!catalogEntry) {
    throw new McpOAuthError(
      MCP_OAUTH_ERROR_CODES.CATALOG_ENTRY_NOT_FOUND,
      `Catalog entry ${instance.catalogEntryId} not found`,
    )
  }
  if (await isManagedIntegrationCatalogEntry(prisma, catalogEntry.id)) {
    throw new McpOAuthError(
      MCP_OAUTH_ERROR_CODES.NOT_OAUTH2,
      'This first-party connector does not accept per-user OAuth credentials.',
    )
  }
  if (catalogEntry.authMethod !== 'oauth2') {
    throw new McpOAuthError(
      MCP_OAUTH_ERROR_CODES.NOT_OAUTH2,
      `Catalog entry ${catalogEntry.id} uses authMethod ${catalogEntry.authMethod}, not oauth2`,
    )
  }

  // Re-parse via the discriminated union to narrow + guarantee shape. The
  // route layer already validates on write so this is a safety net.
  const parsed = ensureAuthConfigMatchesMethod(
    catalogEntry.authMethod,
    catalogEntry.authConfig,
  ) as McpOAuth2AuthConfig

  if (parsed.grant === 'client_credentials') {
    // No browser sign-in: Apps and the card connect a service account (`client-credentials.ts`).
    throw new McpOAuthError(MCP_OAUTH_ERROR_CODES.NOT_OAUTH2, 'This app connects with a service account in Apps.')
  }
  const authority = await captureOAuthAuthority(prisma, actorContext, instance)
  const token = generateState()

  if (parsed.authorizationUrl && parsed.tokenUrl
    && (parsed.clientId || parsed.clientSource === 'operator_or_instance')) {
    const destination = await resolveStaticOAuthDestination({
      config: { ...parsed, authorizationUrl: parsed.authorizationUrl, tokenUrl: parsed.tokenUrl },
      catalogTransport: catalogEntry.defaultTransportConfig, instanceTransport: instance.transportConfig,
      requested: input.connectionFields, secretResolver: input.secretResolver,
      urlSafety: { resolveHost: input.resolveHost },
    })
    try {
      await assertMcpAuthUrlsSafe({
        ...parsed, authorizationUrl: destination.authorizationUrl, tokenUrl: destination.tokenUrl,
      }, { resolveHost: input.resolveHost })
    } catch (error) {
      mapOAuthSecurityError(error)
    }

    const { clientId, clientSecretRef } = await resolveFixedOAuthClient({
      config: parsed, operatorIssuer: destination.operatorIssuer, own: destination.own,
      clientResolution: input.clientResolution, secretStore: input.secretStore,
    })

    const analytics = connectorAccountSlug(catalogEntry.id) === 'google-analytics'
    const scopes = analytics && instance.fullToolset
      ? [...new Set([...destination.scopes, ...analyticsFullScopes])] : destination.scopes
    const pkce = generatePkcePair()
    const resource = parsed.resourceIndicator === false ? undefined : staticResourceIndicator(instance, catalogEntry)
    const transport = resolveInstanceTransport(instance, catalogEntry)
    const transportUrl = transport.transport === 'http' || transport.transport === 'sse'
      ? transport.url : undefined

    await store.put(token, {
      instanceId,
      organizationId,
      actorId: actorContext.actor.actorId,
      ...authority,
      expiresAt: Date.now() + STATE_TTL_MS,
      mode: 'static',
      ...(analytics ? { requestedAnalyticsScopes: scopes } : {}),
      clientId, clientSecretRef, tokenEndpoint: destination.tokenUrl,
      redirectUri: callbackUrl,
      codeVerifier: pkce.verifier,
      ...(resource ? { resource } : {}),
      ...(transportUrl ? { transportUrl } : {}),
      ...(input.requestBinding ? { requestBinding: input.requestBinding } : {}),
      ...(destination.connectionFields ? { connectionFields: { ...destination.connectionFields } } : {}),
    })

    // Per RFC 6749 §4.1.1 the authorization request MUST carry `client_id`.
    const authUrl = new URL(destination.authorizationUrl)
    authUrl.searchParams.set('response_type', 'code')
    authUrl.searchParams.set('client_id', clientId)
    authUrl.searchParams.set('state', token)
    authUrl.searchParams.set('redirect_uri', callbackUrl)
    authUrl.searchParams.set('code_challenge', pkce.challenge)
    authUrl.searchParams.set('code_challenge_method', 'S256')
    if (resource) {
      authUrl.searchParams.set('resource', resource)
    }
    if (scopes.length > 0) {
      authUrl.searchParams.set('scope', scopes.join(' '))
    }
    // The reviewed definition's own parameters, last: they replace anything a stored address carries.
    for (const [name, value] of Object.entries(destination.authorizationParams)) authUrl.searchParams.set(name, value)
    return { authorizationUrl: authUrl.toString(), state: token, mode: 'static' }
  }

  // ── Dynamic mode: discover metadata from the instance's endpoint. ────────
  const transport = resolveInstanceTransport(instance, catalogEntry)
  if (transport.transport !== 'http' && transport.transport !== 'sse') {
    throw new McpOAuthError(
      MCP_OAUTH_ERROR_CODES.DISCOVERY_FAILED,
      'Dynamic OAuth requires an HTTP/SSE remote endpoint',
    )
  }
  const ownClient = await readOwnOAuthClient(instance.transportConfig, input.secretResolver)
  const connectionFields = await dynamicOAuthConnectionFields({
    catalogTransport: catalogEntry.defaultTransportConfig, instanceTransport: instance.transportConfig,
    requested: input.connectionFields ?? ownClient?.connectionFields, urlSafety: { resolveHost: input.resolveHost },
  })
  const own = ownClientForSignIn(ownClient, connectionFields)
  const config = await discoverOAuthServerConfig(transport.url, {
    ...input.discovery,
    resolveHost: input.resolveHost ?? input.discovery?.resolveHost,
  })
  if (!config) {
    throw new McpOAuthError(
      MCP_OAUTH_ERROR_CODES.DISCOVERY_FAILED,
      'This server publishes no OAuth metadata. If it expects an API key, '
        + 'set a credential instead.',
    )
  }
  try {
    await assertMcpUrlSafe(config.authorizationEndpoint, { resolveHost: input.resolveHost })
    await assertMcpUrlSafe(config.tokenEndpoint, { resolveHost: input.resolveHost })
  } catch (error) {
    mapOAuthSecurityError(error)
  }

  // Tiers 2–4: only now do we know what this authorization server supports.
  // The person's own registered client comes first, as a pre-registered one.
  const strategy = resolveOAuthClientStrategy({
    ...(own ? { preRegistered: { clientId: own.clientId, clientSecret: own.clientSecret } } : {}),
    server: {
      issuer: config.issuer,
      registrationEndpoint: config.registrationEndpoint,
      supportsClientIdMetadataDocument: config.supportsClientIdMetadataDocument,
    },
    config: input.clientResolution,
  })
  const client = await clientForStrategy(prisma, strategy, {
    organizationId,
    config,
    redirectUri: callbackUrl,
    secretStore: input.secretStore,
    discovery: input.discovery,
  })

  const pkce = generatePkcePair()
  await store.put(token, {
    instanceId,
    organizationId,
    actorId: actorContext.actor.actorId,
    ...authority,
    expiresAt: Date.now() + STATE_TTL_MS,
    mode: 'dynamic',
    redirectUri: callbackUrl,
    codeVerifier: pkce.verifier,
    clientId: client.clientId,
    clientSecretRef: client.clientSecretRef ?? undefined,
    tokenEndpoint: config.tokenEndpoint,
    resource: config.resource,
    transportUrl: transport.url,
    ...(input.requestBinding ? { requestBinding: input.requestBinding } : {}),
    ...(connectionFields ? { connectionFields: { ...connectionFields } } : {}),
  })

  const authUrl = new URL(config.authorizationEndpoint)
  authUrl.searchParams.set('response_type', 'code')
  authUrl.searchParams.set('client_id', client.clientId)
  authUrl.searchParams.set('state', token)
  authUrl.searchParams.set('redirect_uri', callbackUrl)
  if (config.supportsS256) {
    authUrl.searchParams.set('code_challenge', pkce.challenge)
    authUrl.searchParams.set('code_challenge_method', 'S256')
  }
  // RFC 8707: bind the token to the MCP server so an AS serving several
  // resources can't be tricked into minting a token for the wrong one.
  authUrl.searchParams.set('resource', config.resource)
  // Scopes the catalogue names (filled per connection) win over the server's advertised list.
  const scopes = parsed.scopes.length
    ? fillSignInScopes(parsed.scopes, connectionFieldSetOfTransport(catalogEntry.defaultTransportConfig),
      connectionFields)
    : config.scopesSupported
  if (scopes.length > 0) {
    authUrl.searchParams.set('scope', scopes.join(' '))
  }
  return { authorizationUrl: authUrl.toString(), state: token, mode: 'dynamic' }
}

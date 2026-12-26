import { McpOAuth2AuthConfigSchema, SHOPIFY_ADMIN_TOKEN_URL, type McpOAuth2AuthConfig } from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'

import { APP_CONNECT_ERROR_CODES, AppConnectError } from './apps/app-connect-errors.js'
import { admitConnectionFields, connectionFieldSetOfTransport } from './connection-fields.js'
import { firstPartyProviderOf } from './first-party-providers.js'
import { readOwnOAuthClient } from './fixed-oauth-client.js'
import { MCP_OAUTH_ERROR_CODES, McpOAuthError, mapOAuthSecurityError } from './mcp-oauth-errors.js'
import type { SecretStore } from './mcp-oauth.js'
import { assertMcpUrlSafe, mcpSafeFetch, type McpUrlSafetyOptions } from './mcp-security.js'
import { readJsonResponseCapped } from './oauth-discovery.js'
import { fillSignInAddress, fillSignInScopes, ownClientForSignIn } from './oauth-connection-destination.js'
import { admitConnectionAddress } from './remote-address.js'
import type { SecretResolver } from './secret-resolver.js'
import type { AppConnectContext } from './apps/app-connect-contract.js'

/**
 * Service-account sign-in: the OAuth 2.0 client-credentials grant (RFC 6749
 * §4.4) for a remote whose vendor documents it (MongoDB Atlas's MCP
 * configurations issue a service account for it). The person enters the
 * service account's client id and secret through the same own-client form as
 * any other sign-in client; Nessie fetches the token server-side, stores it
 * with the client so the vault fetches a new one when it expires
 * (`mcp-oauth-secret-store.ts`), and seals both with the connection fields.
 * No browser sign-in happens, and only a person's own connection takes one.
 */

export const isClientCredentialsConfig = (authConfig: unknown): boolean => {
  const parsed = McpOAuth2AuthConfigSchema.safeParse(authConfig)
  return parsed.success && parsed.data.grant === 'client_credentials'
}

/**
 * A token request's transport, as a seam: production uses the pinned MCP fetch
 * (`mcpSafeFetch`, or the vault's pinned fetch on renewal); tests a stand-in.
 */
export type TokenRequest = (url: string, init: RequestInit) => Promise<Response>

export type ClientCredentialsToken = { accessToken: string; expiresIn?: number; tokenType?: string }

/**
 * Shopify expects the client credentials as form fields. Other providers use
 * HTTP Basic. Both send the secret only to the vetted, pinned token endpoint.
 */
export const requestClientCredentialsToken = async (input: {
  tokenUrl: string
  clientId: string
  clientSecret: string
  scope?: string
  fetchImpl?: TokenRequest
  urlSafety?: McpUrlSafetyOptions
}): Promise<ClientCredentialsToken> => {
  const body = new URLSearchParams({ grant_type: 'client_credentials' })
  if (input.scope) body.set('scope', input.scope)
  // Shopify authenticates the installed app in the form on both initial exchange and renewal.
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json' }
  if (/^https:\/\/[a-z0-9-]+\.myshopify\.com\/admin\/oauth\/access_token$/.test(input.tokenUrl)) {
    body.set('client_id', input.clientId)
    body.set('client_secret', input.clientSecret)
  } else {
    const basic = Buffer.from(`${encodeURIComponent(input.clientId)}:${encodeURIComponent(input.clientSecret)}`)
    headers.Authorization = `Basic ${basic.toString('base64')}`
  }
  const init: RequestInit = {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
    headers,
    body,
  }
  let response: Response
  try {
    await assertMcpUrlSafe(input.tokenUrl, input.urlSafety)
    response = input.fetchImpl
      ? await input.fetchImpl(input.tokenUrl, init)
      : await mcpSafeFetch(input.tokenUrl, init, input.urlSafety)
  } catch (error) {
    mapOAuthSecurityError(error)
    throw error
  }
  if (!response.ok) {
    const failure = await readJsonResponseCapped(response).catch(() => null) as { error?: string } | null
    if (failure?.error === 'invalid_client' || response.status === 401) {
      throw new McpOAuthError('oauth_invalid_client', 'The provider rejected the service account.')
    }
    throw new McpOAuthError(MCP_OAUTH_ERROR_CODES.TOKEN_EXCHANGE_FAILED, `Token endpoint answered ${response.status}`)
  }
  const payload = await readJsonResponseCapped(response).catch(() => null) as Record<string, unknown> | null
  const accessToken = payload?.['access_token']
  if (typeof accessToken !== 'string' || !accessToken) {
    throw new McpOAuthError(MCP_OAUTH_ERROR_CODES.TOKEN_RESPONSE_INVALID, 'The token response carried no token.')
  }
  const expiresIn = payload?.['expires_in']
  const tokenType = payload?.['token_type']
  return { accessToken, ...(typeof expiresIn === 'number' ? { expiresIn } : {}),
    ...(typeof tokenType === 'string' ? { tokenType } : {}) }
}

/**
 * Connect one personal connection with its service account, when the app
 * signs in that way: false for every other app. A missing client asks for one
 * (`oauth_needs_client`); a client sealed for another address is not used.
 */
export const connectWithClientCredentials = async (input: {
  prisma: Pick<PrismaClient, 'mcpServerInstance'>
  connection: { id: string; scopeType: string; scopeId: string; transportConfig: unknown }
  catalogEntry: { authConfig: unknown; defaultTransportConfig: unknown }
  userId: string
  /** This attempt's connection fields; absent, those the client was sealed with. */
  connectionFields?: unknown
  secretStore?: SecretStore
  secretResolver?: SecretResolver
  fetchImpl?: TokenRequest
  urlSafety?: McpUrlSafetyOptions
}): Promise<boolean> => {
  const parsed = McpOAuth2AuthConfigSchema.safeParse(input.catalogEntry.authConfig)
  if (!parsed.success || parsed.data.grant !== 'client_credentials') return false
  const config: McpOAuth2AuthConfig = parsed.data
  if (input.connection.scopeType !== 'user' || input.connection.scopeId !== input.userId) {
    throw new AppConnectError(APP_CONNECT_ERROR_CODES.CONNECT_FORBIDDEN,
      'A service account can only sign in a connection that is yours alone.')
  }
  if (!config.tokenUrl || !input.secretStore) {
    throw new McpOAuthError(MCP_OAUTH_ERROR_CODES.REGISTRATION_FAILED, 'This app has no token address to sign in at.')
  }
  if (firstPartyProviderOf(input.catalogEntry.defaultTransportConfig) === 'shopify-admin'
    && config.tokenUrl !== SHOPIFY_ADMIN_TOKEN_URL) {
    throw new McpOAuthError(MCP_OAUTH_ERROR_CODES.URL_UNSAFE, 'Invalid Shopify token endpoint.')
  }
  const stored = await readOwnOAuthClient(input.connection.transportConfig, input.secretResolver)
  const set = connectionFieldSetOfTransport(input.catalogEntry.defaultTransportConfig)
  const requested = input.connectionFields ?? stored?.connectionFields
  const values = set.remoteAddress
    ? await admitConnectionAddress(set.remoteAddress, input.connection.transportConfig,
      requested, input.urlSafety)
    : set.fields.length && requested !== undefined
      ? await admitConnectionFields(set, requested, input.urlSafety) : undefined
  const own = ownClientForSignIn(stored, values)
  if (!own) throw new McpOAuthError('oauth_needs_service_account', 'This app needs your service account.')
  const tokenUrl = fillSignInAddress(config.tokenUrl, set, values)
  const scope = fillSignInScopes(config.scopes, set, values).join(' ')
  const token = await requestClientCredentialsToken({ tokenUrl, clientId: own.clientId,
    clientSecret: own.clientSecret, ...(scope ? { scope } : {}), fetchImpl: input.fetchImpl,
    urlSafety: input.urlSafety })
  const credentialRef = await input.secretStore.put({
    accessToken: token.accessToken, expiresIn: token.expiresIn, tokenType: token.tokenType,
    tokenEndpoint: tokenUrl, clientId: own.clientId, clientSecret: own.clientSecret,
    grant: 'client_credentials', ...(scope ? { scope } : {}),
    ...(values ? { connectionFields: { ...values } } : {}),
  })
  await input.prisma.mcpServerInstance.update({ where: { id: input.connection.id },
    data: { credentialRef } as Prisma.McpServerInstanceUpdateInput })
  return true
}

/** The connect flow's doorway: the catalogue row decides whether this app signs in this way. */
export const connectServiceAccount = async (
  ctx: AppConnectContext,
  instance: { id: string; catalogEntryId: string; scopeType: string; scopeId: string; transportConfig: unknown },
  connectionFields: unknown,
): Promise<boolean> => {
  const catalogEntry = await ctx.prisma.mcpCatalogEntry.findUnique({
    where: { id: instance.catalogEntryId }, select: { authConfig: true, defaultTransportConfig: true },
  })
  if (!catalogEntry || !isClientCredentialsConfig(catalogEntry.authConfig)) return false
  return connectWithClientCredentials({
    prisma: ctx.prisma, connection: instance, catalogEntry, userId: ctx.actorContext.actor.actorId,
    ...(connectionFields === undefined ? {} : { connectionFields }),
    secretStore: ctx.oauth.secretStore, secretResolver: ctx.secretResolver,
    // The OAuth fetch seam tests use for discovery serves the token address too.
    ...(ctx.oauth.discovery?.fetchImpl ? { fetchImpl: ctx.oauth.discovery.fetchImpl } : {}),
    urlSafety: { resolveHost: ctx.oauth.resolveHost },
  })
}


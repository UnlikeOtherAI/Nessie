import type { Prisma, PrismaClient } from '@prisma/client'
import type { AppOAuthClientInput, McpOAuth2AuthConfig } from '@nessie/schemas'
import { getInstance, type McpInstanceRow } from '../mcp-instances.js'
import { ensureAuthConfigMatchesMethod, getCatalogEntry } from '../mcp-catalog.js'
import { isManagedIntegrationCatalogEntry } from '../managed-products.js'
import { resolveInstanceTransport } from '../mcp-instance-probe.js'
import { discoverOAuthServerConfig } from '../oauth-discovery.js'
import { assertMcpUrlSafe } from '../mcp-security.js'
import { captureOAuthAuthority } from '../mcp-oauth-authority.js'
import { OAuthClientRequiredError } from '../mcp-oauth-errors.js'
import type { OAuthClientBinding } from '../instance-oauth-client.js'
import { canManageAppConnectionScope } from './app-connection-management.js'
import { AppConnectError, APP_CONNECT_ERROR_CODES } from './app-connect-errors.js'
import type { AppConnectContext } from './app-connect-contract.js'

const refuse = (): never => { throw new AppConnectError(APP_CONNECT_ERROR_CODES.CONNECT_FORBIDDEN,
  'You cannot change the sign-in client for this account.') }
const changed = (): never => { throw new AppConnectError(APP_CONNECT_ERROR_CODES.CONNECTION_FAILED,
  'This connection changed. Start connecting again.') }
const endpoint = (instance: McpInstanceRow, catalog: { defaultTransportConfig: unknown }): string => {
  const transport = resolveInstanceTransport(instance, catalog)
  if (transport.transport !== 'http' && transport.transport !== 'sse') return changed()
  return transport.url
}

export type PreparedAppOAuthClient = {
  instance: McpInstanceRow
  transportUrl: string
  authConfig: unknown
  binding: OAuthClientBinding
  clientSecretRequired: boolean
}

/** Live authority precedes discovery; no client material is accepted by this read. */
export const prepareAppOAuthClient = async (ctx: AppConnectContext,
  connectionId: string,
): Promise<PreparedAppOAuthClient> => {
  if (ctx.actorContext.actor.actorType !== 'user') return refuse()
  const instance = await getInstance(ctx.prisma, ctx.actorContext.tenant.organizationId, connectionId)
  if (!instance || !await canManageAppConnectionScope(ctx, instance.scopeType, instance.scopeId)) return refuse()
  await captureOAuthAuthority(ctx.prisma, ctx.actorContext, instance)
  if (await isManagedIntegrationCatalogEntry(ctx.prisma, instance.catalogEntryId)) return refuse()
  const catalog = await getCatalogEntry(ctx.prisma, ctx.actorContext.tenant.organizationId, instance.catalogEntryId)
  if (!catalog || catalog.authMethod !== 'oauth2') return refuse()
  const config = ensureAuthConfigMatchesMethod(catalog.authMethod, catalog.authConfig) as McpOAuth2AuthConfig
  const transportUrl = endpoint(instance, catalog)
  let binding: OAuthClientBinding
  let clientSecretRequired = true
  if (config.authorizationUrl && config.tokenUrl
    && (config.clientId || config.clientSource === 'operator_or_instance')) {
    binding = { issuer: new URL(config.tokenUrl).origin, authorizationEndpoint: config.authorizationUrl,
      tokenEndpoint: config.tokenUrl }
  } else {
    const discovered = await discoverOAuthServerConfig(transportUrl, {
      ...ctx.oauth.discovery, resolveHost: ctx.oauth.resolveHost ?? ctx.oauth.discovery?.resolveHost,
    })
    if (!discovered) throw new AppConnectError(APP_CONNECT_ERROR_CODES.OAUTH_DISCOVERY_FAILED,
      'We could not work out how this app signs in.')
    binding = { issuer: discovered.issuer, authorizationEndpoint: discovered.authorizationEndpoint,
      tokenEndpoint: discovered.tokenEndpoint, resource: discovered.resource }
    clientSecretRequired = discovered.clientSecretRequired ?? false
  }
  for (const url of [binding.authorizationEndpoint, binding.tokenEndpoint]) {
    await assertMcpUrlSafe(url, { resolveHost: ctx.oauth.resolveHost ?? ctx.oauth.discovery?.resolveHost })
  }
  return { instance, transportUrl, authConfig: catalog.authConfig, binding, clientSecretRequired }
}

/** One vault writer for Apps and agent cards; joins their existing transaction and attempt locks. */
export const writeAppOAuthClient = async (tx: Prisma.TransactionClient, ctx: AppConnectContext,
  prepared: PreparedAppOAuthClient, client: AppOAuthClientInput,
): Promise<void> => {
  if (!ctx.oauth.secretStore) return changed()
  if (prepared.clientSecretRequired && !client.clientSecret) throw new OAuthClientRequiredError()
  await tx.$queryRaw`SELECT id FROM mcp_server_instances WHERE id = ${prepared.instance.id}::uuid FOR UPDATE`
  const current = await tx.mcpServerInstance.findUniqueOrThrow({ where: { id: prepared.instance.id } })
  if (current.organizationId !== ctx.actorContext.tenant.organizationId
    || current.catalogEntryId !== prepared.instance.catalogEntryId
    || current.scopeType !== prepared.instance.scopeType || current.scopeId !== prepared.instance.scopeId) return changed()
  const context = { ...ctx, prisma: tx as PrismaClient }
  if (!await canManageAppConnectionScope(context, current.scopeType, current.scopeId)) return refuse()
  const catalog = await getCatalogEntry(tx as PrismaClient, current.organizationId, current.catalogEntryId)
  if (!catalog || catalog.authMethod !== 'oauth2'
    || JSON.stringify(catalog.authConfig) !== JSON.stringify(prepared.authConfig)
    || endpoint(current as McpInstanceRow, catalog) !== prepared.transportUrl) return changed()
  if (await isManagedIntegrationCatalogEntry(tx as PrismaClient, current.catalogEntryId)) return refuse()
  const material = { accessToken: JSON.stringify({ ...client, binding: prepared.binding }) }
  const oauthClientRef = ctx.oauth.secretStore.putInTransaction
    ? await ctx.oauth.secretStore.putInTransaction(tx, material) : await ctx.oauth.secretStore.put(material)
  await tx.mcpServerInstance.update({ where: { id: current.id }, data: {
    transportConfig: { ...(current.transportConfig as Record<string, unknown>), oauthClientRef } as Prisma.InputJsonObject,
  } })
}

export const storeAppOAuthClient = async (ctx: AppConnectContext, connectionId: string,
  client: AppOAuthClientInput,
): Promise<void> => {
  const prepared = await prepareAppOAuthClient(ctx, connectionId)
  await ctx.prisma.$transaction(tx => writeAppOAuthClient(tx, ctx, prepared, client))
}

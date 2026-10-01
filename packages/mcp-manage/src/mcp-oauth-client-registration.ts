import type { Prisma, PrismaClient } from '@prisma/client'
import { freshTeamAuthority } from '@nessie/runtime'
import { getAuthControl, TeamScopeError } from '@nessie/db'
import { OAuthDiscoveryError, registerDynamicClient, type OAuthDiscoveryOptions,
  type OAuthServerConfig } from './oauth-discovery.js'
import { MCP_OAUTH_ERROR_CODES, McpOAuthError } from './mcp-oauth-errors.js'
import type { SecretStore } from './mcp-oauth.js'
import { captureOAuthOriginal } from './mcp-oauth-state.js'
import { createOriginalTeamMcpFetch } from './mcp-security.js'

// ─── Dynamic client persistence ─────────────────────────────────────────────

/**
 * Find or register the original Team's OAuth client for an authorization
 * server. Clients are public (`token_endpoint_auth_method: none`, PKCE) and
 * shared by instances in this Team that talk to the same issuer. A client
 * registered for a different callback URL (e.g. the deployment moved hosts)
 * is re-registered.
 */
export const ensureDynamicClient = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    config: OAuthServerConfig
    redirectUri: string
    secretStore?: SecretStore
    discovery?: OAuthDiscoveryOptions
  },
): Promise<{ clientId: string; clientSecretRef: string | null }> => {
  await captureOAuthOriginal()
  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== input.organizationId) throw new TeamScopeError()
  const existing = await prisma.mcpOAuthClient.findUnique({
    where: {
      organizationId_teamId_issuer: {
        organizationId: input.organizationId, teamId: authority.scope.teamId,
        issuer: input.config.issuer,
      },
    },
  })
  if (existing && existing.redirectUris.includes(input.redirectUri)) {
    await freshTeamAuthority()
    return { clientId: existing.clientId, clientSecretRef: existing.clientSecretRef }
  }
  if (!input.config.registrationEndpoint) {
    throw new McpOAuthError(
      MCP_OAUTH_ERROR_CODES.REGISTRATION_FAILED,
      'Authorization server does not support dynamic client registration; '
        + 'configure a static OAuth client on the catalog entry instead',
    )
  }

  let registration
  try {
    await freshTeamAuthority()
    const fetchImpl = await createOriginalTeamMcpFetch(input.discovery)
    registration = await registerDynamicClient(
      {
        registrationEndpoint: input.config.registrationEndpoint,
        redirectUris: [input.redirectUri],
        clientName: 'Nessie',
      },
      { ...input.discovery, fetchImpl },
    )
  } catch (error) {
    if (error instanceof TeamScopeError) throw error
    throw new McpOAuthError(
      error instanceof OAuthDiscoveryError && error.status === 403
        ? MCP_OAUTH_ERROR_CODES.CLIENT_APPROVAL_REQUIRED
        : MCP_OAUTH_ERROR_CODES.REGISTRATION_FAILED,
      'The original Team OAuth client could not be registered.',
    )
  }

  await freshTeamAuthority()
  // A public client shouldn't get a secret, but when a server issues one
  // anyway it must survive only encrypted behind a ref.
  const clientSecretRef =
    registration.clientSecret && input.secretStore
      ? await input.secretStore.put({ accessToken: registration.clientSecret })
      : null

  await freshTeamAuthority()
  const row = await prisma.mcpOAuthClient.upsert({
    where: {
      organizationId_teamId_issuer: {
        organizationId: input.organizationId, teamId: authority.scope.teamId,
        issuer: input.config.issuer,
      },
    },
    create: {
      organizationId: input.organizationId, teamId: authority.scope.teamId, dataKind: 'TEAM_CLIENT',
      issuer: input.config.issuer,
      clientId: registration.clientId,
      clientSecretRef,
      redirectUris: [input.redirectUri],
      metadata: registration.raw as Prisma.InputJsonValue,
    },
    update: {
      clientId: registration.clientId,
      clientSecretRef,
      redirectUris: [input.redirectUri],
      metadata: registration.raw as Prisma.InputJsonValue,
    },
  })
  if (clientSecretRef) {
    await getAuthControl().publishMcpTeamClientSecret((await freshTeamAuthority()).control,
      { secretRef: clientSecretRef, clientId: row.id })
  }
  await freshTeamAuthority()
  return { clientId: row.clientId, clientSecretRef: row.clientSecretRef }
}

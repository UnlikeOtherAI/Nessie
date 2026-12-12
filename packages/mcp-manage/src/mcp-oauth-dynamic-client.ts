import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'

import { MCP_OAUTH_ERROR_CODES, McpOAuthError } from './mcp-oauth-errors.js'
import type { SecretStore } from './mcp-oauth.js'
import type { OAuthClientStrategy } from './oauth-client-resolution.js'
import {
  OAuthDiscoveryError,
  registerDynamicClient,
  type OAuthDiscoveryOptions,
  type OAuthServerConfig,
} from './oauth-discovery.js'

// ─── Dynamic client persistence ─────────────────────────────────────────────

/**
 * Find or register the organization's OAuth client for an authorization
 * server. Clients are public (`token_endpoint_auth_method: none`, PKCE) and
 * shared by every instance in the org that talks to the same issuer. A client
 * registered for a different callback URL (e.g. the deployment moved hosts)
 * is re-registered.
 */
type StoredMcpOAuthClient = {
  id: string
  clientId: string
  clientSecretRef: string | null
  redirectUris: string[]
  metadata: Prisma.JsonValue
}

const parseMcpOAuthClient = (payload: Prisma.JsonValue | null | undefined): StoredMcpOAuthClient | null => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const o = payload as Record<string, unknown>
  if (typeof o.clientId !== 'string') return null
  return {
    id: typeof o.id === 'string' ? o.id : '',
    clientId: o.clientId,
    clientSecretRef: typeof o.clientSecretRef === 'string' ? o.clientSecretRef : null,
    redirectUris: Array.isArray(o.redirectUris) ? o.redirectUris.filter((u): u is string => typeof u === 'string') : [],
    metadata: (o.metadata ?? {}) as Prisma.JsonValue,
  }
}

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
  const receiptKey = {
    scopeKind_scopeId_operationKey: {
      scopeKind: OPERATION_RECEIPT_SCOPE.MCP_OAUTH_CLIENT,
      scopeId: input.organizationId,
      operationKey: input.config.issuer,
    },
  }
  const existingRow = await prisma.operationReceipt.findUnique({
    where: receiptKey,
    select: { payload: true },
  })
  const existing = parseMcpOAuthClient(existingRow?.payload)
  if (existing && existing.redirectUris.includes(input.redirectUri)) {
    return { clientId: existing.clientId, clientSecretRef: existing.clientSecretRef }
  }
  if (!input.config.registrationEndpoint) {
    if (existing) {
      // Can't re-register; reuse and hope the provider accepts the redirect.
      return { clientId: existing.clientId, clientSecretRef: existing.clientSecretRef }
    }
    // No registration and no client yet: the person registers their own app at
    // the vendor and enters it (`needs_client`), as for a static entry.
    throw new McpOAuthError('oauth_needs_client',
      'This authorization server does not register clients; this app needs your own OAuth client.')
  }

  let registration
  try {
    registration = await registerDynamicClient(
      {
        registrationEndpoint: input.config.registrationEndpoint,
        redirectUris: [input.redirectUri],
        clientName: 'Nessie',
      },
      input.discovery,
    )
  } catch (error) {
    throw new McpOAuthError(
      error instanceof OAuthDiscoveryError && error.status === 403
        ? MCP_OAUTH_ERROR_CODES.CLIENT_APPROVAL_REQUIRED
        : MCP_OAUTH_ERROR_CODES.REGISTRATION_FAILED,
      error instanceof Error ? error.message : String(error),
    )
  }

  // A public client shouldn't get a secret, but when a server issues one
  // anyway it must survive only encrypted behind a ref.
  const clientSecretRef =
    registration.clientSecret && input.secretStore
      ? await input.secretStore.put({ accessToken: registration.clientSecret })
      : null

  const payload = {
    id: existing?.id || randomUUID(),
    clientId: registration.clientId,
    clientSecretRef,
    redirectUris: [input.redirectUri],
    metadata: registration.raw as Prisma.InputJsonValue,
  }
  await prisma.operationReceipt.upsert({
    where: receiptKey,
    create: {
      scopeKind: OPERATION_RECEIPT_SCOPE.MCP_OAUTH_CLIENT,
      scopeId: input.organizationId,
      operationKey: input.config.issuer,
      organizationId: input.organizationId,
      payload,
    },
    update: { payload },
  })
  return { clientId: registration.clientId, clientSecretRef }
}

/**
 * Turn a resolved strategy into the (clientId, clientSecretRef) pair the state
 * record carries. A secret we are handed in plaintext goes into the encrypted
 * vault first: `mcp_oauth_states.payload` is ordinary application data and
 * must never hold credential material.
 */
export const clientForStrategy = async (
  prisma: PrismaClient,
  strategy: OAuthClientStrategy,
  context: {
    organizationId: string
    config: OAuthServerConfig
    redirectUri: string
    secretStore?: SecretStore
    discovery?: OAuthDiscoveryOptions
  },
): Promise<{ clientId: string; clientSecretRef: string | null }> => {
  switch (strategy.source) {
    case 'dynamic_registration':
      return ensureDynamicClient(prisma, context)
    case 'client_id_metadata_document':
      // The document's URL is the whole identity — nothing registered, no secret.
      return { clientId: strategy.clientId, clientSecretRef: null }
    case 'pre_registered':
    case 'operator': {
      if (!strategy.clientSecret) {
        return { clientId: strategy.clientId, clientSecretRef: null }
      }
      if (!context.secretStore) {
        throw new McpOAuthError(
          MCP_OAUTH_ERROR_CODES.REGISTRATION_FAILED,
          'A client secret is configured for this authorization server but no '
            + 'secret store is available to hold it',
        )
      }
      return {
        clientId: strategy.clientId,
        clientSecretRef: await context.secretStore.put({
          accessToken: strategy.clientSecret,
        }),
      }
    }
  }
}

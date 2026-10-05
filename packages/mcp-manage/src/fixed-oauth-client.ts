import { z } from 'zod'
import type { McpOAuth2AuthConfig } from '@nessie/schemas'
import { findOperatorOAuthClient, type OAuthClientResolutionConfig } from './oauth-client-resolution.js'
import { McpOAuthError, MCP_OAUTH_ERROR_CODES } from './mcp-oauth-errors.js'
import type { SecretStore } from './mcp-oauth.js'
import type { SecretResolver } from './secret-resolver.js'

const OwnClientSchema = z.object({ clientId: z.string().min(1), clientSecret: z.string().min(1) }).strict()

/** Instance app material is sealed; state carries only a fresh opaque secret reference. */
export const resolveFixedOAuthClient = async (input: {
  config: McpOAuth2AuthConfig
  tokenUrl: string
  transportConfig: unknown
  clientResolution?: OAuthClientResolutionConfig
  secretStore?: SecretStore
  secretResolver?: SecretResolver
}): Promise<{ clientId: string; clientSecretRef?: string }> => {
  const overrides = input.transportConfig as Record<string, unknown>
  const ownRef = typeof overrides['oauthClientRef'] === 'string' ? overrides['oauthClientRef'] : null
  const ownRaw = ownRef && input.secretResolver ? await input.secretResolver.resolve(ownRef) : null
  const own = ownRaw ? OwnClientSchema.parse(JSON.parse(ownRaw)) : null
  const operator = input.config.clientSource === 'operator_or_instance'
    ? findOperatorOAuthClient(input.clientResolution?.operatorClients, new URL(input.tokenUrl).origin) : null
  const clientId = own?.clientId ?? input.config.clientId ?? operator?.clientId
  const clientSecret = own?.clientSecret ?? input.config.clientSecret ?? operator?.clientSecret
  if (!clientId) throw new McpOAuthError('oauth_needs_client', 'This app needs your own OAuth client.')
  const clientSecretRef = clientSecret && input.secretStore
    ? await input.secretStore.put({ accessToken: clientSecret }) : undefined
  if (clientSecret && !clientSecretRef && !input.config.clientId) {
    throw new McpOAuthError(MCP_OAUTH_ERROR_CODES.REGISTRATION_FAILED,
      'No encrypted client secret store is available.')
  }
  return { clientId, clientSecretRef }
}

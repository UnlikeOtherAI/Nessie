import type { McpOAuth2AuthConfig } from '@nessie/schemas'
import { findOperatorOAuthClient, type OAuthClientResolutionConfig } from './oauth-client-resolution.js'
import { McpOAuthError, MCP_OAUTH_ERROR_CODES } from './mcp-oauth-errors.js'
import type { SecretStore } from './mcp-oauth.js'
import type { SecretResolver } from './secret-resolver.js'
import { readInstanceOAuthClient } from './instance-oauth-client.js'
import { OAuthClientRequiredError } from './mcp-oauth-errors.js'

/** Instance app material is sealed; state carries only a fresh opaque secret reference. */
export const resolveFixedOAuthClient = async (input: {
  config: McpOAuth2AuthConfig
  tokenUrl: string
  transportConfig: unknown
  clientResolution?: OAuthClientResolutionConfig
  secretStore?: SecretStore
  secretResolver?: SecretResolver
}): Promise<{ clientId: string; clientSecretRef?: string }> => {
  const own = await readInstanceOAuthClient(input.transportConfig, input.secretResolver, {
    issuer: new URL(input.tokenUrl).origin, authorizationEndpoint: input.config.authorizationUrl!,
    tokenEndpoint: input.tokenUrl,
  }, true)
  const operator = input.config.clientSource === 'operator_or_instance'
    ? findOperatorOAuthClient(input.clientResolution?.operatorClients, new URL(input.tokenUrl).origin) : null
  const clientId = own?.clientId ?? input.config.clientId ?? operator?.clientId
  const clientSecret = own?.clientSecret ?? input.config.clientSecret ?? operator?.clientSecret
  if (!clientId) throw new OAuthClientRequiredError()
  const clientSecretRef = clientSecret && input.secretStore
    ? await input.secretStore.put({ accessToken: clientSecret }) : undefined
  if (clientSecret && !clientSecretRef) {
    throw new McpOAuthError(MCP_OAUTH_ERROR_CODES.REGISTRATION_FAILED,
      'No encrypted client secret store is available.')
  }
  return { clientId, clientSecretRef }
}

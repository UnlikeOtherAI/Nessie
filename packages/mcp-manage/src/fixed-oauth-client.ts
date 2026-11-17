import { z } from 'zod'
import type { McpOAuth2AuthConfig } from '@nessie/schemas'
import { findOperatorOAuthClient, type OAuthClientResolutionConfig } from './oauth-client-resolution.js'
import { McpOAuthError, MCP_OAUTH_ERROR_CODES } from './mcp-oauth-errors.js'
import type { SecretStore } from './mcp-oauth.js'
import type { SecretResolver } from './secret-resolver.js'

/**
 * A person's own OAuth client, sealed behind the instance's `oauthClientRef`.
 * For an app at the customer's own address it also names where it was made:
 * a client registered in one Zendesk account signs in only there.
 */
const OwnClientSchema = z.object({
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  connectionFields: z.record(z.string(), z.string()).optional(),
}).strict()
export type OwnOAuthClient = z.infer<typeof OwnClientSchema>

/** The instance's own client, when it has one. */
export const readOwnOAuthClient = async (
  transportConfig: unknown,
  secretResolver: SecretResolver | undefined,
): Promise<OwnOAuthClient | null> => {
  const overrides = (transportConfig ?? {}) as Record<string, unknown>
  const ownRef = typeof overrides['oauthClientRef'] === 'string' ? overrides['oauthClientRef'] : null
  const ownRaw = ownRef && secretResolver ? await secretResolver.resolve(ownRef) : null
  return ownRaw ? OwnClientSchema.parse(JSON.parse(ownRaw)) : null
}

/** Instance app material is sealed; state carries only a fresh opaque secret reference. */
export const resolveFixedOAuthClient = async (input: {
  config: McpOAuth2AuthConfig
  /**
   * The operator-client key: the token address's origin as the catalogue
   * writes it, which for an app at the customer's own address is the template
   * (`https://{subdomain}.zendesk.com`), so one operator client serves every
   * account of a vendor that issues one global client.
   */
  operatorIssuer: string
  own: OwnOAuthClient | null
  clientResolution?: OAuthClientResolutionConfig
  secretStore?: SecretStore
}): Promise<{ clientId: string; clientSecretRef?: string }> => {
  const operator = input.config.clientSource === 'operator_or_instance'
    ? findOperatorOAuthClient(input.clientResolution?.operatorClients, input.operatorIssuer) : null
  const clientId = input.own?.clientId ?? input.config.clientId ?? operator?.clientId
  const clientSecret = input.own?.clientSecret ?? input.config.clientSecret ?? operator?.clientSecret
  if (!clientId) throw new McpOAuthError('oauth_needs_client', 'This app needs your own OAuth client.')
  const clientSecretRef = clientSecret && input.secretStore
    ? await input.secretStore.put({ accessToken: clientSecret }) : undefined
  if (clientSecret && !clientSecretRef) {
    throw new McpOAuthError(MCP_OAUTH_ERROR_CODES.REGISTRATION_FAILED,
      'No encrypted client secret store is available.')
  }
  return { clientId, clientSecretRef }
}

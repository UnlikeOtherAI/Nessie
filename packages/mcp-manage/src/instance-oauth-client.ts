import { z } from 'zod'
import type { SecretResolver } from './secret-resolver.js'
import { OAuthClientRequiredError } from './mcp-oauth-errors.js'

export type OAuthClientBinding = {
  issuer: string
  authorizationEndpoint: string
  tokenEndpoint: string
  resource?: string
}

const BindingSchema = z.object({ issuer: z.string(), authorizationEndpoint: z.string(),
  tokenEndpoint: z.string(), resource: z.string().optional() }).strict()
const ClientSchema = z.object({ clientId: z.string().min(1), clientSecret: z.string().min(1).optional(),
  binding: BindingSchema.optional() }).strict()

export const instanceOAuthClientRef = (config: unknown): string | null => {
  const ref = (config as Record<string, unknown> | null)?.oauthClientRef
  return typeof ref === 'string' ? ref : null
}

/** Read only for the exact vetted authorization server, before its secret can leave Nessie. */
export const readInstanceOAuthClient = async (config: unknown, resolver: SecretResolver | undefined,
  binding: OAuthClientBinding, allowUnboundFixedClient = false,
): Promise<{ clientId: string; clientSecret?: string } | null> => {
  const ref = instanceOAuthClientRef(config)
  if (!ref) return null
  const raw = resolver ? await resolver.resolve(ref) : null
  if (!raw) throw new OAuthClientRequiredError()
  let parsed: z.infer<typeof ClientSchema>
  try { parsed = ClientSchema.parse(JSON.parse(raw)) } catch { throw new OAuthClientRequiredError() }
  if (!parsed.binding && !allowUnboundFixedClient) throw new OAuthClientRequiredError()
  if (parsed.binding && (parsed.binding.issuer !== binding.issuer
    || parsed.binding.authorizationEndpoint !== binding.authorizationEndpoint
    || parsed.binding.tokenEndpoint !== binding.tokenEndpoint || parsed.binding.resource !== binding.resource)) {
    throw new OAuthClientRequiredError()
  }
  return { clientId: parsed.clientId, ...(parsed.clientSecret ? { clientSecret: parsed.clientSecret } : {}) }
}

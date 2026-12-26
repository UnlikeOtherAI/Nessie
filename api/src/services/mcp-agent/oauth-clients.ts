import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { AgentOAuthClient, PrismaClient } from '@prisma/client'
import { z } from 'zod'

/**
 * OAuth clients of the MCP endpoint, registered dynamically (RFC 7591).
 *
 * ChatGPT, Claude and Claude Code each register themselves the first time a
 * person adds Nessie, which is what lets them connect without anybody arranging
 * a client id in advance. Registration is open because it grants nothing: the
 * only thing it decides is where a later authorization may send its code, and a
 * code is minted only when a signed-in person allows that program on the
 * consent screen — which names the redirect host beside the program's own,
 * unverified, name.
 */

export const OAUTH_AUTH_METHODS = ['none', 'client_secret_post', 'client_secret_basic'] as const
export type OAuthAuthMethod = (typeof OAUTH_AUTH_METHODS)[number]

/** The grants a registered client may use. The device grant has its own endpoint. */
export const OAUTH_CLIENT_GRANT_TYPES = ['authorization_code', 'refresh_token'] as const

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * A redirect URI this server will send a code to: https anywhere, or http on a
 * loopback host for a CLI that listens locally (Claude Code). Nothing else —
 * the MCP authorization profile allows exactly these, and a custom scheme or a
 * plain-http remote host would hand a code to whoever can intercept it.
 */
export const isAcceptableRedirectUri = (value: string): boolean => {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.hash || url.username || url.password) return false
  if (url.protocol === 'https:') return true
  return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)
}

const RegistrationSchema = z.object({
  client_name: z.string().trim().min(1).max(120).optional(),
  client_uri: z.string().url().max(2048).optional(),
  grant_types: z.array(z.string()).optional(),
  redirect_uris: z.array(z.string().max(2048)).min(1).max(10),
  response_types: z.array(z.string()).optional(),
  // RFC 7591 §2: absent means `client_secret_basic`.
  token_endpoint_auth_method: z.string().optional(),
}).passthrough()

export type RegisteredClient = {
  client: AgentOAuthClient
  /** Only for a confidential client, and only in the registration response. */
  clientSecret?: string
}

export type RegistrationRefusal = {
  error: 'invalid_client_metadata' | 'invalid_redirect_uri'
  error_description: string
}

const hashClientSecret = (secret: string): string =>
  createHash('sha256').update(secret).digest('hex')

export const registerAgentOAuthClient = async (
  prisma: PrismaClient,
  body: unknown,
): Promise<RegisteredClient | RegistrationRefusal> => {
  const parsed = RegistrationSchema.safeParse(body)
  if (!parsed.success) {
    return {
      error: 'invalid_client_metadata',
      error_description: 'redirect_uris must be a list of one to ten URIs.',
    }
  }
  const metadata = parsed.data

  const refused = metadata.redirect_uris.find((uri) => !isAcceptableRedirectUri(uri))
  if (refused !== undefined) {
    return {
      error: 'invalid_redirect_uri',
      error_description: 'Each redirect URI must be https, or http on localhost.',
    }
  }

  const method = metadata.token_endpoint_auth_method ?? 'client_secret_basic'
  if (!(OAUTH_AUTH_METHODS as readonly string[]).includes(method)) {
    return {
      error: 'invalid_client_metadata',
      error_description: `token_endpoint_auth_method must be one of ${OAUTH_AUTH_METHODS.join(', ')}.`,
    }
  }
  // A client that cannot use the authorization-code grant has nothing to do
  // here; any other grant it lists is replaced, as RFC 7591 §3.2.1 allows.
  if (metadata.grant_types && !metadata.grant_types.includes('authorization_code')) {
    return {
      error: 'invalid_client_metadata',
      error_description: 'grant_types must include authorization_code.',
    }
  }
  if (metadata.response_types && !metadata.response_types.includes('code')) {
    return {
      error: 'invalid_client_metadata',
      error_description: 'response_types must include code.',
    }
  }

  const clientSecret = method === 'none' ? undefined : randomBytes(32).toString('base64url')
  const client = await prisma.agentOAuthClient.create({
    data: {
      // A program that gives no name is shown by the host it redirects to,
      // which is at least a fact rather than a claim.
      clientName: metadata.client_name ?? new URL(metadata.redirect_uris[0]!).host,
      ...(metadata.client_uri?.startsWith('https://') ? { clientUri: metadata.client_uri } : {}),
      ...(clientSecret ? { clientSecretHash: hashClientSecret(clientSecret) } : {}),
      redirectUris: metadata.redirect_uris,
      tokenEndpointAuthMethod: method,
    },
  })
  return { client, ...(clientSecret ? { clientSecret } : {}) }
}

/** The registration response, RFC 7591 §3.2.1. */
export const registrationResponse = (registered: RegisteredClient): Record<string, unknown> => ({
  client_id: registered.client.id,
  client_id_issued_at: Math.floor(registered.client.createdAt.getTime() / 1000),
  client_name: registered.client.clientName,
  ...(registered.client.clientUri ? { client_uri: registered.client.clientUri } : {}),
  grant_types: [...OAUTH_CLIENT_GRANT_TYPES],
  redirect_uris: registered.client.redirectUris,
  response_types: ['code'],
  token_endpoint_auth_method: registered.client.tokenEndpointAuthMethod,
  ...(registered.clientSecret
    ? { client_secret: registered.clientSecret, client_secret_expires_at: 0 }
    : {}),
})

const isUuid = (value: string): boolean => z.string().uuid().safeParse(value).success

/** A registered client by id, or null for anything that is not one. */
export const findAgentOAuthClient = async (
  prisma: PrismaClient,
  clientId: string,
): Promise<AgentOAuthClient | null> =>
  isUuid(clientId)
    ? prisma.agentOAuthClient.findUnique({ where: { id: clientId } })
    : null

/**
 * The client credentials a token or revocation request presents: HTTP Basic
 * (`client_secret_basic`) or body fields (`client_secret_post`, or a public
 * client's bare `client_id`).
 */
export const presentedClientCredentials = (
  authorization: string | undefined,
  body: Record<string, unknown>,
): { clientId: string | null; clientSecret: string | null } => {
  if (authorization?.startsWith('Basic ')) {
    const decoded = Buffer.from(authorization.slice('Basic '.length), 'base64').toString('utf8')
    const separator = decoded.indexOf(':')
    if (separator > 0) {
      // RFC 6749 §2.3.1: both halves are form-urlencoded inside the header.
      try {
        return {
          clientId: decodeURIComponent(decoded.slice(0, separator)),
          clientSecret: decodeURIComponent(decoded.slice(separator + 1)),
        }
      } catch {
        return { clientId: null, clientSecret: null }
      }
    }
  }
  return {
    clientId: typeof body.client_id === 'string' ? body.client_id : null,
    clientSecret: typeof body.client_secret === 'string' ? body.client_secret : null,
  }
}

/**
 * Authenticate the client at the token or revocation endpoint.
 *
 * A confidential client must present its secret, by either method; a public
 * client proves nothing here and relies on PKCE, which is why the
 * authorization-code exchange verifies the code verifier for every client.
 */
export const authenticateAgentOAuthClient = async (
  prisma: PrismaClient,
  presented: { clientId: string | null; clientSecret: string | null },
): Promise<AgentOAuthClient | null> => {
  if (!presented.clientId) return null
  const client = await findAgentOAuthClient(prisma, presented.clientId)
  if (!client) return null
  if (client.tokenEndpointAuthMethod === 'none') return client
  if (!presented.clientSecret || !client.clientSecretHash) return null
  const expected = Buffer.from(client.clientSecretHash, 'hex')
  const actual = Buffer.from(hashClientSecret(presented.clientSecret), 'hex')
  return timingSafeEqual(expected, actual) ? client : null
}

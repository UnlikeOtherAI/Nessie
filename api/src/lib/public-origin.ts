import type { FastifyRequest } from 'fastify'
import { CHATGPT_MCP_PATH, matchesMcpAudience } from '../services/mcp-agent/resource.js'

import type { AppConfig } from './server-context.js'

/**
 * The one place a server-generated public URL (OAuth callback, dynamic client
 * registration redirect) may derive its origin from.
 *
 * Origin resolution order:
 *  1. The configured `api.publicUrl` — the deployment's declared public origin
 *     of the API. This is the only acceptable source in production: it is set
 *     by the operator, not by the request, so a hostile Host or
 *     X-Forwarded-* header cannot steer a callback elsewhere.
 *  2. Local/dev mode with no configured public URL — fall back to Fastify's
 *     trust-proxy-scoped `request.protocol` / `request.hostname`. These honour
 *     forwarded host and protocol only when the immediate socket peer is
 *     trusted (`createFastifyTrustProxyConfig`).
 *
 * Raw `x-forwarded-proto` / `x-forwarded-host` / `host` header reads are
 * banned outside the trust-proxy plumbing by ESLint (`no-restricted-syntax`
 * in the root config); this module reads only the trust-scoped getters.
 */

export class PublicOriginConfigError extends Error {
  readonly code = 'PUBLIC_ORIGIN_NOT_CONFIGURED'
}

/**
 * Extract just the `protocol://host` of a URL. `new URL().origin` already
 * normalizes case, strips default ports, drops any path/credentials, and
 * rejects malformed input — exactly the invariants a redirect URI needs.
 */
export const toPublicOrigin = (url: string): string | null => {
  try {
    const { origin } = new URL(url)
    return origin === 'null' ? null : origin
  } catch {
    return null
  }
}

/**
 * Resolve the public origin for server-minted absolute URLs.
 *
 * Throws `PublicOriginConfigError` when the origin cannot be determined
 * safely (a hosted/selfHosted deployment with no `api.publicUrl`, or an
 * unparsable configured URL). Callers must surface this as a configuration
 * error rather than silently trusting request-derived values — dynamic
 * client registration turns a steered origin into a *persisted* wrong
 * redirect URI, so it is worse than cosmetic.
 */
export const resolvePublicOrigin = (
  request: Pick<FastifyRequest, 'protocol' | 'hostname'>,
  config: Pick<AppConfig, 'mode' | 'api'>,
): string => {
  if (config.api.publicUrl) {
    const origin = toPublicOrigin(config.api.publicUrl)
    if (origin) return origin
    throw new PublicOriginConfigError(
      `api.publicUrl (${config.api.publicUrl}) is not a valid http(s) URL; `
        + 'set NESSIE_API_PUBLIC_URL to the deployment public origin '
        + '(e.g. https://api.example.com)',
    )
  }
  if (config.mode !== 'local') {
    throw new PublicOriginConfigError(
      `api.publicUrl is required when NESSIE_MODE=${config.mode}: `
        + 'OAuth callback and registration origins must come from operator '
        + 'config, never from request headers. Set NESSIE_API_PUBLIC_URL to '
        + 'the public origin of this API (e.g. https://api.example.com)',
    )
  }
  return `${request.protocol}://${request.hostname}`
}

/**
 * The same resolution for callers where a missing origin is not fatal — a
 * value the response merely advertises, rather than a URL a third party will
 * be redirected to. An unconfigured deployment gets `null` and advertises
 * nothing; a *misconfigured* one still throws, because a declared-but-invalid
 * `api.publicUrl` is an operator error either way.
 */
export const resolveOptionalPublicOrigin = (
  request: Pick<FastifyRequest, 'protocol' | 'hostname'>,
  config: Pick<AppConfig, 'mode' | 'api'>,
): string | null => {
  if (!config.api.publicUrl && config.mode !== 'local') return null
  return resolvePublicOrigin(request, config)
}

/**
 * Every origin this deployment's MCP endpoint answers at: the API's own, then
 * the operator's `NESSIE_MCP_ALIAS_ORIGINS` (`https://nessie.works` proxies
 * `/mcp` to it). An RFC 8707 `resource` naming any of them names this server.
 */
export const mcpResourceOrigins = (
  request: Pick<FastifyRequest, 'protocol' | 'hostname'>,
  config: Pick<AppConfig, 'mode' | 'api'>,
): string[] => [resolvePublicOrigin(request, config), ...(config.api.mcpAliasOrigins ?? [])]

/**
 * The origin a client reached the MCP endpoint through, which is the resource
 * it was given and the one RFC 9728 has the server name back: a configured
 * alias when the request came in on one, else the API's own public origin.
 *
 * Read from the trust-proxy-scoped getters, and only ever matched against the
 * operator's list, so a forged Host can choose between configured origins of
 * this same server and nothing else.
 */
export const resolveMcpResourceOrigin = (
  request: Pick<FastifyRequest, 'protocol' | 'host' | 'hostname'>,
  config: Pick<AppConfig, 'mode' | 'api'>,
): string => {
  const reached = toPublicOrigin(`${request.protocol}://${request.host}`)
  if (reached && config.api.mcpAliasOrigins?.includes(reached)) return reached
  return resolvePublicOrigin(request, config)
}

export const credentialMatchesMcpRoute = (
  request: FastifyRequest,
  config: Pick<AppConfig, 'mode' | 'api'>,
  credential: { resourceOrigin: string | null; resourceTeamId: string | null },
): boolean => {
  const chatgpt = request.routeOptions.url === CHATGPT_MCP_PATH
  const teamId = (request.params as { teamId?: string })?.teamId
  if (credential.resourceTeamId && teamId !== credential.resourceTeamId) return false
  if (!credential.resourceOrigin) return !chatgpt
  const origin = resolveMcpResourceOrigin(request, config)
  return matchesMcpAudience(credential.resourceOrigin, chatgpt ? origin + CHATGPT_MCP_PATH : origin)
}

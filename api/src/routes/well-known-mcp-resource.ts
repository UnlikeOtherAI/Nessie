import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { AgentAccessScope } from '@prisma/client'

import { resolveMcpResourceOrigin, resolvePublicOrigin } from '../lib/public-origin.js'
import { sendApiError } from '../lib/api.js'
import { NESSIE_MCP_SERVER } from '../mcp/server-identity.js'
import { CHATGPT_MCP_PATH, CHATGPT_MCP_SCOPES } from '../services/mcp-agent/resource.js'
import { OAUTH_ANY_SITE } from './mcp-agent-oauth.js'
import type { RouteDeps } from './types.js'

/**
 * Discovery for the MCP endpoint: the protected-resource document (RFC 9728)
 * and the authorization server's metadata (RFC 8414).
 *
 * An MCP client that hits `POST /mcp` without a credential gets a 401 whose
 * `WWW-Authenticate` names the first document; that names this origin as its
 * authorization server, whose metadata names the registration, authorization
 * and token endpoints. That chain is the whole of how ChatGPT, Claude and
 * Claude Code learn to sign in, so every link in it is derived here from the
 * one configured public origin rather than written out twice.
 *
 * The device grant is not part of the standard metadata — its start endpoint
 * takes the agent's name as JSON, which RFC 8628's form does not — so it keeps
 * its own clearly-named extension for the CLI agents that use it.
 *
 * Public by design: read before any credential exists, and nothing in it is
 * secret.
 */

// Derived, never retyped. A hand-written scope list once outlived the scope
// it named: `documents_publish` was retired and discovery kept advertising it,
// so a client doing exactly what it was told asked for a scope the server
// refuses. The enum is the one place scopes are defined.
const SCOPES = Object.keys(AgentAccessScope)
const chatgptMetadataPath = '/.well-known/oauth-protected-resource' + CHATGPT_MCP_PATH

const originOrRefuse = (
  request: FastifyRequest,
  reply: FastifyReply,
  config: RouteDeps['config'],
): string | null => {
  try {
    return resolvePublicOrigin(request, config)
  } catch {
    sendApiError(
      reply,
      500,
      'PUBLIC_ORIGIN_UNCONFIGURED',
      'This deployment has no public origin configured, so it cannot describe its MCP resource.',
    )
    return null
  }
}

export const registerWellKnownMcpResourceRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const { config } = deps

  const protectedResource = async (request: FastifyRequest, reply: FastifyReply) => {
    const origin = originOrRefuse(request, reply, config)
    if (!origin) return reply

    const teamId = routeParams(request.params)?.teamId
    const chatgpt = request.routeOptions.url === chatgptMetadataPath
    const resourcePath = chatgpt ? CHATGPT_MCP_PATH : teamId ? `/mcp/teams/${encodeURIComponent(teamId)}` : '/mcp'
    return reply
      .header('cache-control', 'public, max-age=3600')
      // The document differs by the host it was asked on (an alias names
      // itself as the resource), so a shared cache must key on it.
      .header('vary', 'Host, X-Forwarded-Host')
      .send({
        authorization_servers: [origin],
        bearer_methods_supported: ['header'],
        // The address the client was given, alias or not (RFC 9728 §3.3):
        // a client refuses metadata naming any other.
        resource: resolveMcpResourceOrigin(request, config) + resourcePath,
        // How a person connects a client, on the public site: what a
        // client shows someone who has just been sent here.
        resource_documentation: NESSIE_MCP_SERVER.websiteUrl,
        resource_name: 'Nessie',
        scopes_supported: chatgpt ? CHATGPT_MCP_SCOPES : SCOPES,
        ...(chatgpt ? {} : { 'x-nessie-device-authorization': {
          device_authorization_endpoint: `${origin}/mcp/auth/device`,
          grant_types_supported: ['urn:ietf:params:oauth:grant-type:device_code'],
          scopes_supported: SCOPES,
          token_endpoint: `${origin}/mcp/auth/token`,
        } }),
      })
  }

  // RFC 9728 §3.1: a client may ask at the root, or with the resource's path
  // appended; the MCP authorization profile has it try the second first.
  for (const path of [
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/mcp',
    chatgptMetadataPath,
    '/.well-known/oauth-protected-resource/mcp/teams/:teamId',
  ]) {
    app.get(path, { config: { cors: OAUTH_ANY_SITE, public: true } }, protectedResource)
  }

  app.get(
    '/.well-known/oauth-authorization-server',
    { config: { cors: OAUTH_ANY_SITE, public: true } },
    async (request, reply) => {
      const origin = originOrRefuse(request, reply, config)
      if (!origin) return reply

      return reply
        .header('cache-control', 'public, max-age=3600')
        .send({
          authorization_endpoint: `${origin}/mcp/oauth/authorize`,
          // RFC 9207: every authorization response carries `iss`, success and
          // error alike. ChatGPT keys its stable redirect URI on this.
          authorization_response_iss_parameter_supported: true,
          // The MCP authorization profile: a client must refuse a server that
          // does not list S256 here.
          code_challenge_methods_supported: ['S256'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          issuer: origin,
          registration_endpoint: `${origin}/mcp/oauth/register`,
          response_types_supported: ['code'],
          revocation_endpoint: `${origin}/mcp/oauth/revoke`,
          revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
          scopes_supported: SCOPES,
          service_documentation: NESSIE_MCP_SERVER.websiteUrl,
          token_endpoint: `${origin}/mcp/oauth/token`,
          token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
        })
    },
  )
}

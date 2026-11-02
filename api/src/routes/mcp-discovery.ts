import { createHash } from 'node:crypto'

import type { FastifyCorsOptions } from '@fastify/cors'
import { SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/sdk/types.js'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

import { resolveMcpResourceOrigin } from '../lib/public-origin.js'
import { sendApiError } from '../lib/api.js'
import { NESSIE_MCP_SERVER } from '../mcp/server-identity.js'
import type { RouteDeps } from './types.js'

/**
 * How an agent finds this MCP server before it has a URL for it.
 *
 * - `GET /.well-known/ai-catalog.json` — the domain's AI Catalog, which names
 *   the server's Server Card (MCP SEP-2127, `ext-server-card` docs/discovery.md).
 *   The public site serves the same catalog for `nessie.works`.
 * - `GET /mcp/server-card` — that card: identity, the streamable-HTTP URL and
 *   the protocol versions this server negotiates. The path is the one SEP-2127
 *   reserves, `<streamable-http-url>/server-card`. Tools are not listed; a
 *   client reads them from the live server.
 * - `GET /.well-known/glama.json` — Glama's ownership claim for this host
 *   (glama.ai/mcp/schemas/connector.json), when the deployment has one.
 * - `GET /.well-known/openai-apps-challenge` — the token OpenAI's plugin portal
 *   asks a publisher to serve, when the deployment has one configured.
 *
 * Every document is derived from the origin the request came through (the
 * public origin, or a configured alias such as `https://nessie.works`) and
 * from `NESSIE_MCP_SERVER`, the identity `initialize` reports, so a card
 * cannot describe a different server than the one a client then connects to.
 * Public, credential-free and cacheable by design.
 */

/** SEP-2127's CORS for a hosted card, used for the catalog too. */
const DISCOVERY_CORS: FastifyCorsOptions = {
  allowedHeaders: ['Content-Type', 'If-None-Match'],
  credentials: false,
  exposedHeaders: ['ETag'],
  maxAge: 86_400,
  methods: ['GET'],
  origin: '*',
}

const SERVER_CARD_SCHEMA = 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json'
const GLAMA_CONNECTOR_SCHEMA = 'https://glama.ai/mcp/schemas/connector.json'

/**
 * The domain a deployment publishes under: its API host without a leading
 * `api.` label. `api.nessie.works` publishes as `nessie.works`, the same
 * namespace its MCP Registry entry uses.
 */
export const publisherDomain = (origin: string): string =>
  new URL(origin).hostname.replace(/^api\./, '')

/** A reverse-DNS server name: `nessie.works` → `works.nessie/nessie`. */
export const serverCardName = (origin: string): string =>
  `${publisherDomain(origin).split('.').reverse().join('.')}/${NESSIE_MCP_SERVER.name}`

export const buildServerCard = (origin: string) => ({
  $schema: SERVER_CARD_SCHEMA,
  description: NESSIE_MCP_SERVER.description,
  icons: NESSIE_MCP_SERVER.icons,
  name: serverCardName(origin),
  remotes: [{
    supportedProtocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
    type: 'streamable-http' as const,
    url: `${origin}/mcp`,
  }],
  title: NESSIE_MCP_SERVER.title,
  version: NESSIE_MCP_SERVER.version,
  websiteUrl: NESSIE_MCP_SERVER.websiteUrl,
})

export const buildAiCatalog = (origin: string) => ({
  entries: [{
    identifier: `urn:air:${publisherDomain(origin)}:mcp:${NESSIE_MCP_SERVER.name}`,
    type: 'application/mcp-server-card+json',
    url: `${origin}/mcp/server-card`,
  }],
  specVersion: '1.0',
})

/** Answer a public JSON document with an entity tag, or 304 when the client already has it. */
const sendCacheable = (
  request: FastifyRequest,
  reply: FastifyReply,
  mediaType: string,
  document: unknown,
) => {
  const body = JSON.stringify(document)
  const etag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 27)}"`
  reply
    .header('cache-control', 'public, max-age=3600')
    .header('etag', etag)
    // An alias origin is described as itself, so the document varies by host.
    .header('vary', 'Host, X-Forwarded-Host')
  if (request.headers['if-none-match'] === etag) return reply.code(304).send()
  return reply.type(mediaType).send(body)
}

export const registerMcpDiscoveryRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { config } = deps
  const route = { config: { cors: DISCOVERY_CORS, public: true } }

  const withOrigin = (
    document: (origin: string) => unknown,
    mediaType: string,
  ) => async (request: FastifyRequest, reply: FastifyReply) => {
    let origin: string
    try {
      // The origin the request came through: `https://nessie.works/mcp`
      // proxied here is described as that address, not as the API's.
      origin = resolveMcpResourceOrigin(request, config)
    } catch {
      sendApiError(reply, 500, 'PUBLIC_ORIGIN_UNCONFIGURED',
        'This deployment has no public origin configured, so it cannot describe its MCP server.')
      return reply
    }
    return sendCacheable(request, reply, mediaType, document(origin))
  }

  for (const [path, handler] of [
    ['/.well-known/ai-catalog.json', withOrigin(buildAiCatalog, 'application/ai-catalog+json')],
    ['/mcp/server-card', withOrigin(buildServerCard, 'application/mcp-server-card+json')],
  ] as const) {
    app.get(path, route, handler)
    // A browser client sending If-None-Match preflights first.
    app.options(path, route, async (_request, reply) => reply.code(204).send())
  }

  app.get('/.well-known/openai-apps-challenge', { config: { public: true } }, async (_request, reply) => {
    const token = config.integrations.openAiAppsChallenge
    if (!token) return reply.code(404).type('text/plain').send('Not found')
    return reply.header('cache-control', 'no-cache').type('text/plain').send(token)
  })

  app.get('/.well-known/glama.json', { config: { public: true } }, async (_request, reply) => {
    const claim = config.integrations.glamaClaim
    if (!claim) return reply.code(404).type('text/plain').send('Not found')
    return reply.header('cache-control', 'no-cache').send({ $schema: GLAMA_CONNECTOR_SCHEMA, claim })
  })
}

import { bindOAuthStateStore } from '../../services/outbound-oauth-state-store.js'
import { registerBoundOAuthCallback } from '../outbound-oauth-callback.js'
import { announceAppConnectionRequest } from '../../services/app-connection-announce.js'
import { settleAppConnectionRequest } from '../../services/app-connection-continuation.js'
import { buildOAuthCallbackPage } from '../outbound-oauth-page.js'
export { buildOAuthCallbackPage, CALLBACK_PAGE_STYLE, cspHash } from '../outbound-oauth-page.js'
import { selectedTeamIdOf } from '@nessie/db'

import {
  canStartOAuthForInstance,
  mcpRoleFromRoles,
  completeOAuth,
  connectingOAuthRequestWhere,
  recordOAuthProviderFailure,
  createPgOAuthStateStore,
  getInstance,
  oauthRequestWhere,
  startOAuth,
  type OAuthStateRecord,
} from '@nessie/mcp-manage'
import type { FastifyInstance, FastifyRequest } from 'fastify'

import { createApiResponse, sendApiError } from '../../lib/api.js'
import { resolveAdminOrigin } from '../../lib/public-admin-origin.js'
export { resolveAdminOrigin } from '../../lib/public-admin-origin.js'
import { buildOAuthClientResolution } from '../../lib/oauth-client-config.js'
import {
  PublicOriginConfigError,
  resolvePublicOrigin,
} from '../../lib/public-origin.js'
import { guardAuthRequest, rateLimitFor } from '../auth-rate-limit.js'

import { sendMcpError, type McpSubRegistrarContext } from './shared.js'

/**
 * RFC 6749 §4.1.2.1 — the `error` codes a conforming authorization server may
 * return on the redirect. Anything outside this set is treated as untrusted
 * upstream input (potential reflected XSS / open-redirect bait) and collapsed
 * to `invalid_request` before we send anything back to the browser.
 *
 * It is a literal union rather than a bare `string[]` so the callback page
 * builder below can only ever be handed a member of this fixed set — a value
 * that came from the query string cannot type-check its way onto the page.
 */
const RFC6749_OAUTH_ERROR_CODES = [
  'invalid_request',
  'unauthorized_client',
  'access_denied',
  'unsupported_response_type',
  'invalid_scope',
  'server_error',
  'temporarily_unavailable',
] as const

export type OAuthCallbackErrorCode = (typeof RFC6749_OAUTH_ERROR_CODES)[number]

const RFC6749_OAUTH_ERROR_CODE_SET: ReadonlySet<string> = new Set(
  RFC6749_OAUTH_ERROR_CODES,
)

const sanitizeOAuthErrorCode = (raw: unknown): OAuthCallbackErrorCode => {
  if (typeof raw !== 'string') return 'invalid_request'
  return RFC6749_OAUTH_ERROR_CODE_SET.has(raw)
    ? (raw as OAuthCallbackErrorCode)
    : 'invalid_request'
}

/**
 * OAuth handshake sub-registrar.
 *
 * `start` mints a cryptographically random state token (10-min TTL,
 * single-use, Postgres-backed and bound to the initiating client) and
 * returns the authorization URL. Static catalog configs use the
 * pre-registered client; dynamic configs discover the server's OAuth metadata
 * and register a client on the fly (PKCE, RFC 8707 `resource`).
 *
 * `start` is open to any signed-in user who can reach the instance: the
 * minted token only ever lands on the caller's own identity (their user-scope
 * instance or their per-user credential override), so connecting "my Notion"
 * is self-service by construction.
 */

/**
 * Build the OAuth callback URL the provider should redirect to. The origin
 * comes from `resolvePublicOrigin` (configured `api.publicUrl`, or — local
 * mode only — Fastify's trust-proxy-scoped protocol/hostname); raw
 * X-Forwarded-* / Host headers are never consulted. The path is fixed at
 * `/api/mcp/oauth/callback` per task #20 spec.
 */
export const buildOAuthCallbackUrl = (
  request: FastifyRequest,
  config: Parameters<typeof resolvePublicOrigin>[1],
): string => `${resolvePublicOrigin(request, config)}/api/mcp/oauth/callback`

/** A misconfigured public origin is an operator error, not a client one. */
export const sendPublicOriginError = (reply: Parameters<typeof sendApiError>[0]): void => {
  sendApiError(
    reply,
    500,
    'PUBLIC_ORIGIN_NOT_CONFIGURED',
    'The server cannot determine its public origin; set NESSIE_API_PUBLIC_URL '
      + 'to the public origin of this API (required outside local mode)',
  )
}

/**
 * A browser following the provider's redirect asks for HTML; every other
 * caller — the pinned JSON error contract, curl, a probe — keeps the JSON
 * body. The negotiation picks between two server-authored responses; no
 * request data reaches either of them.
 */
const wantsHtml = (request: FastifyRequest): boolean =>
  (request.headers.accept ?? '').includes('text/html')

export const registerMcpOAuthRoutes = (
  app: FastifyInstance,
  ctx: McpSubRegistrarContext,
): void => {
  const { prisma, requireActorContext, oauthSecretStore, config, rateLimiter } = ctx
  const stateStore = ctx.oauthStateStore ?? createPgOAuthStateStore(prisma)
  /**
   * Which client identity this deployment may present. Built once, here, from
   * operator configuration alone: `resolveOAuthClientStrategy` can only reach
   * its CIMD and operator tiers if a caller supplies these facts, and a
   * malformed operator client list must fail the boot rather than one
   * authorize request.
   */
  const clientResolution = buildOAuthClientResolution({
    apiPublicUrl: config.api.publicUrl,
    env: process.env,
  })

  app.post('/api/mcp/instances/:instanceId/oauth/start', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    // Brute-force guard on state minting: caps state-token sprays per IP.
    if (
      !(await guardAuthRequest(
        rateLimiter,
        rateLimitFor(config, 'mcpOauthIp'),
        request,
        reply,
        { auditContext: actorContext },
      ))
    ) {
      return reply
    }

    const { instanceId } = request.params as { instanceId: string }
    const instance = await getInstance(
      prisma,
      actorContext.tenant.organizationId,
      instanceId,
    )
    if (!instance) {
      sendApiError(reply, 404, 'MCP_OAUTH_INSTANCE_NOT_FOUND', 'Instance not found')
      return reply
    }
    const allowed = await canStartOAuthForInstance(
      prisma,
      actorContext.tenant.organizationId,
      actorContext.actor.actorId,
      instance,
      selectedTeamIdOf(actorContext.tenant),
      mcpRoleFromRoles(actorContext.actor.roles),
      actorContext,
    )
    if (!allowed) {
      sendApiError(
        reply,
        403,
        'MCP_INSTANCE_FORBIDDEN',
        'You do not have access to this connector',
      )
      return reply
    }

    // Resolve the public origin OUTSIDE the OAuth service call: a missing
    // config must fail before any state token is minted or upstream metadata
    // is discovered (dynamic client registration would persist a steered
    // origin), never be swallowed into a provider flow.
    let callbackUrl: string
    try {
      callbackUrl = buildOAuthCallbackUrl(request, config)
    } catch (error) {
      if (error instanceof PublicOriginConfigError) {
        sendPublicOriginError(reply)
        return reply
      }
      throw error
    }
    try {
      const result = await startOAuth({
        prisma,
        store: bindOAuthStateStore(stateStore, ctx, request, reply, actorContext),
        secretStore: oauthSecretStore,
        secretResolver: ctx.secretResolver,
        instanceId,
        actorContext,
        callbackUrl,
        resolveHost: ctx.oauthResolveHost,
        clientResolution,
      })
      return createApiResponse(result)
    } catch (error) {
      if (sendMcpError(reply, error)) return reply
      throw error
    }
  })

  registerBoundOAuthCallback(app, '/api/mcp/oauth/callback', ctx, async (request, reply, query, native) => {
    // Brute-force guard on the unauthenticated callback: caps state-guessing
    // sprays per IP before any upstream code exchange is attempted.
    if (
      !(await guardAuthRequest(
        rateLimiter,
        rateLimitFor(config, 'mcpOauthIp'),
        request,
        reply,
      ))
    ) {
      return reply
    }
    if (query.error !== undefined) {
      // Never echo `query.error` or `query.error_description` back to the
      // client — both are attacker-controllable via the upstream provider URL.
      // Collapse to the RFC 6749 §4.1.2.1 enumeration. Provider text is never logged.
      const sanitized = sanitizeOAuthErrorCode(query.error)
      const failureCode = query.error === 'access_denied' ? 'oauth_access_denied' : sanitized
      if (query.state) {
        let state: OAuthStateRecord | null
        try {
          state = await recordOAuthProviderFailure({ prisma, store: stateStore, state: query.state,
            failureCode, humanAuthority: ctx.humanAuthority, secretResolver: ctx.secretResolver })
        } catch (error) {
          if (sendMcpError(reply, error)) return reply
          throw error
        }
        if (state) {
          const requests = await prisma.agentAppConnectionRequest.findMany({
            where: connectingOAuthRequestWhere(state),
            select: { id: true },
          })
          for (const row of requests) {
            await settleAppConnectionRequest(prisma, row.id, undefined, ctx.humanAuthority)
            if (ctx.realtimeHub) await announceAppConnectionRequest({ prisma, realtimeHub: ctx.realtimeHub }, row.id)
          }
        }
      }
      app.log.warn({ sanitizedError: sanitized }, 'OAuth provider returned error on callback')
      // A browser lands here when the person declines the consent screen, so
      // it gets the same constant page as success — carrying `ok: false` and
      // the sanitized code, which is what lets the opener show "Connection
      // cancelled" immediately instead of waiting out its poll timeout.
      if (native) return createApiResponse({ completed: false, error: sanitized })
      if (wantsHtml(request)) {
        const page = buildOAuthCallbackPage(
          { ok: false, error: sanitized },
          resolveAdminOrigin(config),
        )
        return reply
          .code(400)
          .header('content-security-policy', page.csp)
          .type('text/html')
          .send(page.html)
      }
      sendApiError(
        reply,
        400,
        'MCP_OAUTH_PROVIDER_ERROR',
        `OAuth provider returned error: ${sanitized}`,
      )
      return reply
    }
    if (!query.code || !query.state) {
      sendApiError(
        reply,
        400,
        'VALIDATION_ERROR',
        'OAuth callback requires both `code` and `state`',
      )
      return reply
    }
    let callbackUrl: string
    try {
      callbackUrl = buildOAuthCallbackUrl(request, config)
    } catch (error) {
      if (error instanceof PublicOriginConfigError) {
        sendPublicOriginError(reply)
        return reply
      }
      throw error
    }
    const consumed = { record: null as OAuthStateRecord | null }
    try {
      const completed = await completeOAuth({
        prisma,
        humanAuthority: ctx.humanAuthority,
        store: { put: stateStore.put, peek: stateStore.peek, take: async (state) => {
          consumed.record = await stateStore.take(state)
          return consumed.record
        } },
        secretStore: oauthSecretStore,
        secretResolver: ctx.secretResolver,
        state: query.state,
        code: query.code,
        callbackUrl,
      })
      const requests = await prisma.agentAppConnectionRequest.findMany({
        where: consumed.record ? oauthRequestWhere(consumed.record) : { mcpInstanceId: completed.instanceId },
        select: { id: true },
      })
      for (const row of requests) {
        await settleAppConnectionRequest(prisma, row.id, undefined, ctx.humanAuthority)
        if (ctx.realtimeHub) await announceAppConnectionRequest({ prisma, realtimeHub: ctx.realtimeHub }, row.id)
      }
      // The redirect lands in a bare browser tab — answer with a human page,
      // not JSON.
      if (native) return createApiResponse({ completed: true })
      const page = buildOAuthCallbackPage({ ok: true }, resolveAdminOrigin(config))
      return reply
        .header('content-security-policy', page.csp)
        .type('text/html')
        .send(page.html)
    } catch (error) {
      if (consumed.record && ctx.realtimeHub) {
        const requests = await prisma.agentAppConnectionRequest.findMany({ where: {
          ...oauthRequestWhere(consumed.record),
        }, select: { id: true } })
        for (const row of requests) await announceAppConnectionRequest({ prisma, realtimeHub: ctx.realtimeHub }, row.id)
      }
      if (sendMcpError(reply, error)) return reply
      throw error
    }
  })
}

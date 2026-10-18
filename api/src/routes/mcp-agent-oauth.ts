import type { FastifyCorsOptions } from '@fastify/cors'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { AgentAccessScope } from '@prisma/client'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { resolvePublicOrigin } from '../lib/public-origin.js'
import { resolveAdminOrigin } from './mcp/oauth.js'
import { resolveAgentApprovalTenant } from './mcp-agent-approval.js'
import { AGENT_CREDENTIAL_TTL_MS } from '../services/mcp-agent/agent-credential.js'
import { decideAgentAuthorization } from '../services/mcp-agent/authorization-decision.js'
import {
  authorizationRedirect,
  decisionRedirect,
  exchangeAuthorizationCode,
  loadPendingOAuthAuthorization,
  startOAuthAuthorization,
} from '../services/mcp-agent/authorization-code.js'
import {
  authenticateAgentOAuthClient,
  findAgentOAuthClient,
  presentedClientCredentials,
  registerAgentOAuthClient,
  registrationResponse,
} from '../services/mcp-agent/oauth-clients.js'
import {
  refreshAgentAccessCredential,
  revokeAgentOAuthToken,
  tokenResponse,
} from '../services/mcp-agent/oauth-tokens.js'
import { renderAgentAuthorizationErrorPage } from './mcp-agent-oauth-page.js'
import type { RouteDeps } from './types.js'

/**
 * The MCP endpoint's OAuth 2.1 authorization server, as the MCP authorization
 * profile describes it: Dynamic Client Registration, the authorization-code
 * grant with PKCE (S256 only), rotating refresh tokens and revocation. It is
 * what ChatGPT, Claude and Claude Code speak, and none of them can be handed a
 * pasted bearer token, so without it the endpoint was out of their reach.
 *
 * The person's decision happens in the admin, on the Programs page of their own
 * Security settings — the screen that already decides a device pairing. The
 * authorize endpoint here only records the request and sends their browser
 * there; it never sees a session.
 *
 * Registration, token and revocation are called by programs rather than people,
 * some of them from a browser (the MCP Inspector), so they answer any origin
 * without credentials. Nothing they return belongs to a session.
 */
export const OAUTH_ANY_SITE: FastifyCorsOptions = {
  allowedHeaders: ['authorization', 'content-type', 'mcp-protocol-version'],
  credentials: false,
  maxAge: 86_400,
  methods: ['GET', 'POST', 'OPTIONS'],
  origin: '*',
}

const FORM_BODY_BYTES = 16 * 1024

const PendingQuerySchema = z.object({ request: z.string().uuid() })

const DecideBodySchema = z.object({
  approve: z.boolean(),
  requestId: z.string().uuid(),
  scopes: z.array(z.nativeEnum(AgentAccessScope)).default([]),
})

/** RFC 6749 §5.2: every token-endpoint failure is a 400 with a machine-readable code. */
const oauthError = (
  reply: FastifyReply,
  status: number,
  error: string,
  description: string,
): FastifyReply => reply.code(status).send({ error, error_description: description })

const bodyOf = (request: FastifyRequest): Record<string, unknown> =>
  typeof request.body === 'object' && request.body !== null
    ? request.body as Record<string, unknown>
    : {}

export const registerMcpAgentOAuthRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { config, prisma, requireActorContext } = deps

  // The form parser is this scope's alone: RFC 6749 token and RFC 7009
  // revocation requests are form-encoded, and nothing else here is.
  app.register(async (scope) => {
    scope.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { bodyLimit: FORM_BODY_BYTES, parseAs: 'string' },
      (_request, body, done) => { done(null, Object.fromEntries(new URLSearchParams(String(body)))) },
    )

    for (const path of ['/mcp/oauth/register', '/mcp/oauth/token', '/mcp/oauth/revoke']) {
      // Answered by the CORS hook before it runs; declared so this path's
      // preflight is this route's, not the API's.
      scope.options(path, { config: { cors: OAUTH_ANY_SITE, public: true } },
        async (_request, reply) => reply.code(204).send())
    }

    scope.post(
      '/mcp/oauth/register',
      { bodyLimit: FORM_BODY_BYTES, config: { cors: OAUTH_ANY_SITE, public: true } },
      async (request, reply) => {
        reply.header('cache-control', 'no-store')
        const registered = await registerAgentOAuthClient(prisma, request.body)
        if ('error' in registered) return reply.code(400).send(registered)
        return reply.code(201).send(registrationResponse(registered))
      },
    )

    scope.post(
      '/mcp/oauth/token',
      { bodyLimit: FORM_BODY_BYTES, config: { cors: OAUTH_ANY_SITE, public: true } },
      async (request, reply) => {
        reply.header('cache-control', 'no-store').header('pragma', 'no-cache')
        const body = bodyOf(request)
        const client = await authenticateAgentOAuthClient(
          prisma,
          presentedClientCredentials(request.headers.authorization, body),
        )
        if (!client) {
          return oauthError(reply, 401, 'invalid_client', 'Unknown client, or wrong client credentials.')
        }
        const issuer = resolvePublicOrigin(request, config)

        if (body.grant_type === 'authorization_code') {
          if (typeof body.code !== 'string' || body.code.length === 0) {
            return oauthError(reply, 400, 'invalid_request', 'code is required.')
          }
          const exchanged = await exchangeAuthorizationCode(prisma, {
            client,
            code: body.code,
            codeVerifier: body.code_verifier,
            issuer,
            redirectUri: body.redirect_uri,
            resource: body.resource,
          })
          if (exchanged.kind !== 'issued') {
            return oauthError(reply, 400, exchanged.kind, exchanged.description)
          }
          return reply.code(200).send(tokenResponse(exchanged.credential))
        }

        if (body.grant_type === 'refresh_token') {
          if (typeof body.refresh_token !== 'string' || body.refresh_token.length === 0) {
            return oauthError(reply, 400, 'invalid_request', 'refresh_token is required.')
          }
          const refreshed = await refreshAgentAccessCredential(prisma, {
            client,
            refreshToken: body.refresh_token,
            scope: body.scope,
          })
          if (refreshed.kind !== 'issued') {
            return oauthError(
              reply,
              400,
              refreshed.kind,
              refreshed.kind === 'invalid_scope'
                ? 'A refresh cannot add scopes the person did not grant.'
                : 'The refresh token is not valid. Connect Nessie again.',
            )
          }
          return reply.code(200).send(tokenResponse(refreshed.credential))
        }

        return oauthError(
          reply,
          400,
          'unsupported_grant_type',
          'Use authorization_code or refresh_token; the device grant has its own endpoint.',
        )
      },
    )

    scope.post(
      '/mcp/oauth/revoke',
      { bodyLimit: FORM_BODY_BYTES, config: { cors: OAUTH_ANY_SITE, public: true } },
      async (request, reply) => {
        reply.header('cache-control', 'no-store')
        const body = bodyOf(request)
        const client = await authenticateAgentOAuthClient(
          prisma,
          presentedClientCredentials(request.headers.authorization, body),
        )
        if (!client) {
          return oauthError(reply, 401, 'invalid_client', 'Unknown client, or wrong client credentials.')
        }
        if (typeof body.token !== 'string' || body.token.length === 0) {
          return oauthError(reply, 400, 'invalid_request', 'token is required.')
        }
        await revokeAgentOAuthToken(prisma, { client, token: body.token })
        return reply.code(200).send({})
      },
    )
  })

  /**
   * The person's browser arrives here from ChatGPT or Claude.
   *
   * Until the client and its redirect URI are known to be genuine, nothing is
   * sent to that URI: an error goes to a page of ours instead (RFC 6749
   * §4.1.2.1), or this endpoint would redirect wherever a crafted link said.
   * After that, refusals go back to the client in the protocol's own words,
   * and a well-formed request is recorded and handed to the consent screen.
   */
  app.get('/mcp/oauth/authorize', { config: { public: true } }, async (request, reply) => {
    const query = (request.query ?? {}) as Record<string, unknown>
    const fail = (status: number, message: string) => {
      const page = renderAgentAuthorizationErrorPage(message)
      return reply
        .code(status)
        .header('cache-control', 'no-store')
        .header('content-security-policy', page.csp)
        .type('text/html; charset=utf-8')
        .send(page.html)
    }

    const adminOrigin = resolveAdminOrigin(config)
    if (!adminOrigin) {
      return fail(500, 'This Nessie deployment has no admin address configured, so it cannot ask you to approve.')
    }
    const client = typeof query.client_id === 'string'
      ? await findAgentOAuthClient(prisma, query.client_id)
      : null
    if (!client) {
      return fail(400, 'This program is not registered with Nessie. Remove Nessie from it and add it again.')
    }
    // RFC 6749 §3.1.2.3: a client with one registered URI may omit it.
    const redirectUri = typeof query.redirect_uri === 'string'
      ? query.redirect_uri
      : client.redirectUris.length === 1 ? client.redirectUris[0]! : null
    if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
      return fail(400, 'This sign-in link names an address the program did not register, so Nessie will not send you there.')
    }

    const issuer = resolvePublicOrigin(request, config)
    const started = await startOAuthAuthorization(prisma, { client, issuer, query, redirectUri })
    if ('error' in started) {
      return reply.redirect(authorizationRedirect(
        { issuer, redirectUri, state: typeof query.state === 'string' ? query.state : null },
        started,
      ), 302)
    }
    return reply.redirect(
      `${adminOrigin}/settings/security?authorize=${encodeURIComponent(started.requestId)}`,
      302,
    )
  })

  // --- The person's side. Ordinary authenticated routes. --------------------

  app.get('/api/mcp/agent-access/authorization', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(PendingQuerySchema, request.query, reply)
    if (!query) return reply

    const pending = await loadPendingOAuthAuthorization(prisma, query.request)
    if (!pending) {
      sendApiError(
        reply,
        404,
        'AUTHORIZATION_REQUEST_INVALID',
        'That sign-in request is not valid any more. Start connecting again from the program.',
      )
      return reply
    }
    return createApiResponse({
      clientName: pending.clientName,
      credentialExpiresAt: new Date(Date.now() + AGENT_CREDENTIAL_TTL_MS).toISOString(),
      // Where the person's browser goes next. The host is the one fact on this
      // screen the program could not simply claim, so it is what they check.
      redirectHost: new URL(pending.redirectUri).host,
      requestedScopes: pending.requestedScopes,
    })
  })

  app.post('/api/mcp/agent-access/authorization/decide', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(DecideBodySchema, request.body, reply)
    if (!body) return reply

    const pending = await loadPendingOAuthAuthorization(prisma, body.requestId)
    if (!pending) {
      sendApiError(
        reply,
        409,
        'PAIRING_ALREADY_DECIDED',
        'That sign-in request was already decided or has expired.',
      )
      return reply
    }

    const tenant = await resolveAgentApprovalTenant(deps, actorContext, body, reply)
    if (!tenant) return reply

    const outcome = await decideAgentAuthorization(prisma, {
      approve: body.approve,
      approvedScopes: body.scopes,
      grant: 'authorization_code',
      organizationId: actorContext.tenant.organizationId,
      projectId: tenant.projectId,
      requestId: pending.id,
      teamId: tenant.teamId,
      ...(actorContext.actionContext.uoaIdentity
        ? { uoaIdentity: actorContext.actionContext.uoaIdentity }
        : {}),
      userId: actorContext.actor.actorId,
    })
    if (outcome.kind === 'not_pending') {
      sendApiError(
        reply,
        409,
        'PAIRING_ALREADY_DECIDED',
        'That sign-in request was already decided or has expired.',
      )
      return reply
    }

    const redirectTo = await decisionRedirect(
      prisma,
      { issuer: resolvePublicOrigin(request, config), requestId: pending.id },
      outcome.authorizationCode
        ? { code: outcome.authorizationCode }
        : { error: 'access_denied', error_description: 'The person did not allow this program.' },
    )
    return createApiResponse({ approved: body.approve, redirectTo })
  })
}

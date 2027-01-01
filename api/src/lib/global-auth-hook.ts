import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { PrismaClient } from '@prisma/client'

import {
  isVoiceCredentialToken,
  touchVoiceDeviceCredential,
  verifyVoiceDeviceCredential,
} from '../services/voice/voice-device-credential.js'
import {
  isAgentCredentialToken,
  touchAgentAccessCredential,
  verifyAgentAccessCredential,
} from '../services/mcp-agent/agent-credential.js'
import { createGlobalRateLimitCheck } from '../routes/auth-rate-limit.js'
import { isReplyAnswered, sendApiError } from './api.js'
import { credentialMatchesMcpRoute, resolveMcpResourceOrigin, resolvePublicOrigin } from './public-origin.js'
import { CHATGPT_MCP_PATH } from '../services/mcp-agent/resource.js'
import { timeAdmission } from './request-timing.js'
import type { ServerContext } from './server-context.js'
import type { AgentGrantDeps } from '../services/mcp-agent/agent-connection-grant.js'
import type { ProductDelegationService } from '../services/product-delegation/service.js'
import { retireRequestUoaRead } from '../services/request-uoa-read.js'
import { retireRequestAdmissionFacts } from '../services/request-admission-cache.js'
import { isWebsocketQueryTokenRoute } from '../services/request-admission.js'

type GlobalAuthHookDeps = Pick<
  ServerContext,
  'authenticateRequest' | 'config' | 'rateLimiter'
> & {
  prisma: PrismaClient
  authorizeUoaRequest?: Parameters<typeof verifyVoiceDeviceCredential>[2]
  /** Renews a connected program's UOA grant on its own calls. */
  agentGrantDeps?: AgentGrantDeps
  /** The other products that may call for their signed-in person. Absent where none is registered. */
  productDelegation?: ProductDelegationService | null
}

/**
 * Reads the bearer without verifying it.
 *
 * Only used to choose which verifier runs. The token is a credential either
 * way and neither path trusts it before checking it.
 */
const bearerToken = (header: string | undefined): string | null => {
  if (!header?.startsWith('Bearer ')) return null
  const token = header.slice('Bearer '.length).trim()
  return token.length > 0 ? token : null
}

const websocketQueryToken = (request: FastifyRequest): string | null => {
  if (!isWebsocketQueryTokenRoute(request)) return null
  const token = (request.query as { token?: unknown } | undefined)?.token
  return typeof token === 'string' && token.trim().length > 0 ? token.trim() : null
}

/**
 * Where a client can learn how to authenticate to the MCP endpoint.
 *
 * Returns null on a deployment with no public origin configured: a challenge
 * pointing nowhere is worse than none, because a client would follow it.
 */
const agentResourceMetadataUrl = (
  request: FastifyRequest,
  config: Parameters<typeof resolveMcpResourceOrigin>[1],
): string | null => {
  try {
    // On the origin the client came through, whose document names that
    // origin as the resource.
    const teamId = (request.params as { teamId?: string })?.teamId
    const suffix = request.routeOptions.url === CHATGPT_MCP_PATH ? CHATGPT_MCP_PATH
      : teamId ? `/mcp/teams/${encodeURIComponent(teamId)}` : ''
    return `${resolveMcpResourceOrigin(request, config)}/.well-known/oauth-protected-resource${suffix}`
  } catch {
    return null
  }
}

/**
 * Apply the API-wide rate-limit and authentication gate.
 *
 * Routes opt out of authentication only with Fastify's explicit
 * `config.public` metadata. This keeps every other route fail-closed by
 * default while allowing provider callbacks that authenticate through a
 * separate, route-specific mechanism.
 */
export const registerGlobalAuthHook = (
  app: FastifyInstance,
  { authenticateRequest, authorizeUoaRequest, agentGrantDeps, config, prisma, productDelegation,
    rateLimiter }: GlobalAuthHookDeps,
): void => {
  app.addHook('onResponse', async (request) => {
    retireRequestUoaRead(request.actorContext)
    retireRequestAdmissionFacts(request.actorContext)
  })
  // The API-wide per-IP check, built here from the shared limiter and the
  // thresholds in config. It is bound at registration rather than handed in
  // pre-built so there is exactly one place that decides which bucket governs
  // a request (2026-09-05 review, FO3-3).
  const checkRateLimit = createGlobalRateLimitCheck({ config, rateLimiter })

  // Rate limiting runs at `onRequest`, before the JSON body parser buffers and
  // parses the payload (and before multipart accepts up to
  // `storage.maxUploadBytes`). The cheapest rejection a server can make must
  // not be its most expensive one (2026-09-05 review, FO3-6). Actor
  // resolution stays at `preHandler`, where the request is otherwise ready.
  app.addHook('onRequest', async (request, reply) => {
    if (!(await checkRateLimit(request, reply))) {
      return reply
    }
    return undefined
  })

  const admit = async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | undefined> => {
    if (request.routeOptions.config.public === true) {
      return undefined
    }

    // RFC 9728 §5.1, set before verification so EVERY refusal on an
    // agent-credential route carries it — a missing bearer, an expired one, a
    // revoked one. Setting it inside the route handler would have been
    // pointless: an unauthenticated request is rejected here and never reaches
    // one, which is exactly how it ends up an opaque 401 with nothing for a
    // client to act on.
    const metadataUrl = request.routeOptions.config.agentCredential === true
      ? agentResourceMetadataUrl(request, config)
      : null
    if (metadataUrl) {
      reply.header('www-authenticate', `Bearer resource_metadata="${metadataUrl}"`)
    }

    // The voice-scoped device credential, accepted only where a route opts in.
    //
    // A phone on a locked screen cannot renew its session, so the
    // call holds this instead. It is recognised by its own prefix
    // rather than by trying the JWT verifier first and falling through: a
    // credential that fails here must produce a voice-specific 401 the native
    // client can act on (re-provision, or stop) rather than a generic one.
    const presented = bearerToken(request.headers.authorization) ?? websocketQueryToken(request)
    if (presented && isVoiceCredentialToken(presented)) {
      if (request.routeOptions.config.voiceCredential !== true) {
        // The scope, enforced. Presenting it anywhere else is not a partial
        // success to be retried — it is a route this credential cannot reach.
        return sendApiError(
          reply,
          403,
          'VOICE_CREDENTIAL_OUT_OF_SCOPE',
          'This credential is only accepted on voice call routes.',
        )
      }
      const verified = await verifyVoiceDeviceCredential(prisma, presented, authorizeUoaRequest)
      if (!verified.ok) {
        return sendApiError(reply, verified.code === 'UOA_AUTHORIZATION_UNAVAILABLE' ? 503 : 401,
          verified.code, verified.message)
      }
      request.actorContext = verified.actorContext
      request.voiceCredential = verified.credential
      // Best-effort: an operator looking at a device list wants to see which
      // one is on a call, and a failed bookkeeping write must not fail a call.
      void touchVoiceDeviceCredential(prisma, verified.credential.id)
      return undefined
    }

    // The agent access credential, on the same terms as the voice one: its own
    // prefix, its own verifier, and refused outside the routes that opt in.
    // Presenting it on an ordinary API route is not a partial success to be
    // retried — it is a route this credential cannot reach, and saying so is
    // what keeps "I lent an agent my boards" from meaning "I lent it my
    // account".
    if (presented && isAgentCredentialToken(presented)) {
      if (request.routeOptions.config.agentCredential !== true) {
        return sendApiError(
          reply,
          403,
          'AGENT_CREDENTIAL_OUT_OF_SCOPE',
          'This credential is only accepted on the MCP endpoint.',
        )
      }
      const rpc = request.body as { method?: string; params?: { arguments?: { teamId?: unknown } } } | undefined
      const argumentTeam = rpc?.method === 'tools/call' ? rpc.params?.arguments?.teamId : undefined
      const targetTeam = (request.params as { teamId?: string })?.teamId
        ?? (typeof argumentTeam === 'string' ? argumentTeam : undefined)
      const verified = await verifyAgentAccessCredential(prisma, presented, authorizeUoaRequest,
        agentGrantDeps, targetTeam)
      if (!verified.ok) {
        const status = verified.code === 'UOA_AUTHORIZATION_UNAVAILABLE' ? 503 : 401
        // RFC 6750 §3.1: a token that was presented and refused says so, which
        // is what sends an OAuth client to its refresh token rather than back
        // through sign-in.
        if (metadataUrl && status === 401) {
          reply.header(
            'www-authenticate',
            `Bearer error="invalid_token", error_description="${verified.message}", `
            + `resource_metadata="${metadataUrl}"`,
          )
        }
        return sendApiError(reply, status, verified.code, verified.message)
      }
      if (!credentialMatchesMcpRoute(request, config, verified.credential)) {
        return sendApiError(reply, 403, 'AGENT_CREDENTIAL_OUT_OF_SCOPE', 'Use the MCP endpoint authorized for this credential.')
      }
      request.actorContext = verified.actorContext
      request.agentCredential = { ...verified.credential, scopes: verified.scopes,
        hasAdditionalTeams: verified.hasAdditionalTeams }
      request.mcpAccessInheritanceEnabled = verified.inheritanceEnabled
      // Best-effort: an operator looking at the credential list wants to know
      // which agents are actually live, and a failed bookkeeping write must
      // not fail the call it was recording.
      void touchAgentAccessCredential(prisma, verified.credential.id)
      return undefined
    }

    // Another UnlikeOtherAI product, calling for the person using it. Its key is recognised by its hash,
    // so any other bearer goes on below. The key proves the product and nothing about a person: it is
    // refused wherever a route does not opt in, and without both proofs of this one call.
    const product = presented ? productDelegation?.registrationFor(presented) : null
    if (product && productDelegation) {
      if (request.routeOptions.config.productDelegation !== true) {
        return sendApiError(reply, 403, 'PRODUCT_KEY_OUT_OF_SCOPE', 'This key is only accepted on POST /mcp.')
      }
      const admitted = await productDelegation.admit(product, {
        audience: resolvePublicOrigin(request, config), body: request.body, headers: request.headers,
      })
      if (!admitted.ok) {
        request.log.warn({ code: admitted.code, product: product.name }, 'A product call was refused')
        return sendApiError(reply, admitted.status, admitted.code, admitted.message)
      }
      request.actorContext = admitted.actorContext
      request.productDelegation = admitted.delegation
      return undefined
    }

    // A person's own session token, verified: the one credential whose ticket
    // changes may start or steer an agent's work. Voice, agent and product credentials
    // returned above and never reach this line.
    const authenticated = await authenticateRequest(request, reply)
    if (!authenticated) {
      // Returning `reply` is mandatory in Fastify async preHandler hooks when
      // async `onSend` hooks are registered; ensure a response is always sent
      // before returning `reply` so Fastify never hangs waiting on a manual send.
      // Admission normally answered already, with the status and code of its refusal.
      if (!isReplyAnswered(reply)) {
        sendApiError(reply, 401, 'UNAUTHORIZED', 'Authentication required')
      }
      return reply
    }
    request.authenticatedState = authenticated
    request.authenticatedWith = 'session'
    return undefined
  }

  // Server-Timing's `admission` span is this gate, public routes included (as ~0).
  app.addHook('preHandler', async (request, reply) => timeAdmission(() => admit(request, reply)))
}

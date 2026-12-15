import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { writeAuditEntryInTransaction } from '@nessie/db'
import {
  SECRET_REVEAL_HIDE_AFTER_SECONDS,
  SecretRevealVerificationStateSchema,
  VerifySecretRevealBodySchema,
  type AuthorizedActionContext,
  type SecretReveal,
} from '@nessie/schemas'
import type { UoaRosterDeps } from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  freshRevealVerifiedUntil,
  interactivePresence,
  readRevealVerificationState,
  revealVerificationMethod,
  startRevealChallenge,
  verifyRevealPresence,
  type RevealPresence,
} from '../services/secret-reveal-verification.js'
import { prepareSecretVaultAuthority, SecretVaultAuthorityError } from '../services/secret-vault-authority/context.js'
import { canManageSecret, vaultSecretName } from '../services/secret-vault-write.js'
import { rateLimitForRules } from '../services/rate-limit-rules.js'
import { guardAuthRequest } from './auth-rate-limit.js'
import { findSecretInTeam, secretIsLive, secretVaultOf, sendVaultError } from './secret-route-common.js'
import type { RouteDeps } from './types.js'

const ReferenceParamsSchema = z.object({ reference: z.string().min(1).max(200) })

const origin = (request: FastifyRequest, actor: AuthorizedActionContext) => ({
  ipAddress: request.ip ?? null,
  requestId: actor.actionContext.requestId,
  userAgent: request.headers['user-agent'] ?? null,
})

/**
 * Showing a secret's value to the person who may manage it
 * (docs/secret-management-spec.md → "Showing a secret").
 *
 * - `GET /api/v1/workflows/secrets/reveal-verification`: how this session proves presence
 *   and until when it already has.
 * - `POST /api/v1/workflows/secrets/reveal-verification/challenge`: ask the sign-in service
 *   for a code (bound installs).
 * - `POST /api/v1/workflows/secrets/reveal-verification`: the password or the code; on
 *   success the session may show secrets for five minutes.
 * - `POST /api/v1/workflows/secrets/:reference/reveal`: the value, once, `no-store`.
 *
 * The value is read from the vault into one local, audited, then sent. It is
 * never logged, put in an error, a URL, a realtime event or an audit row.
 */
export const registerSecretRevealRoutes = (
  app: FastifyInstance, deps: RouteDeps, rosterDeps: UoaRosterDeps,
): void => {
  const { prisma, requireActorContext } = deps
  const vault = secretVaultOf(deps)
  const uoa = { assuranceResolver: deps.uoaAssuranceResolver, transport: deps.executorAuthorityTransport }

  const presenceOf = (request: FastifyRequest, reply: FastifyReply): RevealPresence | null => {
    const actorContext = requireActorContext(request, reply)
    return actorContext ? interactivePresence(request, actorContext) : null
  }

  /** Every proof attempt counts against the step-up limits, by address and by person. */
  const guardStepUp = (request: FastifyRequest, reply: FastifyReply, presence: RevealPresence) =>
    guardAuthRequest(deps.rateLimiter, rateLimitForRules(deps.config.api.rateLimit, 'stepUpIp'), request, reply, {
      account: rateLimitForRules(deps.config.api.rateLimit, 'stepUpAccount'),
      accountIdentity: presence.userId, auditContext: presence.actor,
    })

  app.get('/api/v1/workflows/secrets/reveal-verification', async (request, reply) => {
    const presence = presenceOf(request, reply)
    if (!presence) return reply
    reply.header('cache-control', 'no-store')
    const state = await readRevealVerificationState(prisma, presence)
    return createApiResponse(SecretRevealVerificationStateSchema.parse(state))
  })

  app.post('/api/v1/workflows/secrets/reveal-verification/challenge', async (request, reply) => {
    const presence = presenceOf(request, reply)
    if (!presence) return reply
    if (!await guardStepUp(request, reply, presence)) return reply
    reply.header('cache-control', 'no-store')
    return createApiResponse(await startRevealChallenge(prisma, presence, uoa))
  })

  app.post('/api/v1/workflows/secrets/reveal-verification', async (request, reply) => {
    const presence = presenceOf(request, reply)
    if (!presence) return reply
    const body = parseInput(VerifySecretRevealBodySchema, request.body, reply)
    if (!body) return reply
    if (!await guardStepUp(request, reply, presence)) return reply
    const verifiedUntil = await verifyRevealPresence(prisma, presence, body, origin(request, presence.actor), uoa)
    reply.header('cache-control', 'no-store')
    return createApiResponse(SecretRevealVerificationStateSchema.parse({
      method: await revealVerificationMethod(prisma, presence), verifiedUntil: verifiedUntil.toISOString(),
    }))
  })

  app.post('/api/v1/workflows/secrets/:reference/reveal', async (request, reply) => {
    const presence = presenceOf(request, reply)
    if (!presence) return reply
    const params = parseInput(ReferenceParamsSchema, request.params, reply)
    if (!params) return reply
    // Per person, and told apart from "not allowed" by its own code.
    const limit = await deps.rateLimiter.guard({
      rules: { account: rateLimitForRules(deps.config.api.rateLimit, 'secretRevealAccount') },
      ip: request.ip, accountIdentity: presence.userId, auditContext: presence.actor,
      userAgent: request.headers['user-agent'] ?? null,
    })
    if (!limit.allowed) {
      reply.header('retry-after', String(limit.retryAfterSeconds))
      sendApiError(reply, 429, 'SECRET_REVEAL_RATE_LIMITED', 'You have shown many secrets just now. Try again in a few minutes.')
      return reply
    }
    const authority = await prepareSecretVaultAuthority(prisma, presence.actor, { fresh: true, rosterDeps })
    const secret = await findSecretInTeam(prisma, authority, presence.organizationId, params.reference)
    if (!secret) {
      sendApiError(reply, 404, 'SECRET_NOT_FOUND', 'Secret not found.')
      return reply
    }
    if (!await canManageSecret({ authority, secret, permission: 'manage', prisma })) {
      sendApiError(reply, 403, 'SECRET_REVEAL_DENIED', 'Only someone who may change this secret can see it.')
      return reply
    }
    if (!secretIsLive(secret)) {
      sendApiError(reply, 409, 'SECRET_NOT_ACTIVE', 'This secret is no longer in use.')
      return reply
    }
    if (!await freshRevealVerifiedUntil(prisma, presence)) {
      sendApiError(reply, 403, 'SECRET_REVEAL_VERIFICATION_REQUIRED', 'Sign in again to see this secret.', undefined,
        { method: await revealVerificationMethod(prisma, presence) })
      return reply
    }
    let value: string
    try {
      value = await vault().revealValue({
        name: vaultSecretName(secret.reference), vaultReference: secret.vaultReference,
        namespace: { organizationId: secret.organizationId, scopeId: secret.scopeId, scopeType: secret.scopeType },
      })
    } catch (error) {
      if (sendVaultError(reply, error)) return reply
      throw error
    }
    // The audit row is committed before the value leaves, and it carries no value.
    await prisma.$transaction(async (tx) => {
      if (!await canManageSecret({ authority, secret, permission: 'manage', prisma: tx })
        || !await freshRevealVerifiedUntil(tx, presence)) throw new SecretVaultAuthorityError()
      const from = origin(request, presence.actor)
      await writeAuditEntryInTransaction(tx, {
        organizationId: presence.organizationId, teamId: presence.teamId, actorType: 'user', actorId: presence.userId,
        action: 'secret.revealed', resourceType: 'secret', resourceId: secret.id, outcome: 'success',
        metadata: { reference: secret.reference, scopeType: secret.scopeType },
        requestId: from.requestId, ipAddress: from.ipAddress, userAgent: from.userAgent,
      })
    })
    reply.header('cache-control', 'no-store')
    reply.header('pragma', 'no-cache')
    const revealed: SecretReveal = { hideAfterSeconds: SECRET_REVEAL_HIDE_AFTER_SECONDS, value }
    return createApiResponse(revealed)
  })
}

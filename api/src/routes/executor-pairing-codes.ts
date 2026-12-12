import { routeParams } from '../lib/request-input.js'
import { notifyExecutorStatus } from './executor-status-events.js'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { countRateLimitHit, rateLimitKeyHash } from '@nessie/db'
import {
  claimExecutorCodePairing, decideExecutorCodePairing, pollExecutorCodePairing,
  previewExecutorCodePairing, readExecutorPairingConnection, signOffExecutorPairing, startExecutorCodePairing,
  reuseExecutorCodePairing, readExecutorPairingOutcome,
} from '@nessie/executor-manage'
import {
  ExecutorPairingStartRequestSchema, ExecutorPairingStartResponseSchema,
  ExecutorPairingPollRequestSchema, ExecutorPairingPollResponseSchema,
  ExecutorPairingDecisionRequestSchema, ExecutorPairingConnectionRequestSchema,
  ExecutorPairingClaimSchema, ExecutorPairingPreviewRequestSchema, ExecutorPairingPreviewSchema,
  ExecutorPairingClaimRequestSchema, ExecutorPairingClaimResponseSchema, ExecutorPairingOptionsSchema,
  ExecutorPairingSignOffRequestSchema, ExecutorPairingSignOffResponseSchema,
  ExecutorPairingReuseRequestSchema, ExecutorPairingOutcomeSchema, ExecutorIdSchema,
} from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { pairingAuthorityForActor } from '../services/executor-pairing-identity.js'
import { attachExecutorOwnerGrant, executorOwnerGrantDeps } from '../services/executor-owner-grant.js'
import { executorPairingNames } from '../services/executor-team-names.js'
import { prepareExecutorAssignmentPeople } from '../services/executor-assignment-people.js'
import { executorPairingAudit as audit } from '../services/executor-pairing-audit.js'
import { canonicalizeIpIdentity } from '../services/rate-limit-identity.js'
import { notifyExecutorLeaseChanges } from './executor-leases.js'
import { sendExecutorError, sendTeamNamesUnavailable } from './executor-route-errors.js'
import type { RouteDeps } from './types.js'

/**
 * Codes one source address may ask for in ten minutes. Nessie Computer asks
 * for a code each time its Add dialog opens, and an office's computers share
 * one address, so five ran out during ordinary setup. Guessing a code is bound
 * by the separate lookup limit, which this does not loosen.
 */
export const EXECUTOR_PAIRING_MINT_LIMIT = 20

export const registerExecutorPairingCodeRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma } = deps
  // A claim's names never need a person: UOA's public team lookup, or the
  // install's own names (docs/executor-protocol/team-names.md).
  const names = (executor: Parameters<typeof executorPairingNames>[1]) => executorPairingNames(prisma, executor)
  // Eight digits need a shared, fail-CLOSED limiter. The general-purpose
  // limiter intentionally fails open, so this uses its atomic DB store directly.
  const guard = async (
    ip: string, kind: 'mint' | 'lookup' | 'machine', reply: FastifyReply, userId?: string,
  ): Promise<boolean> => {
    const bucket = `executor.pairing.${kind}`
    const rule = { max: kind === 'mint' ? EXECUTOR_PAIRING_MINT_LIMIT : kind === 'lookup' ? 10 : 120,
      windowMs: kind === 'machine' ? 60_000 : 600_000 }
    try {
      const identities = [`ip:${canonicalizeIpIdentity(ip)}`, ...(userId ? [`account:${userId}`] : [])]
      const decisions = await Promise.all(identities.map((identity) => countRateLimitHit(prisma, {
        bucket, keyHash: rateLimitKeyHash(bucket, identity), rule,
      })))
      const blocked = decisions.find((decision) => decision.limited)
      if (!blocked) return true
      reply.header('Retry-After', blocked.retryAfterSeconds)
      sendApiError(reply, 429, 'EXECUTOR_PAIRING_RATE_LIMITED', 'Too many attempts. Please wait before trying again.')
    } catch {
      sendApiError(reply, 503, 'EXECUTOR_PAIRING_UNAVAILABLE', 'Pairing is temporarily unavailable. Please try again.')
    }
    return false
  }
  const fail = (reply: FastifyReply, error: unknown) => {
    if (sendExecutorError(reply, error) || sendTeamNamesUnavailable(reply, error)) return reply
    throw error
  }

  app.get('/api/executor-pairing/options', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    try {
      const authority = await pairingAuthorityForActor(prisma, actor, { assuranceResolver: deps.uoaAssuranceResolver })
      return createApiResponse(ExecutorPairingOptionsSchema.parse(authority.options))
    } catch (error) { return fail(reply, error) }
  })
  app.post('/api/executor-pairing/preview', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!await guard(request.ip, 'lookup', reply, actor.actor.actorId)) return reply
    const body = parseInput(ExecutorPairingPreviewRequestSchema, request.body, reply)
    if (!body) return reply
    try {
      await pairingAuthorityForActor(prisma, actor, { assuranceResolver: deps.uoaAssuranceResolver })
      return createApiResponse(ExecutorPairingPreviewSchema.parse(
        await previewExecutorCodePairing(prisma, deps.authSecret, body.code),
      ))
    } catch (error) { return fail(reply, error) }
  })
  app.post('/api/executor-pairing/claim', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!await guard(request.ip, 'lookup', reply, actor.actor.actorId)) return reply
    const body = parseInput(ExecutorPairingClaimRequestSchema, request.body, reply)
    if (!body) return reply
    try {
      const authority = await pairingAuthorityForActor(prisma, actor, { assuranceResolver: deps.uoaAssuranceResolver })
      const result = await claimExecutorCodePairing(
        prisma, deps.authSecret, ExecutorPairingClaimRequestSchema.parse(body), { ...authority,
          preparedPeople: await prepareExecutorAssignmentPeople(deps, authority.actorContext) }, audit,
      )
      // The claimed computer holds the claimant's sign-in proof; it swaps that for its own grant.
      await attachExecutorOwnerGrant(prisma, executorOwnerGrantDeps(deps), result.executorId)
      await notifyExecutorStatus(deps, request.log, result.executorId)
      return createApiResponse(ExecutorPairingClaimResponseSchema.parse(result))
    } catch (error) { return fail(reply, error) }
  })
  app.post('/api/executor-pairing/start', { config: { public: true } }, async (request, reply) => {
    if (!await guard(request.ip, 'mint', reply)) return reply
    const body = parseInput(ExecutorPairingStartRequestSchema, request.body, reply)
    if (!body) return reply
    try {
      // Pairing again revokes the machine's previous executor row, which ends
      // its conversation leases; their holders are told after the commit.
      const result = await startExecutorCodePairing(
        prisma, deps.authSecret, body, audit, undefined,
        (leases) => notifyExecutorLeaseChanges(deps, request.log, leases),
      )
      if (body.replacesExecutorId) await notifyExecutorStatus(deps, request.log, body.replacesExecutorId)
      return createApiResponse(ExecutorPairingStartResponseSchema.parse(result))
    } catch (error) { return fail(reply, error) }
  })
  app.post('/api/executor-pairing/poll', { config: { public: true } }, async (request, reply) => {
    if (!await guard(request.ip, 'machine', reply)) return reply
    const body = parseInput(ExecutorPairingPollRequestSchema, request.body, reply)
    if (!body) return reply
    try {
      return createApiResponse(ExecutorPairingPollResponseSchema.parse(
        await pollExecutorCodePairing(prisma, body, names),
      ))
    } catch (error) { return fail(reply, error) }
  })
  app.post('/api/executor-pairing/reuse', { config: { public: true } }, async (request, reply) => {
    if (!await guard(request.ip, 'machine', reply)) return reply
    const body = parseInput(ExecutorPairingReuseRequestSchema, request.body, reply)
    if (!body) return reply
    try {
      const result = await reuseExecutorCodePairing(prisma, body, names, audit,
        leases => notifyExecutorLeaseChanges(deps, request.log, leases))
      if (result.changedExecutorId) await notifyExecutorStatus(deps, request.log, result.changedExecutorId)
      return createApiResponse(ExecutorPairingPollResponseSchema.parse(result.response))
    } catch (error) { return fail(reply, error) }
  })
  app.get('/api/executor-pairing/:pairingId/outcome', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const pairingId = parseInput(ExecutorIdSchema, routeParams(request.params, 'pairingId').pairingId, reply)
    if (!pairingId) return reply
    try {
      const outcome = await readExecutorPairingOutcome(prisma, actor, pairingId)
      return createApiResponse(ExecutorPairingOutcomeSchema.parse(outcome))
    } catch (error) { return fail(reply, error) }
  })
  // The claim activates a pairing, so `confirm` only answers clients released
  // before that; `reject` and `cancel` after a claim revoke what it created.
  for (const action of ['confirm', 'reject', 'cancel'] as const) {
    app.post(`/api/executor-pairing/${action}`, { config: { public: true } }, async (request, reply) => {
      if (!await guard(request.ip, 'machine', reply)) return reply
      const body = action === 'cancel'
        ? parseInput(ExecutorPairingPollRequestSchema, request.body, reply)
        : parseInput(ExecutorPairingDecisionRequestSchema, request.body, reply)
      if (!body) return reply
      try {
        // A lost mint may need a cancellation tombstone. Charge first creation
        // to the mint limit; ordinary retries of the retained row remain cheap.
        if (action === 'cancel' && !await prisma.executorPairingCode.findUnique({
          where: { id: body.pairingId }, select: { id: true },
        }) && !await guard(request.ip, 'mint', reply)) return reply
        const result = await decideExecutorCodePairing(
          prisma, body, action, names, audit, (leases) => notifyExecutorLeaseChanges(deps, request.log, leases),
        )
        if (result.changedExecutorId) await notifyExecutorStatus(deps, request.log, result.changedExecutorId)
        return createApiResponse(ExecutorPairingPollResponseSchema.parse(result.response))
      } catch (error) { return fail(reply, error) }
    })
  }
  // A computer that removes a team signs off with the key it is deleting, so
  // the row reads Disconnected at once rather than timing out to Offline.
  app.post('/api/executor-pairing/sign-off', { config: { public: true } }, async (request, reply) => {
    if (!await guard(request.ip, 'machine', reply)) return reply
    const body = parseInput(ExecutorPairingSignOffRequestSchema, request.body, reply)
    if (!body) return reply
    try {
      const result = await signOffExecutorPairing(
        prisma, body, audit, (leases) => notifyExecutorLeaseChanges(deps, request.log, leases),
      )
      await notifyExecutorStatus(deps, request.log, body.executorId)
      return createApiResponse(ExecutorPairingSignOffResponseSchema.parse(result))
    } catch (error) { return fail(reply, error) }
  })
  app.post('/api/executor-pairing/connection', { config: { public: true } }, async (request, reply) => {
    if (!await guard(request.ip, 'machine', reply)) return reply
    const body = parseInput(ExecutorPairingConnectionRequestSchema, request.body, reply)
    if (!body) return reply
    try {
      return createApiResponse(ExecutorPairingClaimSchema.parse(
        await readExecutorPairingConnection(prisma, body, names),
      ))
    } catch (error) { return fail(reply, error) }
  })
}
